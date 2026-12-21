import { createHash, randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray, like, or } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { writeDbBatch } from '../db/index.js'
import {
  assets, dramaMembers, dramas, mediaDirectories, mediaDirectoryEntries, mediaEntries, mediaEntryAssets,
} from '../db/schema.js'
import { cleanupMediaAssets } from '../storage/media-cleanup.js'
import { storeAsset } from '../storage/assets.js'
import { requirePrincipal, requireTenant } from '../tenancy.js'

const libraryScope = 'global'
const starterIds = ['characters', 'sets', 'style', 'shots', 'audio'] as const
const starterSet = new Set<string>(starterIds)
const roles = mediaEntryAssets.role.enumValues
const directoryIdentifier = z.string().min(1).max(100)
const directoryBody = z.object({ name: z.string().trim().min(1).max(60) })
const libraryQuery = z.object({ kind: z.enum(['image', 'video', 'all']).default('image') })
const memberAssetId = z.string().min(1).max(200)
const deleteBody = z.object({ entryIds: z.array(z.string().min(1).max(100)).min(1).max(10000) })
const importBody = z.object({ entryId: z.string().min(1).max(100), assetId: memberAssetId })
const collectBody = z.object({
  title: z.string().trim().min(1).max(160),
  members: z.array(z.object({ assetId: memberAssetId, role: z.enum(roles).optional() })).min(1).max(12),
  directoryId: directoryIdentifier.optional(),
  directoryIds: z.array(directoryIdentifier).optional(),
}).refine(({ members }) => new Set(members.map(({ assetId }) => assetId)).size === members.length)

type Directory = { id: string; name: string | null }
type LibraryEntry = {
  id: string
  dramaId: string
  dramaName: string
  title: string
  kind: 'image' | 'video'
  directoryIds: string[]
  members: { assetId: string; role: typeof mediaEntryAssets.$inferSelect.role }[]
}

function badRequest(reply: FastifyReply) {
  return reply.code(400).send({ error: { code: 'BAD_REQUEST', message: 'invalid media library input' } })
}

function notFound(reply: FastifyReply) {
  return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'media library source or directory not found' } })
}

