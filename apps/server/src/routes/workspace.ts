import type { FastifyInstance, FastifyReply } from 'fastify'
import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, gt, max, notExists, sql } from 'drizzle-orm'
import { LOCAL_USER_ID } from '../identity.js'
import {
  agentAttachments,
  agentSessions,
  assets,
  characterRelations,
  characters,
  imageGenJobs,
  localPreferences,
  locationRelations,
  locations,
  props,
  providerSettings,
  scene3dBlobGrants,
  scene3dBlobRefs,
  scene3dBlobs,
  scene3dCloneGroups,
  scene3dLibraryEntries,
  scene3dSceneLibraryEntries,
  scene3dScenes,
  scene3dWriteOperations,
  videoGenJobs,
  videoProviderResources,
  workspaceSnapshot,
  workspaceUpdates,
  workspaces,
  worldSettings,
} from '../db/schema.js'
import { registerWorkspace, requireTenant } from '../tenancy.js'

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

// Local DTO types — plain JSON shapes, no coupling to script-core for these.
type SnapshotDto = {
  workspaceId: string
  snapshotBytes: string // base64
  frontier: string
  version: string // base64
  createdAt: number
}

type UpdateDto = {
  workspaceId: string
  sequence: number
  bytes: string // base64
  createdAt: number
}

function badRequest(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: { code: 'BAD_REQUEST', message } })
}

function notFound(reply: FastifyReply, message: string) {
  return reply.code(404).send({ error: { code: 'NOT_FOUND', message } })
}

function isSnapshotDto(body: unknown): body is SnapshotDto {
  if (typeof body !== 'object' || body === null) return false
  const b = body as Record<string, unknown>
  return (
    typeof b.workspaceId === 'string' &&
    typeof b.snapshotBytes === 'string' &&
    typeof b.frontier === 'string' &&
    typeof b.version === 'string' &&
    typeof b.createdAt === 'number'
  )
}

function parseUpdatesBody(body: unknown): { bytes: string; createdAt: number }[] | null {
  if (typeof body !== 'object' || body === null) return null
  const updates = (body as Record<string, unknown>).updates
  if (!Array.isArray(updates)) return null
  for (const u of updates) {
    if (typeof u !== 'object' || u === null) return null
    const r = u as Record<string, unknown>
    if (typeof r.bytes !== 'string' || typeof r.createdAt !== 'number') return null
  }
  return updates as { bytes: string; createdAt: number }[]
}

