import type { LibraryEntry, PoseEntry } from '@dreamerbird/camera-studio'
import type { StageApiOptions } from './api.js'
import { createHttpLibrarySource } from './httpLibrarySource.js'

export type AssetKind = LibraryEntry['kind']
export type StudioAsset = LibraryEntry & {
  pack?: PoseEntry['pack']
  thumbnailId?: string
  studioOrigin?: 'file' | 'editor'
}

export const formats = {
  model: '.glb,.gltf,.fbx,.bin,image/*',
  pose: '.pose.json,.glb',
  animation: '.glb,.gltf,.fbx,.bin,image/*',
}

export function assetSource(options: StageApiOptions, projectOnly = false) {
  return createHttpLibrarySource({ ...options, projectOnly, includeBuiltinMannequins: false })
}

export function blobUrl({ baseUrl, dramaId }: StageApiOptions, id: string) {
  return `${baseUrl}/api/dramas/${encodeURIComponent(dramaId)}/stage-library/blobs/${encodeURIComponent(id)}`
}
