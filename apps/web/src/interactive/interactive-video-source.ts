import type { AssetStore, InteractiveNode, ProductionRoll } from '@dreamloom/script-core'
import { mediaImageUrl } from '../media-library/api.js'

const dramaAssetPrefix = 'drama-asset:'

export function interactiveVideoAssetRef(
  media: InteractiveNode['media'],
  resolveSceneVideo?: () => string | undefined,
): string | undefined {
  if (!media) return undefined
  const { selectedVideo } = media
  if (!selectedVideo) return resolveSceneVideo?.() ?? media.assetId
  if (!selectedVideo.dramaId) return selectedVideo.assetId
  return `${dramaAssetPrefix}${encodeURIComponent(selectedVideo.dramaId)}/${encodeURIComponent(selectedVideo.assetId)}`
}

export function interactiveVideoUrl(ref: string, assetStore: Pick<AssetStore, 'url'>): string {
  const match = ref.startsWith(dramaAssetPrefix) && /^([^/]+)\/([^/]+)$/.exec(ref.slice(dramaAssetPrefix.length))
  if (match) {
    try {
      return mediaImageUrl(decodeURIComponent(match[1]!), decodeURIComponent(match[2]!))
    } catch {
      // An older project may use this prefix as part of a local asset ID.
    }
  }
  return assetStore.url(ref)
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
