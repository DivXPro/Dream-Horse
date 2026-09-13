import { ImageGenError } from '../errors.js'
import type {
  ImageGenCapabilities,
  ImageGenProvider,
  ImageGenRequest,
  ImageGenResult,
} from '../types.js'
import { formatRatio, KLING_RATIOS, nearestRatio } from '../size.js'

const CAPABILITIES: ImageGenCapabilities = {
  modes: ['text_to_image', 'image_to_image'],
  sizeHandling: 'enum-ratios',
  maxReferences: 10,
  supports: { seed: false, negativePrompt: false, watermark: true, mask: false, series: true },
  execution: 'async',
}

export type KlingProviderConfig = {
  apiKey: string
  /**
   * Base URL of the 阿里云百炼 endpoint including the workspace-prefixed
   * host, e.g. https://<workspaceId>.cn-beijing.maas.aliyuncs.com.
   */
  baseUrl?: string
  defaultModel?: string
  fetchFn?: typeof fetch
}

const DEFAULT_BASE = 'https://dashscope.aliyuncs.com'

type TaskSubmitResponse = {
  output?: { task_id?: string }
  code?: string
  message?: string
}

type TaskPollResponse = {
  output?: {
    task_status?: string
    choices?: { message?: { content?: { type?: string; image?: string }[] } }[]
  }
  code?: string
  message?: string
}

/**
 * 可灵 Kling via 阿里云百炼 (DashScope async task pattern).
 * NOTE: the official api.klingai.com JWT path (kolors models with
 * face/subject fidelity params) is intentionally not implemented; 百炼
 * exposes the same v3 family behind a plain Bearer key.
 *
 * The task lifecycle is submit-then-poll:
 *   POST {base}/api/v1/services/aigc/image-generation/generation
 *     (header X-DashScope-Async: enable)  →  output.task_id
 *   GET  {base}/api/v1/tasks/{task_id}  →  output.task_status and, on
 *     SUCCEEDED, result URLs at output.choices[0].message.content[].image
 * Reference images are URL-only: they come from request.referenceUrls, which
 * the service builds from IMAGE_GEN_PUBLIC_BASE_URL — a local/NAT deployment
 * cannot serve them and gets a clear error naming that env var.
 */
export function createKlingProvider(config: KlingProviderConfig): ImageGenProvider {
  const base = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? 'kling/kling-v3-image-generation'

  const headers = () => ({
    'content-type': 'application/json',
    authorization: `Bearer ${config.apiKey}`,
  })

  return {
    id: 'kling',
    capabilities: CAPABILITIES,

    async generate(request): Promise<ImageGenResult> {
      if (request.mask) throw new ImageGenError('INVALID_REQUEST', 'kling does not support mask editing')
      if (request.references.length > 0 && (!request.referenceUrls || request.referenceUrls.length === 0)) {
        throw new ImageGenError(
          'PROVIDER_ERROR',
          'kling reference images require reachable URLs: set IMAGE_GEN_PUBLIC_BASE_URL to a public address of this server',
        )
      }
      const model = request.model ?? defaultModel
      const isOmni = model.includes('omni')
      const content: Record<string, unknown>[] = [{ text: request.prompt }]
      for (const url of (request.referenceUrls ?? []).slice(0, CAPABILITIES.maxReferences)) {
        content.push({ image: url })
      }
      const parameters: Record<string, unknown> = {
        n: Math.min(Math.max(request.n, 1), 9),
        aspect_ratio: formatRatio(nearestRatio(request.size, KLING_RATIOS)),
        resolution: Math.max(request.size.width, request.size.height) >= 2048 ? '2k' : '1k',
        watermark: request.options.watermark ?? false,
        ...(isOmni && request.options.series
          ? { result_type: 'series', series_amount: Math.min(Math.max(request.n, 2), 9) }
          : {}),
      }
      const res = await fetchFn(`${base}/api/v1/services/aigc/image-generation/generation`, {
        method: 'POST',
        headers: { ...headers(), 'x-dashscope-async': 'enable' },
        body: JSON.stringify({ model, input: { messages: [{ role: 'user', content }] }, parameters }),
      })
      const json = (await res.json()) as TaskSubmitResponse
      const taskId = json.output?.task_id
      if (!res.ok || !taskId) {
        throw new ImageGenError('PROVIDER_ERROR', `kling submit ${res.status}: ${json.code ?? ''} ${json.message ?? res.statusText}`)
      }
      return { kind: 'pending', providerTaskId: taskId }
    },

    async checkTask(providerTaskId): Promise<ImageGenResult> {
      const res = await fetchFn(`${base}/api/v1/tasks/${encodeURIComponent(providerTaskId)}`, {
        headers: headers(),
      })
      const json = (await res.json()) as TaskPollResponse
      if (!res.ok) throw new ImageGenError('PROVIDER_ERROR', `kling poll ${res.status}: ${json.code ?? ''} ${json.message ?? res.statusText}`)
      const status = json.output?.task_status
      if (status === 'SUCCEEDED') {
        const urls = (json.output?.choices ?? [])
          .flatMap((c) => c.message?.content ?? [])
          .filter((p) => p.type === 'image' && typeof p.image === 'string')
          .map((p) => p.image as string)
        if (urls.length === 0) throw new ImageGenError('PROVIDER_ERROR', 'kling task succeeded but returned no image urls')
        // Result URLs are time-limited — download immediately.
        const images = await Promise.all(
          urls.map(async (url) => {
            const r = await fetchFn(url)
            if (!r.ok) throw new ImageGenError('PROVIDER_ERROR', `kling result download failed (${r.status})`)
            const mimeType = r.headers.get('content-type') ?? 'image/png'
            return { data: Buffer.from(await r.arrayBuffer()), mimeType }
          }),
        )
        return { kind: 'completed', images }
      }
      if (status === 'FAILED' || status === 'CANCELED' || status === 'UNKNOWN') {
        throw new ImageGenError('PROVIDER_ERROR', `kling task ${status}: ${json.code ?? ''} ${json.message ?? ''}`.trim())
      }
      // PENDING / RUNNING
      return { kind: 'pending', providerTaskId }
    },
  }
}
