import { createHash } from 'node:crypto'
import { and, eq, inArray, like, ne } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { StageBlobRef, StageLibraryEntry } from '@dreamloom/script-core'
import { writeDbBatch, type Db } from '../db/index.js'
import {
  scene3dBlobRefs,
  scene3dCloneGroups,
  scene3dLibraryEntries,
  scene3dWriteOperations,
} from '../db/schema.js'
import type { ObjectStorage } from '../storage/types.js'
import { reapStageBlobs, storeStageBlob } from './blobs.js'
import { parseStagePackCatalog, stagePackPreviewsSchema, unpackStagePackCategory } from './pack-manifest.js'
import type { StagePackCatalog } from './pack-manifest.js'

export type StagePackRegistryOptions = {
  repository: string
  fetcher?: typeof fetch
}

type Pack = StagePackCatalog['packs'][number]
type Category = Pack['categories'][number]

export function stagePackMetadata(pack: Pack, category: Category, repository?: string) {
  return {
    id: pack.id, version: pack.version, name: pack.name,
    ...(pack.nameI18n && { nameI18n: pack.nameI18n }),
    ...(repository && { repository, sha256: category.sha256 }),
    category: {
      id: category.id, name: category.name,
      ...(category.nameI18n && { nameI18n: category.nameI18n }),
    },
  }
}

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

async function readResponse(fetcher: typeof fetch, url: string, limit: number) {
  const response = await fetcher(url, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok || !response.body) throw new Error(`Registry request failed (${response.status})`)
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let size = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > limit) throw new Error('Registry response exceeds size limit')
      chunks.push(Buffer.from(chunk.value))
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return Buffer.concat(chunks)
}

export class StagePackRegistry {
  readonly repository: string
  private readonly fetcher: typeof fetch
  private readonly storage: ObjectStorage | undefined
  private cached?: { catalog: StagePackCatalog; expires: number }
  private loading: Promise<StagePackCatalog> | undefined
  private cacheLoading: Promise<void> | undefined

  constructor(options: StagePackRegistryOptions, storage?: ObjectStorage) {
    if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(options.repository)) throw new Error('Invalid stage pack repository')
    this.repository = options.repository
    this.fetcher = options.fetcher ?? fetch
    this.storage = storage
  }

  async catalog(refresh = false): Promise<StagePackCatalog> {
    this.cacheLoading ??= this.loadCachedCatalog()
    await this.cacheLoading
    if (!refresh && this.cached && this.cached.expires > Date.now()) return this.cached.catalog
    this.loading ??= this.loadCatalog().finally(() => { this.loading = undefined })
    try {
      return await this.loading
    } catch (error) {
      if (!refresh && this.cached) return this.cached.catalog
      throw error
    }
  }

  async catalogForInstalledEntries(): Promise<StagePackCatalog> {
    return await this.cachedCatalog() ?? this.catalog()
  }

  async cachedCatalog(): Promise<StagePackCatalog | undefined> {
    this.cacheLoading ??= this.loadCachedCatalog()
    await this.cacheLoading
    return this.cached?.catalog
  }

  private async loadCatalog() {
    const url = `https://raw.githubusercontent.com/${this.repository}/main/catalog.json`
    const data = await readResponse(this.fetcher, url, 4 * 1024 * 1024)
    const catalog = parseStagePackCatalog(JSON.parse(data.toString('utf8')))
    const current = new Map(catalog.packs.map((pack) => [`${pack.id}@${pack.version}`, pack]))
    for (const previous of this.cached?.catalog.packs ?? []) {
      const key = `${previous.id}@${previous.version}`
      const incoming = current.get(key)
      if (!incoming) {
        catalog.packs.push(previous)
        continue
      }
      const categories = new Map(incoming.categories.map((category) => [category.id, category]))
      if (incoming.kind !== previous.kind || incoming.categories.length !== previous.categories.length
        || previous.categories.some((category) => {
          const replacement = categories.get(category.id)
          return !replacement || replacement.asset !== category.asset || replacement.sha256 !== category.sha256
            || replacement.size !== category.size || replacement.count !== category.count
        })) {
        throw new Error(`Immutable stage pack version changed: ${key}`)
      }
    }
    parseStagePackCatalog(catalog)
    const serialized = Buffer.from(JSON.stringify(catalog))
    if (serialized.length > 4 * 1024 * 1024) throw new Error('Stage pack catalog cache is full')
    this.cached = { catalog, expires: Date.now() + 5 * 60_000 }
    await this.storage?.put(this.cacheKey(), serialized, 'application/json').catch(() => {})
    return catalog
  }

  private cacheKey() {
    return `stage-packs/catalog-${digest(this.repository)}.json`
  }

  private async loadCachedCatalog() {
    if (!this.storage) return
    try {
      const data = await this.storage.get(this.cacheKey())
      if (!data || data.length > 4 * 1024 * 1024) return
      this.cached = { catalog: parseStagePackCatalog(JSON.parse(data.toString('utf8'))), expires: 0 }
    } catch {}
  }

  async category(pack: Pack, category: Category) {
    const tag = `${pack.id}-v${pack.version}`
    const url = `https://github.com/${this.repository}/releases/download/${tag}/${category.asset}`
    const bytes = await readResponse(this.fetcher, url, category.size)
    return unpackStagePackCategory(bytes, category, pack.kind)
  }

  async previews() {
    const url = `https://raw.githubusercontent.com/${this.repository}/main/previews.json`
    const data = await readResponse(this.fetcher, url, 1024 * 1024)
    const manifest = stagePackPreviewsSchema.parse(JSON.parse(data.toString('utf8')))
    return manifest.packs.map((pack) => ({
      id: pack.id,
      version: pack.version,
      previewUrls: pack.images.map((asset) => `https://raw.githubusercontent.com/${this.repository}/main/previews/${pack.id}-v${pack.version}/${asset}`),
    }))
  }

  groupId(dramaId: string, pack: Pack, category: Category) {
    return `stagepack_${digest(JSON.stringify([this.repository, dramaId, pack.id, pack.version, category.id, category.sha256]))}`
  }
}

