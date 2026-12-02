import type { DramaMedium } from '@dreamloom/script-core'
import { appConfig } from '../config.js'
import { UiError } from '../i18n/ui-error.js'

export type EpisodeOutline = {
  episodeId: string
  synopsis: string
  durationMinutes: number | null
  createdAt: number
  updatedAt: number
}

export type FilmBeat = {
  id: string
  actLabel: string
  sortOrder: number
  title: string
  summary: string
  beatType: string | null
  approxMinute: number | null
  createdAt: number
  updatedAt: number
}

export type FilmBlueprint = {
  logline: string
  synopsis: string
  runtimeMinutes: number | null
  createdAt: number
  updatedAt: number
}

export type FilmBlueprintPayload = {
  blueprint: FilmBlueprint | null
  beats: FilmBeat[]
}

function apiUrl(path: string): string {
  const root = appConfig.apiBase.replace(/\/$/, '')
  return `${root}${path}`
}

function dramaUrl(dramaId: string, path: string): string {
  return apiUrl(`/dramas/${encodeURIComponent(dramaId)}${path}`)
}

async function request<T>(
  url: string,
  init: RequestInit | undefined,
  fetchFn: typeof fetch,
  errorKey: string,
): Promise<T> {
  const response = await fetchFn(url, init)
  if (!response.ok) throw new UiError(errorKey)
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export async function listEpisodeOutlines(
  dramaId: string,
  fetchFn: typeof fetch = fetch,
): Promise<EpisodeOutline[]> {
  const body = await request<{ outlines?: EpisodeOutline[] }>(
    dramaUrl(dramaId, '/episode-outlines'),
    undefined,
    fetchFn,
    'outline.loadFailed',
  )
  return body.outlines ?? []
}

export async function saveEpisodeOutline(
  dramaId: string,
  episodeId: string,
  input: { synopsis: string; durationMinutes: number | null },
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await request(
    dramaUrl(dramaId, `/episode-outlines/${encodeURIComponent(episodeId)}`),
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    },
    fetchFn,
    'outline.saveFailed',
  )
}

export async function deleteEpisodeOutline(
  dramaId: string,
  episodeId: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await request(
    dramaUrl(dramaId, `/episode-outlines/${encodeURIComponent(episodeId)}`),
    { method: 'DELETE' },
    fetchFn,
    'outline.saveFailed',
  )
}

export async function getFilmBlueprint(
  dramaId: string,
  fetchFn: typeof fetch = fetch,
): Promise<FilmBlueprintPayload> {
  return request<FilmBlueprintPayload>(
    dramaUrl(dramaId, '/film-blueprint'),
    undefined,
    fetchFn,
    'outline.loadFailed',
  )
}

export async function saveFilmBlueprint(
  dramaId: string,
  input: { logline: string; synopsis: string; runtimeMinutes: number | null },
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await request(
    dramaUrl(dramaId, '/film-blueprint'),
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    },
    fetchFn,
    'outline.saveFailed',
  )
}

export async function createFilmBeat(
  dramaId: string,
  input: {
    actLabel: string
    title: string
    summary?: string
    beatType?: string | null
    approxMinute?: number | null
  },
  fetchFn: typeof fetch = fetch,
): Promise<FilmBeat> {
  return request<FilmBeat>(
    dramaUrl(dramaId, '/film-blueprint/beats'),
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    },
    fetchFn,
    'outline.saveFailed',
  )
}

export async function updateFilmBeat(
  dramaId: string,
  beatId: string,
  patch: Partial<Pick<FilmBeat, 'actLabel' | 'title' | 'summary' | 'beatType' | 'approxMinute'>>,
  fetchFn: typeof fetch = fetch,
): Promise<FilmBeat> {
  return request<FilmBeat>(
    dramaUrl(dramaId, `/film-blueprint/beats/${encodeURIComponent(beatId)}`),
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    },
    fetchFn,
    'outline.saveFailed',
  )
}

export async function deleteFilmBeat(
  dramaId: string,
  beatId: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await request(
    dramaUrl(dramaId, `/film-blueprint/beats/${encodeURIComponent(beatId)}`),
    { method: 'DELETE' },
    fetchFn,
    'outline.saveFailed',
  )
}

export async function reorderFilmBeats(
  dramaId: string,
  beatIds: string[],
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await request(
    dramaUrl(dramaId, '/film-blueprint/beats/order'),
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ beatIds }),
    },
    fetchFn,
    'outline.saveFailed',
  )
}

export function expectedEntryForMedium(medium: DramaMedium): 'script' | 'outline' | 'blueprint' {
  if (medium === 'interactive') return 'script'
  return medium === 'film' ? 'blueprint' : 'outline'
}
