import { VideoGenError } from '../errors.js'
import type {
  VideoGenPresetVoicePage,
  VideoGenResourceCheck,
  VideoGenResourceKind,
  VideoGenResourceProvider,
  VideoGenSubjectInput,
  VideoGenVoiceInput,
} from '../types.js'

type KlingResourcesConfig = {
  apiKey: string
  baseUrl?: string
  /**
   * Extra hosts allowed to serve `trial_url` previews, for relay/CDN setups.
   * Public HTTPS hosts are allowed by default; private/loopback targets are
   * always rejected to avoid SSRF.
   */
  voicePreviewHosts?: string[]
  fetchFn?: typeof fetch
}

type TaskEnvelope = {
  code?: number
  message?: string
  request_id?: string
  data?: {
    task_id?: string
    task_status?: string
    task_status_msg?: string
    task_result?: {
      elements?: { element_id?: string | number; element_name?: string }[]
      voices?: { voice_id?: string; voice_name?: string }[]
    }
  }
}

const DEFAULT_BASE = 'https://api-beijing.klingai.com'
const PREVIEW_DOWNLOAD_MAX_BYTES = 3 * 1024 * 1024
const PREVIEW_DOWNLOAD_TIMEOUT_MS = 20_000

type PresetVoiceEnvelope = {
  code?: number
  message?: string
  request_id?: string
  data?:
    | {
        voices?: PresetVoice[]
        total?: number
        total_count?: number
      }
    | {
        task_result?: { voices?: PresetVoice[] }
      }[]
}

type PresetVoice = {
  voice_id?: string | number
  voice_name?: string
  trial_url?: string
  owned_by?: string
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true
  }
  if (host.includes(':')) {
    // IPv6 loopback, link-local and unique-local ranges.
    return host === '::1' || host === '::' || /^f[cd][0-9a-f]{2}:/i.test(host) || /^fe[89ab][0-9a-f]:/i.test(host)
  }
  const parts = host.split('.')
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return false
  const a = Number(parts[0])
  const b = Number(parts[1])
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  )
}

export function validateKlingVoicePreviewUrl(
  value: string,
  baseUrl: string,
  allowedHosts: string[] = [],
): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new VideoGenError('INVALID_REQUEST', 'voice preview URL must be an absolute HTTP(S) URL')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new VideoGenError('INVALID_REQUEST', 'voice preview URL must use HTTP(S)')
  }
  if (url.username || url.password) {
    throw new VideoGenError('INVALID_REQUEST', 'voice preview URL must not contain credentials')
  }
  if (isPrivateHost(url.hostname)) {
    throw new VideoGenError('INVALID_REQUEST', 'voice preview URL points to a private address')
  }
  const apiHost = new URL(baseUrl).hostname
  const explicitlyAllowed =
    url.hostname === apiHost ||
    url.hostname === 'klingai.com' ||
    url.hostname.endsWith('.klingai.com') ||
    allowedHosts.some((allowed) => {
      const host = allowed.trim().toLowerCase()
      if (host === '') return false
      return url.hostname === host || url.hostname.endsWith(`.${host}`)
    })
  if (!explicitlyAllowed && allowedHosts.length > 0) {
    throw new VideoGenError(
      'INVALID_REQUEST',
      `voice preview URL host "${url.hostname}" is not in KLING_VOICE_PREVIEW_HOSTS`,
    )
  }
  return url
}

function isOk(code: number | undefined): boolean {
  return code === undefined || code === 0
}

/**
 * Kling 4.0 subject/voice resources (official API).
 *
 * Subjects: POST /v1/general/advanced-custom-elements → GET …/{taskId}
 * Voices:   POST /v1/general/custom-voices          → GET …/{taskId}
 *
 * Creation is async: the provider returns a task id, and the query response
 * carries `task_status` plus `task_result.elements[0].element_id` /
 * `task_result.voices[0].voice_id` on success.
 */