export function mediaLibraryRoutes(app: FastifyInstance) {
  const db = app.db
  const ownedDirectories = (userId: string) =>
    and(eq(mediaDirectories.dramaId, libraryScope), eq(mediaDirectories.userId, userId))

  async function listDirectories(userId: string): Promise<Directory[]> {
    const stored = await db.select().from(mediaDirectories).where(ownedDirectories(userId))
      .orderBy(asc(mediaDirectories.createdAt), asc(mediaDirectories.id))
    const records = new Map(stored.map((row) => [row.id, row]))
    const directories: Directory[] = []
    for (const id of starterIds) {
      const saved = records.get(id)
      if (!saved?.archived) directories.push({ id, name: saved?.name ?? null })
    }
    for (const row of stored) {
      if (!row.archived && !starterSet.has(row.id)) directories.push({ id: row.id, name: row.name })
    }
    return directories
  }

  async function findDirectory(userId: string, id: string) {
    return (await listDirectories(userId)).find((directory) => directory.id === id)
  }

  function saveDirectory(userId: string, id: string, name: string, archived = false) {
    return db.insert(mediaDirectories)
      .values({ dramaId: libraryScope, userId, id, name, archived, createdAt: Date.now() })
      .onConflictDoUpdate({
        target: [mediaDirectories.dramaId, mediaDirectories.userId, mediaDirectories.id],
        // A rename in flight must never undo an archive.
        set: archived ? { archived: true } : { name },
      })
  }

  app.get('/api/media-library/directories', async (request, reply) => {
    const { userId } = requirePrincipal(request)
    reply.header('cache-control', 'private, no-store')
    const [directories, rows] = await Promise.all([
      listDirectories(userId),
      db.select({
        directoryId: mediaDirectoryEntries.directoryId,
        dramaId: mediaEntries.dramaId,
        assetId: mediaEntryAssets.assetId,
      }).from(mediaDirectoryEntries)
        .innerJoin(mediaEntries, eq(mediaEntries.id, mediaDirectoryEntries.entryId))
        .innerJoin(dramaMembers, and(eq(dramaMembers.dramaId, mediaEntries.dramaId), eq(dramaMembers.userId, userId)))
        .innerJoin(mediaEntryAssets, and(eq(mediaEntryAssets.entryId, mediaEntries.id), eq(mediaEntryAssets.position, 0)))
        .innerJoin(assets, and(eq(assets.dramaId, mediaEntries.dramaId), eq(assets.id, mediaEntryAssets.assetId), like(assets.mimeType, 'image/%')))
        .where(and(eq(mediaDirectoryEntries.userId, userId), eq(mediaEntries.userId, userId)))
        .orderBy(desc(mediaEntries.createdAt), asc(mediaEntries.id)),
    ])
    const covers = new Map<string, { dramaId: string; assetId: string }>()
    for (const { directoryId, dramaId, assetId } of rows) {
      if (!covers.has(directoryId)) covers.set(directoryId, { dramaId, assetId })
    }
    return { directories: directories.map((directory) => ({ ...directory, cover: covers.get(directory.id) })) }
  })

  app.get('/api/media-library', async (request, reply) => {
    const { userId } = requirePrincipal(request)
    const query = libraryQuery.safeParse(request.query)
    if (!query.success) return badRequest(reply)
    const { kind } = query.data
    const matchesKind = kind === 'all'
      ? or(like(assets.mimeType, 'image/%'), like(assets.mimeType, 'video/%'))
      : like(assets.mimeType, kind + '/%')
    reply.header('cache-control', 'private, no-store')
    const [rows, directories, links] = await Promise.all([
      db.select({
        id: mediaEntries.id,
        dramaId: mediaEntries.dramaId,
        dramaName: dramas.name,
        title: mediaEntries.title,
        assetId: mediaEntryAssets.assetId,
        role: mediaEntryAssets.role,
        mimeType: assets.mimeType,
      }).from(mediaEntries)
        .innerJoin(dramas, eq(dramas.id, mediaEntries.dramaId))
        .innerJoin(dramaMembers, and(eq(dramaMembers.dramaId, mediaEntries.dramaId), eq(dramaMembers.userId, userId)))
        .innerJoin(mediaEntryAssets, eq(mediaEntryAssets.entryId, mediaEntries.id))
        .innerJoin(assets, and(eq(assets.dramaId, mediaEntries.dramaId), eq(assets.id, mediaEntryAssets.assetId)))
        .where(and(eq(mediaEntries.userId, userId), matchesKind))
        .orderBy(desc(mediaEntries.createdAt), asc(mediaEntries.id), asc(mediaEntryAssets.position)),
      listDirectories(userId),
      db.select().from(mediaDirectoryEntries).where(eq(mediaDirectoryEntries.userId, userId)),
    ])
    const entries = new Map<string, LibraryEntry>()
    for (const { id, dramaId, dramaName, title, assetId, role, mimeType } of rows) {
      let entry = entries.get(id)
      if (!entry) {
        entry = { id, dramaId, dramaName, title, kind: mimeType.startsWith('video/') ? 'video' : 'image', directoryIds: [], members: [] }
        entries.set(id, entry)
      }
      entry.members.push({ assetId, role })
    }
    const activeDirectories = new Set(directories.map(({ id }) => id))
    for (const { directoryId, entryId } of links) {
      if (activeDirectories.has(directoryId)) entries.get(entryId)?.directoryIds.push(directoryId)
    }
    return { directories, entries: Array.from(entries.values()) }
  })

  app.delete('/api/media-library/entries', async (request, reply) => {
    const input = deleteBody.safeParse(request.body)
    if (!input.success) return badRequest(reply)
    const { userId } = requirePrincipal(request)
    const ids = [...new Set(input.data.entryIds)]
    const owned = and(
      eq(mediaEntries.userId, userId),
      inArray(mediaEntries.id, ids),
      inArray(mediaEntries.dramaId, db.select({ id: dramaMembers.dramaId }).from(dramaMembers).where(and(
        eq(dramaMembers.userId, userId), inArray(dramaMembers.role, ['owner', 'editor']),
      ))),
    )
    const members = await db.select({
      entryId: mediaEntries.id, dramaId: mediaEntries.dramaId, assetId: mediaEntryAssets.assetId,
    }).from(mediaEntries)
      .leftJoin(mediaEntryAssets, eq(mediaEntryAssets.entryId, mediaEntries.id))
      .where(owned)
    if (new Set(members.map(({ entryId }) => entryId)).size !== ids.length) return notFound(reply)

    const removed = await db.delete(mediaEntries).where(owned).returning({ id: mediaEntries.id })
    const deletedIds = new Set(removed.map(({ id }) => id))
    const candidates = members.flatMap(({ entryId, dramaId, assetId }) =>
      assetId && deletedIds.has(entryId) ? [{ dramaId, assetId }] : [])
    return { removed: removed.length, ...await cleanupMediaAssets(app, userId, candidates) }
  })

  app.post('/api/media-library/directories', async (request, reply) => {
    const input = directoryBody.safeParse(request.body)
    if (!input.success) return badRequest(reply)
    const { userId } = requirePrincipal(request)
    const id = randomUUID()
    await saveDirectory(userId, id, input.data.name)
    return reply.code(201).send({ id, name: input.data.name })
  })

  app.patch('/api/media-library/directories/:directoryId', async (request, reply) => {
    const { directoryId } = request.params as { directoryId: string }
    const input = directoryBody.safeParse(request.body)
    if (!input.success) return badRequest(reply)
    const { userId } = requirePrincipal(request)
    if (!await findDirectory(userId, directoryId)) return notFound(reply)
    await saveDirectory(userId, directoryId, input.data.name)
    return { id: directoryId, name: input.data.name }
  })

  app.delete('/api/media-library/directories/:directoryId', async (request, reply) => {
    const { directoryId } = request.params as { directoryId: string }
    const { userId } = requirePrincipal(request)
    const directory = await findDirectory(userId, directoryId)
    if (!directory) return notFound(reply)
    // Recommended directories are virtual until changed. A tombstone keeps a deleted
    // recommendation hidden without deleting anything collected in it.
    await saveDirectory(userId, directoryId, directory.name ?? '', true)
    return reply.code(204).send()
  })

  app.delete('/api/media-library/directories/:directoryId/entries/:entryId', async (request, reply) => {
    const { directoryId, entryId } = request.params as { directoryId: string; entryId: string }
    const { userId } = requirePrincipal(request)
    await db.delete(mediaDirectoryEntries).where(and(
      eq(mediaDirectoryEntries.userId, userId),
      eq(mediaDirectoryEntries.directoryId, directoryId),
      eq(mediaDirectoryEntries.entryId, entryId),
    ))
    return reply.code(204).send()
  })

  app.post('/api/dramas/:dramaId/media-library', async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const input = collectBody.safeParse(request.body)
    if (!input.success) return badRequest(reply)
    const { directoryId, directoryIds, members, title } = input.data
    const destinations = new Set(directoryIds)
    if (directoryId) destinations.add(directoryId)
    if (destinations.size) {
      const owned = new Set((await listDirectories(userId)).map(({ id }) => id))
      if (Array.from(destinations).some((id) => !owned.has(id))) return notFound(reply)
    }
    const memberIds = members.map(({ assetId }) => assetId)
    const readSourceAssets = () => db.select({ mimeType: assets.mimeType }).from(assets)
      .where(and(eq(assets.dramaId, dramaId), inArray(assets.id, memberIds)))
    const sourceAssets = await readSourceAssets()
    if (sourceAssets.length !== memberIds.length) return notFound(reply)
    const imageSet = sourceAssets.every(({ mimeType }) => mimeType.startsWith('image/'))
    const singleVideo = sourceAssets.length === 1 && sourceAssets[0]?.mimeType.startsWith('video/')
    if (!imageSet && !singleVideo) return badRequest(reply)

    const id = createHash('sha256').update(JSON.stringify([dramaId, userId, memberIds])).digest('hex')
    const guard = db.insert(mediaEntries).values({ id, dramaId, userId, title, createdAt: Date.now() })
      .onConflictDoUpdate({ target: mediaEntries.id, set: { id } }).returning({ id: mediaEntries.id })
    const writes: Parameters<typeof writeDbBatch>[2] = [
      db.insert(mediaEntryAssets).values(members.map(({ role, assetId }, position) => ({
        dramaId, userId, entryId: id, assetId, role, position,
      }))).onConflictDoNothing(),
    ]
    if (destinations.size) writes.push(db.insert(mediaDirectoryEntries)
      .values(Array.from(destinations, (directoryId) => ({ dramaId, userId, directoryId, entryId: id })))
      .onConflictDoNothing())
    try {
      await writeDbBatch(db, guard, writes)
    } catch (error) {
      // An asset can disappear after the lookup, before the batch holds its references.
      if ((await readSourceAssets()).length !== memberIds.length) return notFound(reply)
      throw error
    }
    return reply.code(201).send({ id })
  })

  app.post('/api/dramas/:dramaId/media-library/import', async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const input = importBody.safeParse(request.body)
    if (!input.success) return badRequest(reply)
    const [source] = await db.select({ id: assets.id, dramaId: assets.dramaId, mimeType: assets.mimeType })
      .from(mediaEntries)
      .innerJoin(dramaMembers, and(eq(dramaMembers.dramaId, mediaEntries.dramaId), eq(dramaMembers.userId, userId)))
      .innerJoin(mediaEntryAssets, eq(mediaEntryAssets.entryId, mediaEntries.id))
      .innerJoin(assets, and(eq(assets.dramaId, mediaEntries.dramaId), eq(assets.id, mediaEntryAssets.assetId)))
      .where(and(eq(mediaEntries.id, input.data.entryId), eq(mediaEntries.userId, userId), eq(assets.id, input.data.assetId),
        or(like(assets.mimeType, 'image/%'), like(assets.mimeType, 'video/%'))))
    if (!source) return notFound(reply)

    const kind = source.mimeType.startsWith('video/') ? 'video' : 'image'
    if (source.dramaId === dramaId) return { assetId: source.id, kind }

    // Reuse the destination's copy on retry while keeping canvas references local to each drama.
    const assetId = `asset_library_${createHash('sha256').update(JSON.stringify([dramaId, source.dramaId, source.id])).digest('hex')}`
    const [existing] = await db.select({ id: assets.id }).from(assets)
      .where(and(eq(assets.dramaId, dramaId), eq(assets.id, assetId)))
    if (existing) return { assetId, kind }
    const buffer = await app.storage.get(source.id)
    if (buffer === null) return notFound(reply)
    await storeAsset({ db, storage: app.storage }, {
      dramaId, assetId, buffer, mimeType: source.mimeType,
      type: kind === 'video' ? 'production_video' : 'production_image',
    })
    app.events.publish({ type: 'entities.changed', dramaId, kinds: ['assets'], sourceUserId: userId })
    return reply.code(201).send({ assetId, kind })
  })
}