export function stagePackKey(pack: Pick<Pack, 'id' | 'version'>, category: Pick<Category, 'id'>) {
  return `${pack.id}@${pack.version}/${category.id}`
}

export function entryStagePack(entry: unknown) {
  const pack = (entry as { pack?: ReturnType<typeof stagePackMetadata> } | null)?.pack
  return pack?.id && pack.version && pack.category?.id ? pack : undefined
}

export async function installedStagePacks(db: Db, repository: string) {
  const rows = await db.select({
    entry: scene3dLibraryEntries.entryJson,
    groupId: scene3dCloneGroups.id,
  })
    .from(scene3dLibraryEntries)
    .innerJoin(scene3dCloneGroups, eq(scene3dCloneGroups.id, scene3dLibraryEntries.cloneGroupId))
    .where(and(
      eq(scene3dCloneGroups.dramaId, 'global'),
      eq(scene3dCloneGroups.state, 'committed'),
      like(scene3dCloneGroups.id, 'stagepack_%'),
    ))
  const keys = new Set<string>()
  const groups = new Set<string>()
  for (const { entry, groupId } of rows) {
    if (!groupId.startsWith('stagepack_')) continue
    groups.add(groupId)
    const pack = entryStagePack(entry)
    if (pack && (!pack.repository || pack.repository === repository)) {
      const key = stagePackKey(pack, pack.category)
      keys.add(pack.sha256 ? `${key}:${pack.sha256}` : key)
    }
  }
  return { keys, groups }
}

export function isStagePackInstalled(
  installed: Awaited<ReturnType<typeof installedStagePacks>>,
  registry: StagePackRegistry,
  pack: Pack,
  category: Category,
) {
  const key = stagePackKey(pack, category)
  return installed.groups.has(registry.groupId('global', pack, category))
    || installed.keys.has(`${key}:${category.sha256}`) || installed.keys.has(key)
}

