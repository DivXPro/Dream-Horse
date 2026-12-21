import { appConfig } from '../config.js'
import { UiError } from '../i18n/ui-error.js'
import type { DramaMedium, DramaPrimaryLanguage, InteractiveAspectRatio } from '@dreamloom/script-core'
import { DramaNotFoundError } from '@dreamloom/script-core'

export type DramaSummary = {
  id: string
  name: string
  medium?: DramaMedium
  primaryLanguage?: DramaPrimaryLanguage | null
  artStyle?: string
  artStyleName?: string
  createdAt: number
}

export type WritingEntry = 'script' | 'outline' | 'blueprint'

const WRITING_ENTRY_KEY = 'writing:entry'

function apiUrl(path: string): string {
  const root = appConfig.apiBase.replace(/\/$/, '')
  return `${root}${path}`
}

export async function listDramas(fetchFn: typeof fetch = fetch): Promise<DramaSummary[]> {
  const response = await fetchFn(apiUrl('/dramas'))
  if (!response.ok) throw new UiError('shell.dramas.listLoadFailed')
  const body = (await response.json()) as { dramas?: DramaSummary[] }
  return body.dramas ?? []
}

export async function getDrama(
  id: string,
  fetchFn: typeof fetch = fetch,
): Promise<DramaSummary> {
  const response = await fetchFn(apiUrl(`/dramas/${encodeURIComponent(id)}`))
  if (response.status === 404) throw new DramaNotFoundError()
  if (!response.ok) throw new UiError('shell.dramas.listLoadFailed')
  return (await response.json()) as DramaSummary
}

export async function createDrama(
  name: string,
  medium: DramaMedium,
  primaryLanguage: DramaPrimaryLanguage,
  options?: { artStyle?: string; initialEpisodeTitle?: string; aspectRatio?: InteractiveAspectRatio },
  fetchFn: typeof fetch = fetch,
): Promise<DramaSummary> {
  const response = await fetchFn(apiUrl('/dramas'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, medium, primaryLanguage, ...options }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { error?: { message?: string } }
      | null
    throw body?.error?.message ?? new UiError('shell.dramas.createFailed')
  }
  return (await response.json()) as DramaSummary
}

export function renameDrama(
  id: string,
  name: string,
  fetchFn: typeof fetch = fetch,
): Promise<DramaSummary> {
  return patchDrama(id, { name }, 'shell.dramas.renameFailed', fetchFn)
}

export function updateDramaPrimaryLanguage(
  id: string,
  primaryLanguage: DramaPrimaryLanguage,
  fetchFn: typeof fetch = fetch,
): Promise<DramaSummary> {
  return patchDrama(id, { primaryLanguage }, 'dialogs.dramaLanguage.saveFailed', fetchFn)
}

export function updateDramaArtStyle(
  id: string,
  artStyle: string,
  initialEpisodeTitle: string,
  fetchFn: typeof fetch = fetch,
): Promise<DramaSummary> {
  return patchDrama(id, { artStyle, initialEpisodeTitle }, 'dialogs.dramaArtStyle.saveFailed', fetchFn)
}

async function patchDrama(
  id: string,
  updates: { name: string } | { primaryLanguage: DramaPrimaryLanguage } | { artStyle: string; initialEpisodeTitle: string },
  errorKey: string,
  fetchFn: typeof fetch,
): Promise<DramaSummary> {
  const response = await fetchFn(apiUrl(`/dramas/${encodeURIComponent(id)}`), {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(updates),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw body?.error?.message ?? new UiError(errorKey)
  }
  return (await response.json()) as DramaSummary
}

export async function deleteDrama(
  id: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  const response = await fetchFn(apiUrl(`/dramas/${encodeURIComponent(id)}`), {
    method: 'DELETE',
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw body?.error?.message ?? new UiError('shell.dramas.deleteFailed')
  }
}

export async function getWritingEntry(
  dramaId: string,
  fetchFn: typeof fetch = fetch,
): Promise<WritingEntry | null> {
  const response = await fetchFn(
    apiUrl(`/dramas/${encodeURIComponent(dramaId)}/preferences/${encodeURIComponent(WRITING_ENTRY_KEY)}`),
  )
  if (response.status === 404) return null
  if (!response.ok) return null
  const body = (await response.json()) as { value?: unknown }
  return body.value === 'script' || body.value === 'outline' || body.value === 'blueprint'
    ? body.value
    : null
}

export async function setWritingEntry(
  dramaId: string,
  entry: WritingEntry,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  const response = await fetchFn(
    apiUrl(`/dramas/${encodeURIComponent(dramaId)}/preferences/${encodeURIComponent(WRITING_ENTRY_KEY)}`),
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ value: entry }),
    },
  )
  if (!response.ok) throw new UiError('shell.dramas.prefSaveFailed')
}
