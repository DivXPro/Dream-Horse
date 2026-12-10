import { createHash } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { StageBlobRef, StageLibraryEntry } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import { scene3dBlobRefs, scene3dCloneGroups, scene3dLibraryEntries, scene3dWriteOperations } from '../db/schema.js'
import type { ObjectStorage } from '../storage/types.js'
import { reapStageBlobs, storeStageBlob } from './blobs.js'
import { parseStagePackCatalog, unpackStagePackCategory } from './pack-manifest.js'
import type { StagePackCatalog } from './pack-manifest.js'

export type StagePackRegistryOptions = {
  repository: string
  fetcher?: typeof fetch
}

type Pack = StagePackCatalog['packs'][number]
type Category = Pack['categories'][number]

export function stagePackMetadata(pack: Pack, category: Category) {
  return {
    id: pack.id, version: pack.version, name: pack.name,
    ...(pack.nameI18n && { nameI18n: pack.nameI18n }),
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
    this.cacheLoading ??= this.loadCachedCatalog()
    await this.cacheLoading
    return this.cached?.catalog ?? this.catalog()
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

  groupId(dramaId: string, pack: Pack, category: Category) {
    return `stagepack_${digest(JSON.stringify([this.repository, dramaId, pack.id, pack.version, category.id, category.sha256]))}`
  }
}

export async function installStagePackCategory(
  db: Db,
  storage: ObjectStorage,
  registry: StagePackRegistry,
  dramaId: string,
  userId: string,
  pack: Pack,
  category: Category,
) {
  const groupId = registry.groupId(dramaId, pack, category)
  const existing = (await db.select().from(scene3dCloneGroups).where(eq(scene3dCloneGroups.id, groupId)))[0]
  if (existing?.state === 'committed') return
  if (existing) throw new Error('Stage pack installation is already running')
  const payload = await registry.category(pack, category)
  const now = Date.now()
  const reserved = await db.insert(scene3dCloneGroups).values({
    id: groupId, dramaId, userId, createdAt: now,
  }).onConflictDoNothing().returning({ id: scene3dCloneGroups.id })
  if (!reserved.length) throw new Error('Stage pack installation is already running')
  const writtenBlobIds = new Set<string>()
  try {
    const blobIds = new Map<string, string>()
    for (const [path, content] of Object.entries(payload.files)) {
      const mimeType = path.toLowerCase().endsWith('.glb') ? 'model/gltf-binary'
        : path.toLowerCase().endsWith('.png') ? 'image/png'
          : path.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/jpeg'
      const buffer = Buffer.from(content, 'base64')
      writtenBlobIds.add(createHash('sha256').update(buffer).digest('hex'))
      const stored = await storeStageBlob({ db, storage }, { dramaId, userId, buffer, mimeType })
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
        pack: stagePackMetadata(pack, category),
        ...(thumbnailId && { thumbnailId }),
      }
      let entry: StageLibraryEntry
      if (source.kind === 'animation') {
        const blobId = blobIds.get(source.file)!
        refs.push({ blobId, role: 'animation' })
        entry = { ...common, kind: 'animation', blobId, contentHash: blobId, duration: source.duration, packs: [category.name] }
      } else {
        entry = { ...common, kind: 'pose', bones: source.bones, ...(source.coordinateSystem && { coordinateSystem: source.coordinateSystem }) }
      }
      await db.insert(scene3dWriteOperations).values({
        id: operationId, dramaId, userId, ownerType: 'library_entry', ownerId: id, cloneGroupId: groupId, createdAt: now,
      })
      if (refs.length) {
        await db.insert(scene3dBlobRefs).values(refs.map((ref) => ({
          dramaId, userId, ownerType: 'library_entry' as const, ownerId: id, operationId,
          blobId: ref.blobId, role: ref.role, cacheState: 'committed' as const, createdAt: now,
        })))
      }
      await db.insert(scene3dLibraryEntries).values({
        id, dramaId, userId, kind: entry.kind, name: entry.name, scope: 'drama',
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
