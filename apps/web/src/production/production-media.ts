import { appendProductionMedia } from '@dreamloom/script-core'
import type { AssetStore, DramaSession, ProductionRoll, ProductionRollId } from '@dreamloom/script-core'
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
    uploadAsset?: () => Promise<string>
  } = {},
): Promise<string> {
  const requireRoll = () => {
    const roll = session.getProductionRoll(rollId)
    if (!roll || options.acceptsRoll?.(roll) === false) throw new UiError('production.media.destinationUnavailable')
    return roll
  }

  requireRoll()
  const assetId = options.uploadAsset
    ? await options.uploadAsset()
    : (await assetStore.upload(blob, kind === 'image' ? 'production_image' : 'production_video')).assetId
  const roll = requireRoll()
  const name = options.nameForRoll?.(roll) ?? fileName
  const createdAt = Date.now()
  const position = options.positionForRoll?.(roll)
  return appendProductionMedia(session, roll, {
    kind, name, assetId,
    ...(position ? { position } : {}),
    ...(options.sourceStageId ? { sourceStageId: options.sourceStageId } : {}),
  })
}
