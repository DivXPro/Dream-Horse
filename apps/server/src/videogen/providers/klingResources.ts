import { VideoGenError } from '../errors.js'
import type {
  VideoGenResourceCheck,
  VideoGenResourceKind,
  VideoGenResourceProvider,
  VideoGenSubjectInput,
  VideoGenVoiceInput,
} from '../types.js'

type KlingResourcesConfig = {
  apiKey: string
  baseUrl?: string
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
