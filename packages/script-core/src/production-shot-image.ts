import type { DramaSession } from './drama.js'
import { createId, type ProductionImageNode, type ProductionShot } from './schema.js'

export type ProductionShotReferenceFrame = {
  /** 稳定的轮播/排序键:外部节点用节点 id,旧静态帧用素材 id。 */
  id: string
  assetId: string
}

/** 新制有序外部连线优先;缺省时兼容旧的单节点草图。 */
export function productionShotReferenceNodeIds(shot: ProductionShot): ProductionImageNode['id'][] {
  if (shot.referenceFrameNodeIds !== undefined) return [...new Set(shot.referenceFrameNodeIds)]
  return shot.sketchSource?.kind === 'canvas' ? [shot.sketchSource.nodeId] : []
}

export function productionShotReferenceFrames(
  shot: ProductionShot,
  nodes: readonly ProductionImageNode[],
  session: Pick<DramaSession, 'getShot'>,
): ProductionShotReferenceFrame[] {
  const stage = productionShotStageOpening(shot)
  const first = stage ? [{ id: `stage:${shot.id}`, assetId: stage }] : []
  if (shot.referenceFrameNodeIds !== undefined) {
    const remaining = productionShotReferenceNodeIds(shot).slice(first.length)
    return first.concat(remaining.flatMap((nodeId) => {
      const node = nodes.find(({ id }) => id === nodeId)
      return node?.imageAssetId ? [{ id: nodeId, assetId: node.imageAssetId }] : []
    }))
  }
  if (stage) return first.concat((shot.referenceFrameAssetIds ?? []).map((assetId) => ({ id: assetId, assetId })))
  const { assetId: opening } = resolveProductionShotImage(shot, nodes, session)
  if (!opening) return []
  return [...new Set([opening, ...(shot.referenceFrameAssetIds ?? [])])].map((assetId) => ({ id: assetId, assetId }))
}

export function createProductionShotOpeningImage(
  shot: ProductionShot,
  assetId: string,
  image?: Pick<ProductionImageNode, 'id' | 'kind' | 'prompt' | 'createdAt'>,
): { shot: ProductionShot; nodes: [ProductionImageNode, ...ProductionImageNode[]] } {
  const source = image ?? { id: createId('pimage'), kind: 'upload' as const, prompt: '', createdAt: Date.now() }
  const node: ProductionImageNode = {
    ...source,
    imageAssetId: assetId,
    imageVersionAssetIds: [assetId],
    updatedAt: source.createdAt,
  }
  const { imageAssetId: _imageAssetId, sketchSource: _sketchSource, referenceFrameAssetIds, ...rest } = shot
  const legacyFrames = shot.referenceFrameNodeIds === undefined ? referenceFrameAssetIds ?? [] : []
  const extraNodes = legacyFrames.map((assetId, index): ProductionImageNode => ({
    id: `${node.id}_frame_${index}`, kind: 'upload', prompt: '', imageAssetId: assetId,
    imageVersionAssetIds: [assetId], createdAt: source.createdAt, updatedAt: source.createdAt,
  }))
  return {
    nodes: [node, ...extraNodes],
    shot: { ...rest, referenceFrameNodeIds: [node.id, ...productionShotReferenceNodeIds(shot).slice(1), ...extraNodes.map(({ id }) => id)] },
  }
}

export function productionShotStageOpening(shot: ProductionShot): string | undefined {
  return shot.openingImageSource === 'stage' ? shot.stageReferenceAssetId : undefined
}

export function resolveProductionShotImage(
  shot: ProductionShot,
  nodes: readonly ProductionImageNode[],
  session: Pick<DramaSession, 'getShot'>,
): { assetId: string | undefined; inheritedAssetId: string | undefined; node: ProductionImageNode | undefined } {
  const source = shot.sketchSource
  if (shot.referenceFrameNodeIds !== undefined) {
    const openingId = shot.referenceFrameNodeIds[0]
    const node = openingId === undefined ? undefined : nodes.find(({ id }) => id === openingId)
    return { assetId: node?.imageAssetId, inheritedAssetId: undefined, node }
  }
  const node = source?.kind === 'canvas' ? nodes.find(({ id }) => id === source.nodeId) : undefined
  const inheritedAssetId = !source && shot.sourceShotId ? session.getShot(shot.sourceShotId)?.assetId : undefined
  const assetId = source?.kind === 'empty' ? undefined : node?.imageAssetId ?? shot.imageAssetId ?? inheritedAssetId
  return { assetId, inheritedAssetId, node }
}

export function productionShotImageState(session: DramaSession, shot: ProductionShot) {
  const nodes = shot.rollId ? session.getProductionRoll(shot.rollId)?.imageNodes : undefined
  const { assetId } = resolveProductionShotImage(shot, nodes ?? [], session)
  const nodeIds = productionShotReferenceNodeIds(shot)
  return {
    assetId,
    configured: shot.referenceFrameNodeIds !== undefined
      ? nodeIds.length > 0
      : !!assetId || shot.sketchSource?.kind === 'canvas',
    revision: JSON.stringify([
      shot.rollId, shot.sourceShotId, shot.imageAssetId, shot.sketchSource?.kind,
      shot.sketchSource?.kind === 'canvas' ? shot.sketchSource.nodeId : null, assetId,
      ...(shot.referenceFrameNodeIds !== undefined ? [shot.referenceFrameNodeIds] : []),
      ...(shot.stageReferenceAssetId ? [shot.stageReferenceAssetId] : []),
    ]),
  }
}