export async function installStagePackCategory(
  db: Db,
  storage: ObjectStorage,
  registry: StagePackRegistry,
  userId: string,
  pack: Pack,
  category: Category,
) {
  const groupId = registry.groupId('global', pack, category)
  const installed = await installedStagePacks(db, registry.repository)
  if (isStagePackInstalled(installed, registry, pack, category)) return
  const now = Date.now()
  const reserved = await db.insert(scene3dCloneGroups).values({
    id: groupId, dramaId: 'global', userId, createdAt: now,
  }).onConflictDoNothing().returning({ id: scene3dCloneGroups.id })
  if (!reserved.length) {
    const [existing] = await db.select({ state: scene3dCloneGroups.state }).from(scene3dCloneGroups)
      .where(eq(scene3dCloneGroups.id, groupId))
    if (existing?.state === 'committed') return
    throw new Error('Stage pack installation is already running')
  }
  const writtenBlobIds = new Set<string>()
  try {
    const payload = await registry.category(pack, category)
    const blobIds = new Map<string, string>()
    for (const [path, content] of Object.entries(payload.files)) {
      const mimeType = path.toLowerCase().endsWith('.glb') ? 'model/gltf-binary'
        : path.toLowerCase().endsWith('.png') ? 'image/png'
          : path.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/jpeg'
      const buffer = Buffer.from(content, 'base64')
      writtenBlobIds.add(createHash('sha256').update(buffer).digest('hex'))
      const stored = await storeStageBlob({ db, storage }, { dramaId: 'global', userId, buffer, mimeType })
      blobIds.set(path, stored.blobId)
    }
    for (const source of payload.entries) {
      const id = `stageasset_${digest(`${groupId}:${source.id}`)}`
      const operationId = createId('stageop')
      const thumbnailId = source.thumbnail ? blobIds.get(source.thumbnail) : undefined
      const refs: StageBlobRef[] = []
      if (thumbnailId) refs.push({ blobId: thumbnailId, role: 'thumbnail' })
      const common = {
        id, name: source.name, rig: source.rig, createdAt: now,
        ...(source.nameI18n && { nameI18n: source.nameI18n }),
        pack: stagePackMetadata(pack, category, registry.repository),
        ...(thumbnailId && { thumbnailId }),
      }
      let entry: StageLibraryEntry
      if (source.kind === 'model') {
        const blobId = blobIds.get(source.file)!
        refs.push({ blobId, role: 'model' })
        entry = { ...common, kind: 'model', blobId, contentHash: source.contentHash ?? blobId,
          boneCount: source.boneCount, vertexCount: source.vertexCount }
      } else if (source.kind === 'animation') {
        const blobId = blobIds.get(source.file)!
        refs.push({ blobId, role: 'animation' })
        entry = { ...common, kind: 'animation', blobId, contentHash: blobId, duration: source.duration, packs: [category.name] }
      } else {
        entry = { ...common, kind: 'pose', bones: source.bones, ...(source.coordinateSystem && { coordinateSystem: source.coordinateSystem }) }
      }
      await db.insert(scene3dWriteOperations).values({
        id: operationId, dramaId: 'global', userId, ownerType: 'library_entry', ownerId: id, cloneGroupId: groupId, createdAt: now,
      })
      if (refs.length) {
        await db.insert(scene3dBlobRefs).values(refs.map((ref) => ({
          dramaId: 'global', userId, ownerType: 'library_entry' as const, ownerId: id, operationId,
          blobId: ref.blobId, role: ref.role, cacheState: 'committed' as const, createdAt: now,
        })))
      }
      await db.insert(scene3dLibraryEntries).values({
        id, dramaId: 'global', userId, kind: entry.kind, name: entry.name, scope: 'global',
        entryJson: entry, blobRefsJson: refs, referenceOperationId: operationId, cloneGroupId: groupId,
        createdAt: now, updatedAt: now,
      })
      await db.update(scene3dWriteOperations).set({ state: 'committed' }).where(eq(scene3dWriteOperations.id, operationId))
    }
    await db.update(scene3dCloneGroups).set({ state: 'committed', committedAt: Date.now() }).where(
      and(eq(scene3dCloneGroups.id, groupId), eq(scene3dCloneGroups.state, 'pending')),
    )
  } catch (error) {
    const operations = await db.select({ id: scene3dWriteOperations.id }).from(scene3dWriteOperations).where(
      eq(scene3dWriteOperations.cloneGroupId, groupId),
    )
    for (const operation of operations) {
      await db.delete(scene3dBlobRefs).where(eq(scene3dBlobRefs.operationId, operation.id))
    }
    await db.delete(scene3dCloneGroups).where(eq(scene3dCloneGroups.id, groupId))
    await reapStageBlobs(db, storage, [...writtenBlobIds])
    throw error
  }
}

export async function adoptDramaStagePacks(db: Db, registry: StagePackRegistry) {
  const groups = await db.select({ id: scene3dCloneGroups.id, dramaId: scene3dCloneGroups.dramaId })
    .from(scene3dCloneGroups).where(and(
      like(scene3dCloneGroups.id, 'stagepack_%'),
      eq(scene3dCloneGroups.state, 'committed'),
      ne(scene3dCloneGroups.dramaId, 'global'),
    ))
  for (const group of groups) {
    if (!/^stagepack_[a-f0-9]{64}$/.test(group.id)) continue
    const entries = await db.select({ id: scene3dLibraryEntries.id, entry: scene3dLibraryEntries.entryJson })
      .from(scene3dLibraryEntries).where(eq(scene3dLibraryEntries.cloneGroupId, group.id))
    let packMetadata = entries.map(({ entry }) => entryStagePack(entry)).find(Boolean)
    if (!packMetadata?.repository) {
      const catalog = await registry.cachedCatalog()
      for (const pack of catalog?.packs ?? []) {
        const category = pack.categories.find((item) => registry.groupId(group.dramaId, pack, item) === group.id)
        if (category) {
          packMetadata = stagePackMetadata(pack, category, registry.repository)
          break
        }
      }
    }
    const missing = entries.filter(({ entry }) => !entryStagePack(entry)?.repository)
    const operations = db.select({ id: scene3dWriteOperations.id }).from(scene3dWriteOperations)
      .where(eq(scene3dWriteOperations.cloneGroupId, group.id))
    await writeDbBatch(db, db.update(scene3dCloneGroups).set({ dramaId: 'global' }).where(and(
      eq(scene3dCloneGroups.id, group.id), eq(scene3dCloneGroups.dramaId, group.dramaId),
    )).returning({ id: scene3dCloneGroups.id }), [
      db.update(scene3dLibraryEntries).set({ dramaId: 'global', scope: 'global' })
        .where(eq(scene3dLibraryEntries.cloneGroupId, group.id)),
      db.update(scene3dBlobRefs).set({ dramaId: 'global' }).where(inArray(scene3dBlobRefs.operationId, operations)),
      db.update(scene3dWriteOperations).set({ dramaId: 'global' })
        .where(eq(scene3dWriteOperations.cloneGroupId, group.id)),
      ...missing.flatMap(({ id, entry }) => packMetadata && typeof entry === 'object' && entry !== null
        ? [db.update(scene3dLibraryEntries).set({ entryJson: { ...entry, pack: packMetadata } })
          .where(eq(scene3dLibraryEntries.id, id))]
        : []),
    ])
  }
}
