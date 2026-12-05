import { resolveProductionShotImage } from '@dreamloom/script-core'
import type { DramaSession, ProductionImageNode, ProductionShot } from '@dreamloom/script-core'

export function shotSketchNode(shot: ProductionShot, nodes: readonly ProductionImageNode[]): ProductionImageNode | undefined {
  const source = shot.sketchSource
  return source?.kind === 'canvas' ? nodes.find((node) => node.id === source.nodeId) : undefined
}

type ResolvedShotSketch = {
  assetId: string | undefined
  kind: 'empty' | 'storyboard' | 'production' | 'resource'
  node: ProductionImageNode | undefined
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
  return { assetId, kind, node }
}
