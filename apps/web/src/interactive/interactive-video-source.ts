import type { AssetStore, InteractiveNode, ProductionRoll } from '@dreamloom/script-core'
import { resolveMediaAssetUrl, scopedMediaAssetRef } from '../media-library/api.js'

export function interactiveVideoAssetRef(
  media: InteractiveNode['media'],
  resolveSceneVideo?: () => string | undefined,
): string | undefined {
  if (!media) return undefined
  const { selectedVideo } = media
  if (!selectedVideo) return resolveSceneVideo?.() ?? media.assetId
  if (!selectedVideo.dramaId) return selectedVideo.assetId
  return scopedMediaAssetRef(selectedVideo.dramaId, selectedVideo.assetId)
}

export function interactiveVideoUrl(ref: string, assetStore: Pick<AssetStore, 'url'>): string {
  return resolveMediaAssetUrl(ref, (assetId) => assetStore.url(assetId))
}

/** The asset a production roll currently presents as its finished video. */
export function productionRollVideoAssetId(roll: ProductionRoll): string | undefined {
  if (roll.videoSelectedAssetId) return roll.videoSelectedAssetId
  return [...(roll.videoNodes ?? [])]
    .sort((left, right) => right.createdAt - left.createdAt || right.id.localeCompare(left.id))[0]
    ?.assetId
}

/**
 * A scene node consumes its production rolls in order. Until multi-roll
 * playback exists, only the first roll supplies the playable asset; a missing
 * first roll is not silently replaced by a later one.
 */
export function sceneVideoAssetId(rolls: readonly ProductionRoll[]): string | undefined {
  return rolls[0] ? productionRollVideoAssetId(rolls[0]) : undefined
}
