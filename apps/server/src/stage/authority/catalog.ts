import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { seedAssetsManifest } from '@dreamerbird/workbench/asset-manifest'
import { sharedRigFromGlb } from '@dreamerbird/workbench/collaboration'
import { mannequinCatalog } from './mannequins.js'
import type { SharedDomainContext } from '@dreamerbird/workbench/collaboration'
import { collectStageLibraryReferences } from '@dreamloom/script-core'
import { and, eq, inArray, or } from 'drizzle-orm'
import type { Db } from '../../db/index.js'
import { scene3dBlobGrants, scene3dBlobs, scene3dLibraryEntries, scene3dScenes } from '../../db/schema.js'
import { stageCloneVisible } from '../blobs.js'
import type { SceneRow } from './store.js'
import { builtinRigBones, builtinRigs } from './builtinRigs.js'

const bundledRigs = new Map<string, ReturnType<typeof sharedRigFromGlb>>()

function bundledRig(file: string) {
  const cached = bundledRigs.get(file)
  if (cached) return cached
  const dir = process.env.DREAMLOOM_STAGE_MODEL_DIR
  const path = dir ? join(dir, file) : createRequire(import.meta.url).resolve(`@dreamerbird/workbench/assets/models/${file}`)
  const rig = sharedRigFromGlb(readFileSync(path))
  bundledRigs.set(file, rig)
  return rig
}

/** Build the authority's catalog from host-visible rows, never from a client edit. */
export async function loadCatalog(db: Db, scene: SceneRow) {
  const visibleScope = (table: typeof scene3dLibraryEntries | typeof scene3dScenes) => and(
    or(eq(table.dramaId, scene.dramaId), eq(table.scope, 'global')),
    stageCloneVisible(db, table.cloneGroupId),
  )
  const [entries, scenes, grants] = await Promise.all([
    db.select().from(scene3dLibraryEntries).where(visibleScope(scene3dLibraryEntries)),
    db.select({ blobRefs: scene3dScenes.blobRefsJson }).from(scene3dScenes).where(visibleScope(scene3dScenes)),
    db.select({ blobId: scene3dBlobGrants.blobId }).from(scene3dBlobGrants)
      .where(eq(scene3dBlobGrants.dramaId, scene.dramaId)),
  ])
  const visibleBlobIds = new Set([
    ...grants.map(grant => grant.blobId),
    ...entries.flatMap(entry => entry.blobRefsJson.map(ref => ref.blobId)),
    ...scenes.flatMap(row => row.blobRefs.map(ref => ref.blobId)),
  ])
  const blobs = visibleBlobIds.size ? await db.select({ id: scene3dBlobs.id }).from(scene3dBlobs)
    .where(inArray(scene3dBlobs.id, [...visibleBlobIds])) : []
  const existingBlobs = new Set(blobs.map(({ id }) => id))
  const textures = new Set(existingBlobs)
  const models = new Set<string>()
  const modelSlots = new Map<string, string[]>()
  const modelRigs = new Map<string, string>()
  const rigs = new Map(builtinRigs)
  const rigBones = new Map<string, Set<string>>()
  const clips = new Map<string, { rig: string; durationMs: number }>()
  const gestures = new Map<string, { name: string; rig: string; bones: Record<string, { rotation?: [number, number, number, number]; position?: [number, number, number] }> }>()
  for (const row of entries) {
    const entry = row.entryJson as Record<string, unknown>
    if (!entry || entry.id !== row.id || entry.kind !== row.kind || typeof entry.rig !== 'string') continue
    if (row.blobRefsJson.some(ref => !existingBlobs.has(ref.blobId))) continue
    if (row.kind === 'model') {
      models.add(row.id)
      modelRigs.set(row.id, entry.rig)
    } else if (row.kind === 'animation' && typeof entry.duration === 'number' && Number.isFinite(entry.duration) && entry.duration >= 0) {
      clips.set(row.id, { rig: entry.rig, durationMs: entry.duration * 1000 })
    } else if (row.kind === 'pose' && typeof entry.name === 'string' && entry.bones && typeof entry.bones === 'object') {
      gestures.set(row.id, { name: entry.name, rig: entry.rig, bones: entry.bones as Record<string, { rotation?: [number, number, number, number]; position?: [number, number, number] }> })
    }
  }
  // These models ship with the application rather than the database library.
  for (const [id, rig, slot] of mannequinCatalog) {
    modelSlots.set(id, [slot])
    models.add(id)
    modelRigs.set(id, rig)
    const bones = builtinRigBones.get(id)
    if (bones) {
      rigBones.set(rig, new Set(bones))
    }
  }
  for (const model of seedAssetsManifest.models) {
    const id = model.entryId ?? `seed-model-${model.contentHash}`
    models.add(id)
    if (!model.boneCount) continue
    const rig = bundledRig(model.file)
    modelRigs.set(id, model.rig)
    rigs.set(id, rig)
    rigBones.set(model.rig, new Set(Object.keys(rig.parents)))
  }
  const context: SharedDomainContext = {
    models, modelSlots,
    textures,
    animationCatalog: { modelRigs, rigBones, rigs, clips, gestures },
  }
  const available = new Set(entries.map(({ id }) => id))
  const candidates = [...new Set([...available, ...scene.libraryEntryIdsJson])]
  return {
    context,
    refs(state: unknown) {
      // Inspect recognized storage IDs even if they are absent from this tenant's catalog.
      // JSON-encoded placement and animation documents are common in stage state.
      const unknownEntries = new Set<string>()
      const unknownBlobs = new Set<string>()
      const externalBlobs = new Set<string>()
      const visit = (value: unknown, key = ''): void => {
        if (typeof value === 'string') {
          if (/^blob:[a-f0-9]{64}$/.test(value)) {
            const blobId = value.slice(5)
            externalBlobs.add(blobId)
            if (!textures.has(blobId)) unknownBlobs.add(blobId)
          }
          if (/^stageasset_[a-zA-Z0-9_-]+$/.test(value) && !available.has(value)) unknownEntries.add(value)
          if (/^(?:textureId|mapBlobId|normalMapBlobId|roughnessMapBlobId|metalnessMapBlobId|emissiveMapBlobId)$/.test(key) &&
              /^[a-f0-9]{64}$/.test(value) && !textures.has(value)) unknownBlobs.add(value)
          if (/^[\[{]/.test(value.trim())) {
            try { visit(JSON.parse(value)) } catch { /* ordinary text */ }
          }
        } else if (Array.isArray(value)) value.forEach(item => visit(item))
        else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => visit(v, k))
      }
      visit(state)
      if (unknownEntries.size || unknownBlobs.size) throw new Error('Scene references an unavailable asset')
      const entryIds = [...collectStageLibraryReferences(state, candidates)]
      if (entryIds.some(id => !available.has(id))) throw new Error('Scene references an unavailable library entry')
      const blobIds = [...new Set([
        ...collectStageLibraryReferences(state, [...new Set([...textures, ...scene.blobRefsJson.map(({ blobId }) => blobId)])]),
        ...externalBlobs,
      ])]
      if (blobIds.some(id => !textures.has(id))) throw new Error('Scene references an unavailable blob')
      return { entryIds, blobIds }
    },
  }
}
