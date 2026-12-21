import {
  productionShotReferenceFrames,
  productionShotReferenceNodeIds,
  resolveProductionShotImage,
  type ProductionShotReferenceFrame,
} from '@dreamloom/script-core'
import type { DramaSession, ProductionImageNode, ProductionShot } from '@dreamloom/script-core'

type ResolvedShotSketch = {
  assetId: string | undefined
  kind: 'empty' | 'storyboard' | 'production' | 'resource'
  node: ProductionImageNode | undefined
  nodeIds: ProductionImageNode['id'][]
  frames: ProductionShotReferenceFrame[]
}

export function resolveShotSketch(
  shot: ProductionShot,
  nodes: readonly ProductionImageNode[],
  session: Pick<DramaSession, 'getShot'>,
): ResolvedShotSketch {
  const source = shot.sketchSource
  const { assetId, inheritedAssetId, node } = resolveProductionShotImage(shot, nodes, session)
  const kind = !assetId
    ? 'empty'
    : source?.kind === 'canvas'
      ? 'production'
      : source?.kind ?? (assetId === inheritedAssetId ? 'storyboard' : 'resource')
  const nodeIds = productionShotReferenceNodeIds(shot).filter((id) => nodes.some((item) => item.id === id))
  return {
    assetId, kind: nodeIds.length > 0 ? 'production' : kind,
    node, nodeIds, frames: productionShotReferenceFrames(shot, nodes, session),
  }
}
