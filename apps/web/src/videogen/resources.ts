/**
 * Client for the server's video subject/voice resource API
 * (`<baseUrl>/dramas/<dramaId>/video-gen/resources/...`).
 */

export type VideoResourceKind = 'subject' | 'voice'
export type VideoResourceStatus = 'queued' | 'processing' | 'succeeded' | 'failed'
export type VideoResourceOrigin = 'custom' | 'provider_preset'

export type VideoPresetVoiceDto = {
  id: string
  name: string
  previewUrl?: string
  ownedBy?: string
}

export type VideoResourceDto = {
  id: string
  dramaId: string
  provider: string
  kind: VideoResourceKind
  name: string
  description: string | null
  status: VideoResourceStatus
  externalId: string | null
  origin: VideoResourceOrigin
  sampleAssetId: string | null
  isDefault: boolean
  characterId: string | null
  lookId: string | null
  sourceRevision: string | null
  attemptCount: number
  nextAttemptAt: number | null
  sourceAssetIds: string[]
  error: { code: string; message: string } | null
  createdAt: number
  updatedAt: number
}

export type CharacterSubjectState = {
  state: 'not_registered' | 'ready' | 'stale' | 'registering' | 'failed'
  provider: string | null
  lookId: string | null
  sourceRevision: string | null
  resourceId: string | null
  externalId: string | null
  nextAttemptAt: number | null
  error: { code: string; message: string } | null
  reason?: string
}

export type CreateSubjectBody = {
  provider?: string
  name: string
  description: string
  characterId?: string
  imageAssetIds?: string[]
  videoAssetId?: string
  voiceId?: string
}

export type CreateVoiceBody = {
  provider?: string
  name: string
  description: string
  characterId?: string
  audioAssetId: string
}

export class VideoResourceApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message)
    this.name = 'VideoResourceApiError'
  }
}

async function request<T>(
  fetchFn: typeof fetch,
  method: string,
  url: string,
  body?: unknown,
): Promise<T> {
  const init: RequestInit = { method }
  if (body !== undefined) {
    init.headers = { 'content-type': 'application/json' }
    init.body = JSON.stringify(body)
  }
  const response = await fetchFn(url, init)
  const payload = (await response.json().catch(() => null)) as
    | ({ error?: { code?: string; message?: string } } & Record<string, unknown>)
    | null
  if (response.status < 200 || response.status >= 300) {
    const code = payload?.error?.code ?? 'HTTP_ERROR'
    const message = payload?.error?.message ?? `video resource request failed with status ${response.status}`
    throw new VideoResourceApiError(code, message, response.status)
  }
  return payload as T
}

function base(baseUrl: string, dramaId: string): string {
  const root = baseUrl.replace(/\/+$/, '')
  return `${root}/dramas/${encodeURIComponent(dramaId)}/video-gen/resources`
}

export async function listVideoResources(
  baseUrl: string,
  dramaId: string,
  filters: { kind?: VideoResourceKind; characterId?: string } = {},
  fetchFn: typeof fetch = fetch,
): Promise<VideoResourceDto[]> {
  const query = new URLSearchParams()
  if (filters.kind) query.set('kind', filters.kind)
  if (filters.characterId) query.set('characterId', filters.characterId)
  const qs = query.toString()
  const suffix = qs === '' ? '' : `?${qs}`
  const payload = await request<{ resources: VideoResourceDto[] }>(
    fetchFn,
    'GET',
    `${base(baseUrl, dramaId)}${suffix}`,
  )
  return payload.resources
}

export async function createVideoSubject(
  baseUrl: string,
  dramaId: string,
  body: CreateSubjectBody,
  fetchFn: typeof fetch = fetch,
): Promise<VideoResourceDto> {
  const payload = await request<{ resource: VideoResourceDto }>(
    fetchFn,
    'POST',
    `${base(baseUrl, dramaId)}/subjects`,
    body,
  )
  return payload.resource
}

export async function createVideoVoice(
  baseUrl: string,
  dramaId: string,
  body: CreateVoiceBody,
  fetchFn: typeof fetch = fetch,
): Promise<VideoResourceDto> {
  const payload = await request<{ resource: VideoResourceDto }>(
    fetchFn,
    'POST',
    `${base(baseUrl, dramaId)}/voices`,
    body,
  )
  return payload.resource
}

export async function listPresetVoices(
  baseUrl: string,
  dramaId: string,
  provider: string,
  pageNum = 1,
  pageSize = 20,
  fetchFn: typeof fetch = fetch,
): Promise<{ voices: VideoPresetVoiceDto[]; total?: number }> {
  const root = baseUrl.replace(/\/+$/, '')
  return request(
    fetchFn,
    'GET',
    `${root}/dramas/${encodeURIComponent(dramaId)}/video-gen/providers/${encodeURIComponent(provider)}/preset-voices?pageNum=${pageNum}&pageSize=${pageSize}`,
  )
}

export async function selectPresetVoice(
  baseUrl: string,
  dramaId: string,
  provider: string,
  body: { voiceId: string; name: string; previewUrl?: string; characterId: string },
  fetchFn: typeof fetch = fetch,
): Promise<VideoResourceDto> {
  const root = baseUrl.replace(/\/+$/, '')
  const payload = await request<{ resource: VideoResourceDto }>(
    fetchFn,
    'POST',
    `${root}/dramas/${encodeURIComponent(dramaId)}/video-gen/providers/${encodeURIComponent(provider)}/preset-voices/select`,
    body,
  )
  return payload.resource
}

export async function bindVideoVoice(
  baseUrl: string,
  dramaId: string,
  id: string,
  characterId: string,
  fetchFn: typeof fetch = fetch,
): Promise<VideoResourceDto> {
  const payload = await request<{ resource: VideoResourceDto }>(
    fetchFn,
    'POST',
    `${base(baseUrl, dramaId)}/${encodeURIComponent(id)}/bind`,
    { characterId },
  )
  return payload.resource
}

export async function unbindVideoVoice(
  baseUrl: string,
  dramaId: string,
  id: string,
  characterId: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  const query = new URLSearchParams({ characterId })
  await request(
    fetchFn,
    'DELETE',
    `${base(baseUrl, dramaId)}/${encodeURIComponent(id)}/bind?${query.toString()}`,
  )
}

export async function deleteVideoResource(
  baseUrl: string,
  dramaId: string,
  id: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await request(fetchFn, 'DELETE', `${base(baseUrl, dramaId)}/${encodeURIComponent(id)}`)
}

export async function getCharacterSubjectStatus(
  baseUrl: string,
  dramaId: string,
  characterId: string,
  provider?: string,
  fetchFn: typeof fetch = fetch,
): Promise<CharacterSubjectState> {
  const query = new URLSearchParams({ characterId })
  if (provider) query.set('provider', provider)
  const root = baseUrl.replace(/\/+$/, '')
  const payload = await request<{ status: CharacterSubjectState }>(
    fetchFn,
    'GET',
    `${root}/dramas/${encodeURIComponent(dramaId)}/video-gen/subjects/status?${query.toString()}`,
  )
  return payload.status
}

export async function retryVideoResource(
  baseUrl: string,
  dramaId: string,
  id: string,
  fetchFn: typeof fetch = fetch,
): Promise<VideoResourceDto> {
  const payload = await request<{ resource: VideoResourceDto }>(
    fetchFn,
    'POST',
    `${base(baseUrl, dramaId)}/${encodeURIComponent(id)}/retry`,
  )
  return payload.resource
}
