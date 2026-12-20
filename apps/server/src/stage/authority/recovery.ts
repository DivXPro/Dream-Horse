import type { SharedDomainContext, SharedRequest } from '@dreamerbird/workbench/collaboration'
import type { Db } from '../../db/index.js'
import { loadVersion, type SceneRow } from './store.js'

type Recovery = NonNullable<SharedDomainContext['assetRecovery']>
type Donor = {
  libraryAssets?: Array<{ entry?: { id?: string } }>
  assetFailures?: Record<string, unknown>
  sheetsById?: { Scene?: { staticOverrides?: { byObject?: Record<string, { list?: string; modelingDocument?: string }> } } }
}

// This only selects a bounded set of versions for the synchronous SDK lookup.
// The authority parses the operation and validates each recovered value.
export function recoveryVersions(request: SharedRequest, previous: number) {
  if ((request.kind !== 'preflight' && request.kind !== 'acquire') || request.intent.kind !== 'edit') return
  const versions = new Set<number>()
  for (const { uid, source } of request.intent.edits) {
    if (!uid.startsWith('asset:') || !source.includes('repair_asset')) continue
    const match = /^target\s*\|\s*repair_asset\s*\((.*)\)$/.exec(source.trim())
    if (!match) continue
    try {
      const { action, revision } = JSON.parse(JSON.parse(match[1]!))
      if (action === 'replace') continue
      const version = action === 'history' ? revision ?? previous : previous
      if (!Number.isSafeInteger(version) || version < 0) continue
      versions.add(version)
      if (versions.size > 4) return
    } catch {
      continue
    }
  }
  return versions.size ? { previous, versions } : undefined
}

function pick(state: unknown, id: string) {
  const donor = state as Donor | null
  if (!donor || Object.hasOwn(donor.assetFailures ?? {}, id)) return
  if (!id.startsWith('geometry-')) return donor.libraryAssets?.find(asset => asset?.entry?.id === id)
  const objects = donor.sheetsById?.Scene?.staticOverrides?.byObject
  const placements = JSON.parse(objects?.Placements?.list ?? '[]') as Array<{ uid?: string; procedural?: { uid: string }; key: string }>
  const target = placements.find(item => 'geometry-' + (item.procedural?.uid ?? item.uid) === id)
  return target && objects?.[target.key]?.modelingDocument
}

export async function recoveryLookup(
  db: Db, scene: SceneRow, cached: unknown, context: SharedDomainContext,
  plan: NonNullable<ReturnType<typeof recoveryVersions>>,
): Promise<Recovery> {
  const sources = new Map<number, unknown>()
  for (const revision of plan.versions) {
    const record = await loadVersion(db, scene, revision)
    if (record) sources.set(revision, record.state)
  }
  return (id, action, revision) => {
    if (id.startsWith('texture-') || id.startsWith('file-')) {
      const ids = id.startsWith('texture-') ? context.textures : context.files
      return ids?.has(id) ? id : undefined
    }
    if (action === 'retry') return pick(scene.stateJson, id)
    if (action === 'cache') return pick(cached, id)
    return pick(sources.get(revision ?? plan.previous), id)
  }
}
