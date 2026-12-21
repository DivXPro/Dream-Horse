import { randomUUID } from 'node:crypto'
import type { MediaPublisher } from '../storage/media-publisher.js'

export const HIGGSFIELD_BASE_URL = 'https://api.higgsfield.ai'
export const HIGGSFIELD_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']
export const HIGGSFIELD_VIDEO_TYPES = ['video/mp4']
export const HIGGSFIELD_AUDIO_TYPES = ['audio/wav', 'audio/x-wav']

const uploadTypes = new Set([...HIGGSFIELD_IMAGE_TYPES, ...HIGGSFIELD_VIDEO_TYPES, ...HIGGSFIELD_AUDIO_TYPES])
const repeatableStatuses = [429, 500, 502, 503, 504]

type Environment = Record<string, string | undefined>
type HiggsfieldConfig = { apiKey: string; baseUrl?: string; fetchFn?: typeof fetch }
type TaskStatus = {
  status?: string
  request_id?: string
  video?: { url?: string }
  images?: { url?: string }[]
  error?: unknown
  failure_reason?: unknown
  message?: unknown
}

async function responseDetail(response: Response): Promise<string> {
  const text = await response.text().catch(() => '')
  const detail = text.replace(/\s+/g, ' ').trim()
  return detail ? `: ${detail.slice(0, 500)}` : ''
}

function taskFailureDetail(task: TaskStatus): string {
  const value = task.error ?? task.failure_reason ?? task.message
  const text = typeof value === 'string'
    ? value
    : value && typeof value === 'object'
      ? [
          'code' in value && typeof value.code === 'string' ? value.code : '',
          'message' in value && typeof value.message === 'string' ? value.message : '',
        ].filter(Boolean).join(' ')
      : ''
  return text ? `: ${text.slice(0, 500)}` : ''
}

export function higgsfieldCredentials(env: Environment): string | undefined {
  const id = env['HF_API_KEY_ID']?.trim()
  const secret = env['HF_API_KEY_SECRET']?.trim()
  return env['HF_CREDENTIALS']?.trim() || env['HF_KEY']?.trim() || (id && secret ? `${id}:${secret}` : undefined)
}

export function higgsfieldClientFromEnv(env: Environment): HiggsfieldClient | undefined {
  const apiKey = higgsfieldCredentials(env)
  return apiKey ? new HiggsfieldClient({ apiKey, ...(env['HF_API_BASE'] ? { baseUrl: env['HF_API_BASE'] } : {}) }) : undefined
}

function mediaUrl(value: unknown, name: string): string {
  if (typeof value === 'string' && URL.canParse(value)) {
    const parsed = new URL(value)
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) return value
  }
  throw new Error(`Higgsfield returned an invalid ${name} URL`)
}

export class HiggsfieldClient implements MediaPublisher {
  private readonly baseUrl: string
  private readonly fetchFn: typeof fetch

  constructor(private readonly config: HiggsfieldConfig) {
    this.baseUrl = (config.baseUrl ?? HIGGSFIELD_BASE_URL).replace(/\/+$/, '')
    this.fetchFn = config.fetchFn ?? fetch
  }

  private api(path: string, input: RequestInit) {
    const headers = new Headers(input.headers)
    headers.set('authorization', `Key ${this.config.apiKey}`)
    if (input.body !== undefined) headers.set('content-type', 'application/json')
    return this.fetchFn(`${this.baseUrl}/${path}`, {
      ...input,
      headers,
      redirect: 'error',
      signal: input.signal ?? AbortSignal.timeout(20_000),
    })
  }

  async publish(media: { mimeType: string; data: Buffer }, signal = AbortSignal.timeout(60_000)): Promise<string> {
    const contentType = media.mimeType.toLowerCase()
    if (!uploadTypes.has(contentType)) {
      throw new Error(`Higgsfield cannot publish ${media.mimeType}. Use JPEG, PNG, WebP, GIF, MP4 or WAV.`)
    }
    const ticket = await this.api('files/generate-upload-url', {
      method: 'POST',
      body: JSON.stringify({ content_type: contentType }),
      signal,
    })
    if (!ticket.ok) throw new Error(`Higgsfield upload authorization failed (HTTP ${ticket.status})`)
    const { upload_url, public_url, upload_headers } = await ticket.json() as {
      upload_url?: string
      public_url?: string
      upload_headers?: Record<string, string>
    }
    const destination = mediaUrl(upload_url, 'upload')
    const published = mediaUrl(public_url, 'public file')
    const headers = new Headers(upload_headers)
    const signedType = headers.get('content-type')
    if (signedType !== null && signedType !== contentType) {
      throw new Error('Higgsfield signed a different upload content type')
    }
    headers.set('content-type', contentType)
    headers.delete('authorization')
    headers.delete('cookie')
    const upload = await this.fetchFn(destination, {
      method: 'PUT',
      headers,
      body: media.data as Uint8Array<ArrayBuffer>,
      redirect: 'error',
      signal,
    })
    if (!upload.ok) throw new Error(`Higgsfield file upload failed (HTTP ${upload.status})`)
    return published
  }

  async submit(endpoint: string, payload: Record<string, unknown>, idempotencyKey: string = randomUUID()): Promise<string> {
    const input = {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(payload),
    }
    let response = await this.api(endpoint, input).catch(() => undefined)
    if (!response || repeatableStatuses.includes(response.status)) {
      await response?.body?.cancel().catch(() => {})
      response = await this.api(endpoint, input).catch(() => undefined)
    }
    if (!response || response.status >= 500) {
      throw new Error('Higgsfield did not confirm that the generation request was accepted')
    }
    if (!response.ok) {
      throw new Error(`Higgsfield generation request failed (HTTP ${response.status})${await responseDetail(response)}`)
    }
    const task = await response.json() as TaskStatus
    if (!task.request_id) throw new Error('Higgsfield did not return a request ID')
    return task.request_id
  }

  async checkTask(requestId: string): Promise<TaskStatus | null> {
    const response = await this.api(`requests/${encodeURIComponent(requestId)}/status`, { method: 'GET' })
    if (!response.ok) {
      throw new Error(`Higgsfield status check failed (HTTP ${response.status})${await responseDetail(response)}`)
    }
    const task = await response.json() as TaskStatus
    if (task.status === 'queued' || task.status === 'in_progress') return null
    if (task.status === 'completed') return task
    throw new Error(`Higgsfield generation ${task.status === 'nsfw' ? 'was rejected by content moderation'
      : task.status === 'canceled' ? 'was canceled'
      : task.status === 'failed' ? 'failed'
      : 'returned an unexpected status'}${taskFailureDetail(task)}`)
  }

  async download(url: unknown, kind: 'image' | 'video', defaultType: string) {
    const response = await this.fetchFn(mediaUrl(url, 'output'), {
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) throw new Error(`Higgsfield output download failed (HTTP ${response.status})`)
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
    if (contentType && !contentType.endsWith('/octet-stream') && !contentType.startsWith(`${kind}/`)) {
      throw new Error(`Higgsfield output is not a valid ${kind}`)
    }
    const data = Buffer.from(await response.arrayBuffer())
    if (data.length === 0) throw new Error(`Higgsfield returned an empty ${kind}`)
    return {
      mimeType: contentType?.startsWith(`${kind}/`) ? contentType : defaultType,
      data,
    }
  }
}