export function workspaceRoutes(app: FastifyInstance) {
  const db = app.db

  // GET /api/workspaces: list the current user's workspace catalog.
  app.get('/api/workspaces', async () => {
    const rows = await db
      .select({ id: workspaces.id, name: workspaces.name, createdAt: workspaces.createdAt })
      .from(workspaces)
      .where(eq(workspaces.userId, LOCAL_USER_ID))
      .orderBy(desc(workspaces.createdAt))
    return { workspaces: rows }
  })

  // POST /api/workspaces: create a script workspace without fixture data.
  app.post('/api/workspaces', async (request, reply) => {
    const body = request.body
    if (typeof body !== 'object' || body === null || !('name' in body)) {
      return badRequest(reply, 'name is required')
    }
    const name = (body as { name: unknown }).name
    if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 120) {
      return badRequest(reply, 'name must be between 1 and 120 characters')
    }
    const workspace = { id: `workspace_${randomUUID()}`, name: name.trim(), createdAt: Date.now() }
    await registerWorkspace(db, workspace.id, workspace.name, LOCAL_USER_ID)
    return reply.code(201).send(workspace)
  })

  app.patch('/api/workspaces/:workspaceId', async (request, reply) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const body = request.body
    if (typeof body !== 'object' || body === null || !('name' in body)) {
      return badRequest(reply, 'name is required')
    }
    const name = (body as { name: unknown }).name
    if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 120) {
      return badRequest(reply, 'name must be between 1 and 120 characters')
    }
    const rows = await db
      .update(workspaces)
      .set({ name: name.trim() })
      .where(and(eq(workspaces.id, workspaceId), eq(workspaces.userId, LOCAL_USER_ID)))
      .returning({ id: workspaces.id, name: workspaces.name, createdAt: workspaces.createdAt })
    if (!rows[0]) return notFound(reply, 'workspace not found')
    return rows[0]
  })

  // DELETE /api/workspaces/:workspaceId: permanently delete a script and every
  // workspace-scoped row. The workspace row goes last so a mid-way failure
  // leaves the script reachable in the catalog for a retry. Object storage is
  // cleaned best-effort after the rows are gone (a leftover blob is unreachable
  // because every read keys off a row).
  app.delete('/api/workspaces/:workspaceId', async (request, reply) => {
    const tenant = requireTenant(request)
    const { workspaceId } = request.params as { workspaceId: string }
    const owned = await db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(and(eq(workspaces.id, workspaceId), eq(workspaces.userId, tenant.userId)))
    if (owned.length === 0) return notFound(reply, 'workspace not found')

    // Collect object keys before their rows are deleted/cascaded.
    const [assetRows, attachmentRows] = await Promise.all([
      db.select({ id: assets.id }).from(assets).where(eq(assets.workspaceId, workspaceId)),
      db
        .select({ storageKey: agentAttachments.storageKey })
        .from(agentAttachments)
        .where(eq(agentAttachments.workspaceId, workspaceId)),
    ])

    // 3D stage joins first: scene/library-entry links reference scenes, entries
    // and write operations; blob refs reference blobs and write operations.
    await db.delete(scene3dSceneLibraryEntries).where(eq(scene3dSceneLibraryEntries.workspaceId, workspaceId))
    await db.delete(scene3dBlobRefs).where(eq(scene3dBlobRefs.workspaceId, workspaceId))
    await db.delete(scene3dBlobGrants).where(eq(scene3dBlobGrants.workspaceId, workspaceId))
    await db.delete(scene3dScenes).where(eq(scene3dScenes.workspaceId, workspaceId))
    await db.delete(scene3dLibraryEntries).where(eq(scene3dLibraryEntries.workspaceId, workspaceId))
    await db.delete(scene3dWriteOperations).where(eq(scene3dWriteOperations.workspaceId, workspaceId))
    // Blobs are content-addressed and global library clones may still reference
    // this workspace's uploads, so only reap blobs with no remaining refs.
    const removedBlobs = await db
      .delete(scene3dBlobs)
      .where(and(
        eq(scene3dBlobs.workspaceId, workspaceId),
        notExists(
          db.select().from(scene3dBlobRefs).where(eq(scene3dBlobRefs.blobId, scene3dBlobs.id)),
        ),
      ))
      .returning({ storageKey: scene3dBlobs.storageKey })
    await db.delete(scene3dCloneGroups).where(eq(scene3dCloneGroups.workspaceId, workspaceId))

    // Agent sessions own messages, attachments and quota reservations via FK
    // cascade, so deleting the session rows clears those children too.
    await db.delete(agentSessions).where(eq(agentSessions.workspaceId, workspaceId))
    await db.delete(assets).where(eq(assets.workspaceId, workspaceId))
    await db.delete(videoGenJobs).where(eq(videoGenJobs.workspaceId, workspaceId))
    await db.delete(videoProviderResources).where(eq(videoProviderResources.workspaceId, workspaceId))
    await db.delete(imageGenJobs).where(eq(imageGenJobs.workspaceId, workspaceId))
    await db.delete(providerSettings).where(eq(providerSettings.workspaceId, workspaceId))

    await db.delete(characterRelations).where(eq(characterRelations.workspaceId, workspaceId))
    await db.delete(locationRelations).where(eq(locationRelations.workspaceId, workspaceId))
    await db.delete(characters).where(eq(characters.workspaceId, workspaceId))
    await db.delete(locations).where(eq(locations.workspaceId, workspaceId))
    await db.delete(props).where(eq(props.workspaceId, workspaceId))
    await db.delete(worldSettings).where(eq(worldSettings.workspaceId, workspaceId))

    await db.delete(workspaceUpdates).where(eq(workspaceUpdates.workspaceId, workspaceId))
    await db.delete(workspaceSnapshot).where(eq(workspaceSnapshot.workspaceId, workspaceId))
    await db.delete(localPreferences).where(eq(localPreferences.workspaceId, workspaceId))
    await db
      .delete(workspaces)
      .where(and(eq(workspaces.id, workspaceId), eq(workspaces.userId, tenant.userId)))

    for (const key of [
      ...attachmentRows.map((row) => row.storageKey),
      ...removedBlobs.map((row) => row.storageKey),
    ]) {
      if (!key) continue
      try {
        await app.storage.delete(key)
      } catch {
        // Leftover blob is unreachable via the API; keep the deletion successful.
      }
    }
    for (const row of assetRows) {
      try {
        await app.storage.delete(row.id)
      } catch {
        // Same best-effort cleanup contract as the asset reaper.
      }
    }

    return reply.code(204).send()
  })

  // GET /api/workspaces/:workspaceId/snapshot
  app.get('/api/workspaces/:workspaceId/snapshot', async (request, reply) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const row = (
      await db
        .select()
        .from(workspaceSnapshot)
        .where(eq(workspaceSnapshot.workspaceId, workspaceId))
    )[0]
    if (!row) return notFound(reply, 'snapshot not found')
    const dto: SnapshotDto = {
      workspaceId: row.workspaceId,
      snapshotBytes: row.snapshotBytes,
      frontier: row.frontier,
      version: row.version,
      createdAt: row.createdAt,
    }
    return dto
  })

  // PUT /api/workspaces/:workspaceId/snapshot
  app.put('/api/workspaces/:workspaceId/snapshot', async (request, reply) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const body = request.body
    if (!isSnapshotDto(body)) return badRequest(reply, 'invalid snapshot body')
    await db
      .insert(workspaceSnapshot)
      .values({
        workspaceId,
        snapshotBytes: body.snapshotBytes,
        frontier: body.frontier,
        version: body.version,
        createdAt: body.createdAt,
      })
      .onConflictDoUpdate({
        target: workspaceSnapshot.workspaceId,
        set: {
          snapshotBytes: body.snapshotBytes,
          frontier: body.frontier,
          version: body.version,
          createdAt: body.createdAt,
        },
      })
    return reply.code(204).send()
  })

  // GET /api/workspaces/:workspaceId/updates?since=<seq>
  app.get('/api/workspaces/:workspaceId/updates', async (request, reply) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const { since } = request.query as { since?: string }
    const conditions = [eq(workspaceUpdates.workspaceId, workspaceId)]
    if (since !== undefined) {
      const sinceSeq = Number(since)
      if (!Number.isInteger(sinceSeq)) return badRequest(reply, 'invalid since parameter')
      conditions.push(gt(workspaceUpdates.sequence, sinceSeq))
    }
    const rows = await db
      .select()
      .from(workspaceUpdates)
      .where(and(...conditions))
      .orderBy(asc(workspaceUpdates.sequence))
    const updates: UpdateDto[] = rows.map((row) => ({
      workspaceId: row.workspaceId,
      sequence: row.sequence,
      bytes: row.bytes,
      createdAt: row.createdAt,
    }))
    return { updates }
  })

  // POST /api/workspaces/:workspaceId/updates
  app.post('/api/workspaces/:workspaceId/updates', async (request, reply) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const updates = parseUpdatesBody(request.body)
    if (!updates) return badRequest(reply, 'invalid updates body')
    // 顺序写(无显式事务):drizzle 事务回调在 better-sqlite3 下必须同步、
    // Postgres 下必须异步,无可移植形态,故摊平。多行插入是单条 SQL,批内原子;
    // 崩溃窗口=整批未写(安全),并发同 max 竞态在单机单推送端下不存在,
    // SaaS 落地时在 Postgres 适配层包回异步事务。
    const row = (
      await db
        .select({ maxSequence: max(workspaceUpdates.sequence) })
        .from(workspaceUpdates)
        .where(eq(workspaceUpdates.workspaceId, workspaceId))
    )[0]
    const base = (row?.maxSequence ?? 0) + 1
    await db.insert(workspaceUpdates).values(
      updates.map((u, i) => ({
        workspaceId,
        sequence: base + i,
        bytes: u.bytes,
        createdAt: u.createdAt,
      })),
    )
    const sequences = updates.map((_, i) => base + i)
    return { sequences }
  })

  // GET /api/workspaces/:workspaceId/updates/meta
  app.get('/api/workspaces/:workspaceId/updates/meta', async (request) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const row = (
      await db
        .select({
          count: sql<number>`count(*)`,
          bytes: sql<number>`coalesce(sum(length(${workspaceUpdates.bytes}) * 3 / 4 - (CASE WHEN substr(${workspaceUpdates.bytes}, -2) = '==' THEN 2 WHEN substr(${workspaceUpdates.bytes}, -1) = '=' THEN 1 ELSE 0 END)), 0)`,
          maxSequence: sql<number>`coalesce(${max(workspaceUpdates.sequence)}, 0)`,
        })
        .from(workspaceUpdates)
        .where(eq(workspaceUpdates.workspaceId, workspaceId))
    )[0]
    return {
      count: row?.count ?? 0,
      bytes: Math.floor(row?.bytes ?? 0),
      maxSequence: row?.maxSequence ?? 0,
    }
  })

  // DELETE /api/workspaces/:workspaceId/updates
  app.delete('/api/workspaces/:workspaceId/updates', async (request, reply) => {
    const { workspaceId } = request.params as { workspaceId: string }
    await db.delete(workspaceUpdates).where(eq(workspaceUpdates.workspaceId, workspaceId))
    return reply.code(204).send()
  })

  // GET /api/workspaces/:workspaceId/preferences?prefix=<p>
  app.get('/api/workspaces/:workspaceId/preferences', async (request) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const { prefix } = request.query as { prefix?: string }
    const conditions = [eq(localPreferences.workspaceId, workspaceId)]
    if (prefix !== undefined) {
      conditions.push(
        sql`${localPreferences.key} LIKE ${`${escapeLikePattern(prefix)}%`} ESCAPE '\\'`,
      )
    }
    const rows = await db
      .select({ key: localPreferences.key, value: localPreferences.value })
      .from(localPreferences)
      .where(and(...conditions))
      .orderBy(asc(localPreferences.key))
    return { preferences: rows }
  })

  // GET /api/workspaces/:workspaceId/preferences/:key
  app.get('/api/workspaces/:workspaceId/preferences/:key', async (request, reply) => {
    const { workspaceId, key } = request.params as { workspaceId: string; key: string }
    const row = (
      await db
        .select()
        .from(localPreferences)
        .where(and(eq(localPreferences.workspaceId, workspaceId), eq(localPreferences.key, key)))
    )[0]
    if (!row) return notFound(reply, 'preference not found')
    return { value: row.value }
  })

  // PUT /api/workspaces/:workspaceId/preferences/:key
  app.put('/api/workspaces/:workspaceId/preferences/:key', async (request, reply) => {
    const { workspaceId, key } = request.params as { workspaceId: string; key: string }
    const body = request.body
    if (typeof body !== 'object' || body === null || !('value' in body)) {
      return badRequest(reply, 'invalid preference body')
    }
    const { value } = body as { value: unknown }
    await db
      .insert(localPreferences)
      .values({ workspaceId, key, value })
      .onConflictDoUpdate({
        target: [localPreferences.workspaceId, localPreferences.key],
        set: { value },
      })
    return reply.code(204).send()
  })

  // DELETE /api/workspaces/:workspaceId/preferences/:key
  app.delete('/api/workspaces/:workspaceId/preferences/:key', async (request, reply) => {
    const { workspaceId, key } = request.params as { workspaceId: string; key: string }
    await db
      .delete(localPreferences)
      .where(and(eq(localPreferences.workspaceId, workspaceId), eq(localPreferences.key, key)))
    return reply.code(204).send()
  })
}
