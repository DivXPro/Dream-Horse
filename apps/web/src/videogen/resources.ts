/**
 * Client for the server's video subject/voice resource API
 * (`<baseUrl>/workspaces/<workspaceId>/video-gen/resources/...`).
 */

export type VideoResourceKind = 'subject' | 'voice'
export type VideoResourceStatus = 'processing' | 'succeeded' | 'failed'

export type VideoResourceDto = {
  id: string
  workspaceId: string
  provider: string
  kind: VideoResourceKind
  name: string
  description: string | null
  status: VideoResourceStatus
  externalId: string | null
  characterId: string | null
  sourceAssetIds: string[]
  error: { code: string; message: string } | null
  createdAt: number
  updatedAt: number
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

function base(baseUrl: string, workspaceId: string): string {
  const root = baseUrl.replace(/\/+$/, '')
  return `${root}/workspaces/${encodeURIComponent(workspaceId)}/video-gen/resources`
}

export async function listVideoResources(
  baseUrl: string,
  workspaceId: string,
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
    `${base(baseUrl, workspaceId)}${suffix}`,
  )
  return payload.resources
}

export async function createVideoSubject(
  baseUrl: string,
  workspaceId: string,
  body: CreateSubjectBody,
  fetchFn: typeof fetch = fetch,
): Promise<VideoResourceDto> {
  const payload = await request<{ resource: VideoResourceDto }>(
    fetchFn,
    'POST',
    `${base(baseUrl, workspaceId)}/subjects`,
    body,
  )
  return payload.resource
}

export async function createVideoVoice(
  baseUrl: string,
  workspaceId: string,
  body: CreateVoiceBody,
  fetchFn: typeof fetch = fetch,
): Promise<VideoResourceDto> {
  const payload = await request<{ resource: VideoResourceDto }>(
    fetchFn,
    'POST',
    `${base(baseUrl, workspaceId)}/voices`,
    body,
  )
  return payload.resource
}

export async function deleteVideoResource(
  baseUrl: string,
  workspaceId: string,
  id: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await request(fetchFn, 'DELETE', `${base(baseUrl, workspaceId)}/${encodeURIComponent(id)}`)
}
