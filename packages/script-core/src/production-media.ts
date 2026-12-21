import { createId } from './schema.js'
import type { DramaSession } from './drama.js'
import type { ProductionImageNodeId, ProductionRoll } from './schema.js'

export function appendProductionMedia(
  session: DramaSession,
  roll: ProductionRoll,
  { kind, name, assetId, sourceStageId, position }: {
    kind: 'image' | 'video'
    name: string
    assetId: string
    sourceStageId?: string
    position?: { x: number; y: number }
  },
): string {
  const id = createId(kind === 'image' ? 'pimage' : 'pvideo')
  const nodeId = `${kind}:${id}`
  const createdAt = Date.now()
  const source = sourceStageId ? { sourceStageId } : {}
  const nodePositions = position ? { nodePositions: { ...roll.nodePositions, [nodeId]: position } } : {}
  const media = kind === 'image' ? {
    imageNodes: [...(roll.imageNodes ?? []), {
      id: id as ProductionImageNodeId, name, kind: 'upload' as const, prompt: '', imageAssetId: assetId,
      imageVersionAssetIds: [assetId], createdAt, updatedAt: createdAt, ...source,
    }],
  } : {
    videoNodes: [...(roll.videoNodes ?? []), { id, name, assetId, createdAt, ...source }],
  }
  session.upsertProductionRoll({ ...roll, ...nodePositions, ...media })
  return nodeId
}
