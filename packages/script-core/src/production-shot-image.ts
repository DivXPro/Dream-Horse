import type { DramaSession } from './drama.js'
import type { ProductionImageNode, ProductionShot } from './schema.js'

export function resolveProductionShotImage(
  shot: ProductionShot,
  nodes: readonly ProductionImageNode[],
  session: Pick<DramaSession, 'getShot'>,
): { assetId: string | undefined; inheritedAssetId: string | undefined; node: ProductionImageNode | undefined } {
  const source = shot.sketchSource
  const node = source?.kind === 'canvas' ? nodes.find(({ id }) => id === source.nodeId) : undefined
  const inheritedAssetId = !source && shot.sourceShotId ? session.getShot(shot.sourceShotId)?.assetId : undefined
  const assetId = source?.kind === 'empty' ? undefined : node?.imageAssetId ?? shot.imageAssetId ?? inheritedAssetId
  return { assetId, inheritedAssetId, node }
}

export function productionShotImageState(session: DramaSession, shot: ProductionShot) {
  const nodes = shot.rollId ? session.getProductionRoll(shot.rollId)?.imageNodes : undefined
  const { assetId } = resolveProductionShotImage(shot, nodes ?? [], session)
  return {
    assetId,
    configured: !!assetId || shot.sketchSource?.kind === 'canvas',
    revision: JSON.stringify([
      shot.rollId, shot.sourceShotId, shot.imageAssetId, shot.sketchSource?.kind,
      shot.sketchSource?.kind === 'canvas' ? shot.sketchSource.nodeId : null, assetId,
    ]),
  }
}
