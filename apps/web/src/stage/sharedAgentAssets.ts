import type { EditCommand } from '@dreamerbird/workbench/collaboration'
import { scanAssetHealth } from '@camera-sdk/collaboration/assetHealth.js'
import { projectId } from '@camera-sdk/collaboration/assetValidation.js'
import { assetSkeleton } from '@camera-sdk/collaboration/boneMapping.js'
import { projectAssets, type StoredAsset } from '@camera-sdk/collaboration/domainAssets.js'
import { readScene } from '@camera-sdk/collaboration/domainScene.js'
import { CameraAgentError, type AssetOperation } from '@dreamloom/script-core'

export function assetCommands(state: unknown, op: AssetOperation): EditCommand[] {
  switch (op.type) {
    case 'replaceModel':
    case 'retryModel': {
      const item = [...readScene(state).items.values()].find(item => 'model:' + item.key === op.objectId)
      if (!item) throw new CameraAgentError('STAGE_OBJECT_UNAVAILABLE')
      return op.type === 'replaceModel'
        ? [{ uid: item.uid, operation: 'replace_model', args: [op.assetId] }]
        : [{ uid: item.uid, operation: 'retry_model', args: [] }]
    }
    case 'repairAsset': {
      const { assetId, action, revision, replacementId } = op
      return [{ uid: 'asset:' + assetId, operation: 'repair_asset', args: [JSON.stringify({ action, revision, replacementId })] }]
    }
    case 'mapBones': {
      const { targetId, sourceId, overrides, version } = op
      return [{ uid: 'asset:' + targetId, operation: 'map_bones', args: [JSON.stringify({ sourceId, overrides, version })] }]
    }
    case 'removeBoneMapping': {
      const { targetId, sourceId, version } = op
      return [{ uid: 'asset:' + targetId, operation: 'map_bones', args: [JSON.stringify({ sourceId, version, remove: true })] }]
    }
  }
}

function resourceText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 255 && !/[\u0000-\u001f\u007f]/.test(value)
}

function skeletonFor(asset: StoredAsset) {
  if (asset.entry.kind === 'model' && asset.entry.boneCount === 0) return
  try {
    const { id, bones } = assetSkeleton({ libraryAssets: [asset] }, asset.entry.id)
    return { id, bones: bones.map(({ id, name, parent, required }) => ({ id, name, parent, required })) }
  } catch {
    return undefined
  }
}

export async function readAssetDirectory(
  sceneUrl: string, snapshot: { state: unknown; incarnation: string; revision: number }, signal: AbortSignal,
) {
  const response = await fetch(sceneUrl + '/assets/health', { signal })
  if (!response.ok) throw new CameraAgentError('EDITOR_UNAVAILABLE')
  const report = await response.json() as {
    incarnation: string; revision: number; authorityRevision: number; issues: ReturnType<typeof scanAssetHealth>
  }
  if (report.incarnation !== snapshot.incarnation || report.authorityRevision !== snapshot.revision) {
    throw new CameraAgentError('REVISION_CONFLICT')
  }
  return { storedRevision: report.revision, assets: assetResources(snapshot.state, report.issues) }
}

export function assetResources(state: unknown, health = scanAssetHealth(state)) {
  const issues = new Map(health.map(issue => [issue.id, issue]))
  const assets = new Map(projectAssets(state).map(asset => [asset.entry.id, asset]))
  const index = issues.size > 0 ? readScene(state) : undefined
  return [...new Set([...assets.keys(), ...issues.keys()])].filter(resourceText).map(id => {
    const asset = assets.get(id)
    const issue = issues.get(id)
    const entry = asset?.entry
    const skeleton = asset && !issue && skeletonFor(asset)
    const mappings = asset && 'boneMappings' in asset && Array.isArray(asset.boneMappings)
      ? asset.boneMappings.flatMap(mapping => mapping && typeof mapping.sourceId === 'string' &&
        projectId.test(mapping.sourceId) && Number.isSafeInteger(mapping.version) && mapping.version > 0
        ? [{ sourceId: mapping.sourceId, version: mapping.version }] : [])
      : []
    const objectIds = issue?.references.flatMap(uid => {
      const item = index?.items.get(uid)
      return item && item.key.length <= 248 && resourceText(item.key) ? ['model:' + item.key] : []
    })
    return {
      id, label: resourceText(entry?.name) ? entry.name : id,
      assetKind: entry?.kind ?? issue?.kind ?? 'unknown',
      ...(resourceText(entry?.rig) && { rig: entry.rig }),
      ...(skeleton && { skeleton }),
      ...(mappings.length > 0 && { mappings }),
      ...(issue && { health: { code: issue.code, actions: issue.actions, objectIds: objectIds ?? [] } }),
    }
  })
}
