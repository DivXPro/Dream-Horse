import { createId } from '@dreamloom/script-core'
import type { AssetStore, DramaSession, ProductionImageNodeId, ProductionRoll, ProductionRollId } from '@dreamloom/script-core'
import { UiError } from '../i18n/ui-error.js'
import type { CanvasPoint } from './card-placement.js'

export type ProductionMediaInput = { kind: 'image' | 'video'; fileName: string; blob: Blob }

/** Re-read the roll after upload so overlapping uploads and document edits are preserved. */
export async function addProductionMedia(
  { session, assetStore }: { session: DramaSession; assetStore: AssetStore },
  rollId: ProductionRollId,
  { kind, fileName, blob }: ProductionMediaInput,
  options: {
    acceptsRoll?: (roll: ProductionRoll) => boolean
    nameForRoll?: (roll: ProductionRoll) => string
    positionForRoll?: (roll: ProductionRoll) => CanvasPoint | undefined
    sourceStageId?: string
  } = {},
): Promise<string> {
  const requireRoll = () => {
    const roll = session.getProductionRoll(rollId)
    if (!roll || options.acceptsRoll?.(roll) === false) throw new UiError('production.media.destinationUnavailable')
    return roll
  }

  requireRoll()
  const { assetId } = await assetStore.upload(blob, kind === 'image' ? 'production_image' : 'production_video')
  const roll = requireRoll()
  const name = options.nameForRoll?.(roll) ?? fileName
  const createdAt = Date.now()
  const id = createId(kind === 'image' ? 'pimage' : 'pvideo')
  const nodeId = `${kind}:${id}`
  const position = options.positionForRoll?.(roll)
  const positionedRoll = position ? {
    ...roll,
    nodePositions: { ...roll.nodePositions, [nodeId]: position },
  } : roll
  const source = options.sourceStageId ? { sourceStageId: options.sourceStageId } : {}
  if (kind === 'image') {
    session.upsertProductionRoll({
      ...positionedRoll,
      imageNodes: [...(roll.imageNodes ?? []), {
        id: id as ProductionImageNodeId,
        name,
        kind: 'upload',
        prompt: '',
        imageAssetId: assetId,
        imageVersionAssetIds: [assetId],
        ...source,
        createdAt,
        updatedAt: createdAt,
      }],
    })
  } else {
    session.upsertProductionRoll({
      ...positionedRoll,
      videoNodes: [...(roll.videoNodes ?? []), {
        id,
        name,
        assetId,
        ...source,
        createdAt,
      }],
    })
  }
  return nodeId
}
