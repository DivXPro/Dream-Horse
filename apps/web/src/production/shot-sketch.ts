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
  const node = shotSketchNode(shot, nodes)
  const inheritedAssetId = !source && shot.sourceShotId ? session.getShot(shot.sourceShotId)?.assetId : undefined
  const assetId = source?.kind === 'empty' ? undefined : node?.imageAssetId ?? shot.imageAssetId ?? inheritedAssetId
  const kind = !assetId
    ? 'empty'
    : source?.kind === 'canvas'
      ? 'production'
      : source?.kind ?? (assetId === inheritedAssetId ? 'storyboard' : 'resource')
  return { assetId, kind, node }
}