export function createKlingResources(config: KlingResourcesConfig): VideoGenResourceProvider {
  const base = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch

  const headers = () => ({
    'content-type': 'application/json',
    authorization: `Bearer ${config.apiKey}`,
  })

  async function post(path: string, body: unknown): Promise<string> {
    const res = await fetchFn(`${base}${path}`, { method: 'POST', headers: headers(), body: JSON.stringify(body) })
    const json = (await res.json().catch(() => ({}))) as TaskEnvelope
    const taskId = json.data?.task_id
    if (!res.ok || !isOk(json.code) || !taskId) {
      throw new VideoGenError(
        'PROVIDER_ERROR',
        `kling resource submit ${res.status}: ${json.code ?? ''} ${json.message ?? res.statusText}${json.request_id ? ` (request_id ${json.request_id})` : ''}`.trim(),
      )
    }
    return taskId
  }

  async function get(path: string): Promise<TaskEnvelope['data']> {
    const res = await fetchFn(`${base}${path}`, { headers: headers() })
    const json = (await res.json().catch(() => ({}))) as TaskEnvelope
    if (!res.ok || !isOk(json.code)) {
      throw new VideoGenError(
        'PROVIDER_ERROR',
        `kling resource poll ${res.status}: ${json.code ?? ''} ${json.message ?? res.statusText}${json.request_id ? ` (request_id ${json.request_id})` : ''}`.trim(),
      )
    }
    return json.data
  }

  function checkStatus(data: TaskEnvelope['data']): VideoGenResourceCheck {
    const status = data?.task_status
    if (status === 'succeed' || status === 'succeeded') {
      const externalId = data?.task_result?.elements?.[0]?.element_id ?? data?.task_result?.voices?.[0]?.voice_id
      if (externalId === undefined) {
        return { status: 'failed', message: 'kling resource task succeeded without an id' }
      }
      return { status: 'succeeded', externalId: String(externalId) }
    }
    if (status === 'failed') {
      return { status: 'failed', message: data?.task_status_msg ?? 'kling resource task failed' }
    }
    return { status: 'processing' }
  }

  return {
    async listPresetVoices({ pageNum, pageSize }): Promise<VideoGenPresetVoicePage> {
      const res = await fetchFn(
        `${base}/v1/general/presets-voices?pageNum=${pageNum}&pageSize=${pageSize}`,
        { headers: headers() },
      )
      const json = (await res.json().catch(() => ({}))) as PresetVoiceEnvelope
      if (!res.ok || !isOk(json.code)) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `kling preset voices ${res.status}: ${json.code ?? ''} ${json.message ?? res.statusText}${json.request_id ? ` (request_id ${json.request_id})` : ''}`.trim(),
        )
      }
      // Kling returns a task array: data[].task_result.voices[]. Older
      // deployments returned { voices } directly, so accept both shapes.
      const rawVoices = Array.isArray(json.data)
        ? json.data.flatMap((task) => task.task_result?.voices ?? [])
        : json.data?.voices ?? []
      const voices = rawVoices.flatMap((voice) => {
        if (voice.voice_id === undefined || !voice.voice_name) return []
        return [{
          id: String(voice.voice_id),
          name: voice.voice_name,
          ...(voice.trial_url ? { previewUrl: voice.trial_url } : {}),
          ...(voice.owned_by ? { ownedBy: voice.owned_by } : {}),
        }]
      })
      return { voices, ...(!Array.isArray(json.data) && (json.data?.total !== undefined || json.data?.total_count !== undefined)
        ? { total: json.data.total ?? json.data.total_count }
        : {}) }
    },

    async downloadPresetVoice(previewUrl: string): Promise<{ data: Buffer; mimeType: string }> {
      const url = validateKlingVoicePreviewUrl(previewUrl, base, config.voicePreviewHosts)
      const response = await fetchFn(url, { signal: AbortSignal.timeout(PREVIEW_DOWNLOAD_TIMEOUT_MS) })
      if (!response.ok) {
        throw new VideoGenError('PROVIDER_ERROR', `kling voice preview download failed (${response.status})`)
      }
      const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
      const pathname = url.pathname.toLowerCase()
      const mimeType = contentType === 'audio/mpeg' || contentType === 'audio/mp3'
        ? 'audio/mpeg'
        : contentType === 'audio/wav' || contentType === 'audio/x-wav'
          ? 'audio/wav'
          : pathname.endsWith('.mp3')
            ? 'audio/mpeg'
            : pathname.endsWith('.wav')
              ? 'audio/wav'
              : ''
      if (!mimeType) {
        throw new VideoGenError('INVALID_REQUEST', 'Kling voice preview must be an MP3 or WAV audio file')
      }
      const length = Number(response.headers.get('content-length'))
      if (Number.isFinite(length) && length > PREVIEW_DOWNLOAD_MAX_BYTES) {
        throw new VideoGenError('INVALID_REQUEST', 'Kling voice preview exceeds the 3 MB limit')
      }
      const data = Buffer.from(await response.arrayBuffer())
      if (data.length > PREVIEW_DOWNLOAD_MAX_BYTES) {
        throw new VideoGenError('INVALID_REQUEST', 'Kling voice preview exceeds the 3 MB limit')
      }
      return { data, mimeType }
    },

    async createSubject(input: VideoGenSubjectInput): Promise<{ providerTaskId: string }> {
      const body: Record<string, unknown> = {
        element_name: input.name,
        element_description: input.description,
      }
      if (input.videoUrl) {
        body['reference_type'] = 'video_refer'
        body['element_video_list'] = { refer_videos: [{ video_url: input.videoUrl }] }
      } else if (input.imageUrls) {
        body['reference_type'] = 'image_refer'
        body['element_image_list'] = {
          frontal_image: input.imageUrls.frontal,
          refer_images: input.imageUrls.refer.map((image_url) => ({ image_url })),
        }
      } else {
        throw new VideoGenError('INVALID_REQUEST', 'subject requires an image list or a reference video')
      }
      if (input.voiceId) body['element_voice_id'] = input.voiceId
      return { providerTaskId: await post('/v1/general/advanced-custom-elements', body) }
    },

    async checkSubject(providerTaskId): Promise<VideoGenResourceCheck> {
      const data = await get(`/v1/general/advanced-custom-elements/${encodeURIComponent(providerTaskId)}`)
      return checkStatus(data)
    },

    async createVoice(input: VideoGenVoiceInput): Promise<{ providerTaskId: string }> {
      return {
        providerTaskId: await post('/v1/general/custom-voices', {
          voice_name: input.name,
          voice_url: input.audioUrl,
        }),
      }
    },

    async checkVoice(providerTaskId): Promise<VideoGenResourceCheck> {
      const data = await get(`/v1/general/custom-voices/${encodeURIComponent(providerTaskId)}`)
      return checkStatus(data)
    },

    async deleteResource(kind: VideoGenResourceKind, externalId: string): Promise<void> {
      const path = kind === 'subject' ? '/v1/general/delete-advanced-elements' : '/v1/general/delete-voices'
      const body = kind === 'subject' ? { element_id: externalId } : { voice_id: externalId }
      const res = await fetchFn(`${base}${path}`, { method: 'POST', headers: headers(), body: JSON.stringify(body) })
      if (!res.ok) {
        throw new VideoGenError('PROVIDER_ERROR', `kling resource delete failed (${res.status})`)
      }
    },
  }
}
