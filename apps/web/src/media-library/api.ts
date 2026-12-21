import type { TFunction } from 'i18next'
import { appConfig } from '../config.js'
import { UiError } from '../i18n/ui-error.js'

export type MediaRole = 'frontal' | 'reference' | 'three_view' | 'main' | 'top_view' | 'multi_view'
export type MediaMember = { assetId: string; role?: MediaRole | null }
export type MediaDirectory = { id: string; name: string | null; cover?: { dramaId: string; assetId: string } }
export type MediaEntry = {
  id: string
  dramaId: string
  dramaName: string
  title: string
  kind?: 'image' | 'video'
  directoryIds: string[]
  members: MediaMember[]
}

export type MediaDeletionResult = {
  removed: number
  deleted: number
  retained: number
  failed: number
}

const apiRoot = appConfig.apiBase.replace(/\/+$/, '')
const libraryPath = '/media-library'
const dramaAssetPrefix = 'drama-asset:'

export function directoryName(directory: MediaDirectory, t: TFunction): string {
  return directory.name ?? t('media.library.recommended.' + directory.id)
}

export function mediaImageUrl(dramaId: string, assetId: string): string {
  return `${apiRoot}/dramas/${encodeURIComponent(dramaId)}/assets/${encodeURIComponent(assetId)}`
}

export function scopedMediaAssetRef(dramaId: string, assetId: string): string {
  return `${dramaAssetPrefix}${encodeURIComponent(dramaId)}/${encodeURIComponent(assetId)}`
}

export function resolveMediaAssetUrl(ref: string, localUrl: (id: string) => string): string {
  const match = ref.startsWith(dramaAssetPrefix) && /^([^/]+)\/([^/]+)$/.exec(ref.slice(dramaAssetPrefix.length))
  if (match) {
    try {
      return mediaImageUrl(decodeURIComponent(match[1]!), decodeURIComponent(match[2]!))
    } catch {
      return localUrl(ref)
    }
  }
  return localUrl(ref)
}

/** The HTTP AssetStore's URL carries the original asset before any object-storage redirect. */
export function dramaImageSource(url: string): { dramaId: string; assetId: string } | null {
  if (!url) return null
  try {
    const root = new URL(apiRoot + '/', document.baseURI)
    const source = new URL(url, document.baseURI)
    if (source.origin !== root.origin || !source.pathname.startsWith(root.pathname)) return null
    const match = /^dramas\/([^/]+)\/assets\/([^/]+)$/.exec(source.pathname.slice(root.pathname.length))
    if (match) return { dramaId: decodeURIComponent(match[1]!), assetId: decodeURIComponent(match[2]!) }
  } catch {
    // A malformed or non-HTTP image is still previewable.
  }
  return null
}

async function request(path: string, failure: string, options?: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await fetch(apiRoot + path, options)
  } catch {
    throw new UiError('media.library.' + failure)
  }
  if (!response.ok) {
    const useCollectionError = response.status === 403 && failure !== 'importFailed' && failure !== 'deleteEntriesFailed'
    const reason = useCollectionError ? 'forbidden' : failure
    throw new UiError('media.library.' + reason)
  }
  return response
}

function json(method: string, payload: unknown): RequestInit {
  return { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }
}

export async function loadMediaLibrary(signal: AbortSignal, kind: 'image' | 'video' | 'all' = 'image'): Promise<{
  directories: MediaDirectory[]; entries: MediaEntry[]
}> {
  const path = kind === 'image' ? libraryPath : libraryPath + '?kind=' + kind
  return (await request(path, 'loadFailed', { signal })).json()
}

export async function loadMediaDirectories(signal: AbortSignal): Promise<{ directories: MediaDirectory[] }> {
  return (await request(libraryPath + '/directories', 'loadFailed', { signal })).json()
}

export async function deleteMediaEntries(entryIds: readonly string[]): Promise<MediaDeletionResult> {
  return (await request(libraryPath + '/entries', 'deleteEntriesFailed', json('DELETE', { entryIds }))).json()
}

export async function importMediaMember(dramaId: string, entryId: string, assetId: string): Promise<{
  assetId: string
  kind: 'image' | 'video'
}> {
  return (await request(`/dramas/${encodeURIComponent(dramaId)}${libraryPath}/import`, 'importFailed',
    json('POST', { entryId, assetId }))).json()
}

export async function collectMedia(dramaId: string, entry: { title: string; members: MediaMember[]; directoryIds?: string[] }) {
  await request(`/dramas/${encodeURIComponent(dramaId)}${libraryPath}`, 'collectFailed', json('POST', entry))
}

export async function saveMediaDirectory(name: string, id?: string): Promise<MediaDirectory> {
  const path = libraryPath + '/directories' + (id ? '/' + encodeURIComponent(id) : '')
  return (await request(path, 'saveFailed', json(id ? 'PATCH' : 'POST', { name }))).json()
}

export async function deleteMediaDirectory(id: string) {
  await request(libraryPath + '/directories/' + encodeURIComponent(id), 'saveFailed', { method: 'DELETE' })
}

export async function removeMediaFromDirectory(directoryId: string, entryId: string) {
  await request(
    libraryPath + '/directories/' + encodeURIComponent(directoryId) + '/entries/' + encodeURIComponent(entryId),
    'saveFailed',
    { method: 'DELETE' },
  )
}
