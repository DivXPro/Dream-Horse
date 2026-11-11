import { appConfig } from '../config.js'
import { UiError } from '../i18n/ui-error.js'

export type DramaSummary = {
  id: string
  name: string
  createdAt: number
}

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

export async function createDrama(
  name: string,
  fetchFn: typeof fetch = fetch,
): Promise<DramaSummary> {
  const response = await fetchFn(apiUrl('/dramas'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { error?: { message?: string } }
      | null
    throw body?.error?.message ?? new UiError('shell.dramas.createFailed')
  }
  return (await response.json()) as DramaSummary
}

export async function renameDrama(
  id: string,
  name: string,
  fetchFn: typeof fetch = fetch,
): Promise<DramaSummary> {
  const response = await fetchFn(apiUrl(`/dramas/${encodeURIComponent(id)}`), {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw body?.error?.message ?? new UiError('shell.dramas.renameFailed')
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
