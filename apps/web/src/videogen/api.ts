/**
 * Client for the server's video-generation job API
 * (`<baseUrl>/dramas/<dramaId>/video-gen/...`). URL building follows
 * the http-entity-store convention: baseUrl is the API root ('/api' in the
 * browser, absolute in tests), dramaId is path-encoded.
 */

import type { DramaContentLanguage } from '@dreamloom/script-core'
import type { VideoBrief } from './brief'

export type VideoGenJobStatus =
  | 'queued'
  | 'preparing_subject'
  | 'submitting_video'
  | 'running'
  | 'finalizing'
  | 'succeeded'
  | 'failed'

/** Persisted request fields the UI reads back (frame bytes never persist). */
export type VideoGenJobRequest = {
  prompt: string
  model?: string
  mode: 'text_to_video' | 'image_to_video'
  aspectRatio: string
  durationSec: number
  resolution: string
  shotId?: string
  firstFrameAssetId?: string
  lastFrameAssetId?: string
  storyboardAssetIds?: (string | string[] | null)[]
  seed?: number
  /** Structured materials submitted with the job (v2). */
  brief?: VideoBrief
  /** Language of the drama's creative content; localizes the composed prompt. */
  contentLanguage?: DramaContentLanguage
  /** The final prompt the composer produced and the provider received. */
  composedPrompt?: string
  /** Which composer produced composedPrompt ('template' | 'minimax-chat'). */
  composerEngine?: string
  /** 制片胶片: the scene this roll-level job belongs to. */
  sceneId?: string
  /** 制片胶片: the roll this job was shot from (多胶片分组键). */
  rollId?: string
  /** 文字分镜 timeline driving the roll video. */
  timeline?: { text: string; durationSec?: number; shotId?: string; keyframeAssetId?: string }[]
  /** 美术风格 (production-level). */
  artStyle?: string
  /** 制作水平 — selects the provider's model tier server-side. */
  productionLevel?: 'classic' | 'ultra'
  /** 手动关键帧降级:provider 不支持多关键帧,实际按首帧 + 文本时间轴生成。 */
  keyframeDegraded?: boolean
  /** 关键帧超过 provider 上限:已保留前 N-1 张 + 最后一张。 */
  keyframesTruncated?: boolean
  /** 截断后实际保留的关键帧张数(UI 据此渲染提示文案)。 */
  keyframesKept?: number
  /** 实际参与生成的关键帧素材(来自 timeline 或显式传入)。 */
  keyframeAssetIds?: string[]
  /** Omni 参考图(自动拼接或显式传入)。 */
  referenceImageAssetIds?: string[]
  /** feature_video 参考视频。 */
  referenceVideoAssetIds?: string[]
  /** reference_audio 参考音频。 */
  referenceAudioAssetIds?: string[]
  /** generate / edit / extend。 */
  videoOperation?: 'generate' | 'edit' | 'extend'
  /** base_video 视频编辑输入。 */
  baseVideoAssetId?: string
  /** Kling 主体/音色 ID。 */
  subjectIds?: string[]
  voiceIds?: string[]
  /** 是否允许从 brief 自动拼接参考图。 */
  autoReferences?: boolean
}

export type VideoGenJobDto = {
  id: string
  dramaId: string
  provider: string
  model: string | null
  status: VideoGenJobStatus
  request: VideoGenJobRequest
  assetIds: string[] | null
  /** 尾帧接力: frame extracted from the latest succeeded video (null when the
   * extractor was unavailable or the job predates the feature). */
  lastFrameAssetId: string | null
  error: { code: string; message: string } | null
  createdAt: number
  updatedAt: number
}

export type RollVideoPreview = ({ rollId: string } | { sceneId: string }) & {
  jobId: string
  videoAssetId: string
  lastFrameAssetId: string | null
  createdAt: number
}

export function videoDuration(seconds: number, caps: VideoGenCapabilitiesDto | undefined) {
  const rounded = Math.round(seconds)
  if (!caps) return Math.max(1, rounded)
  const options = caps.durationOptions
  if (options?.length) {
    return options.reduce((best, value) => Math.abs(value - rounded) <= Math.abs(best - rounded) ? value : best)
  }
  return Math.min(caps.durationRange[1], Math.max(caps.durationRange[0], rounded))
}

export type VideoGenCapabilitiesDto = {
  modes: Array<'text_to_video' | 'image_to_video'>
  aspectRatios: string[]
  durationRange: [number, number]
  durationOptions?: number[]
  resolutions: string[]
  maxFrames: 0 | 1 | 2
  frameInput: 'bytes' | 'url'
  /** Advanced, capability-gated limits (omitted = unsupported). */
  maxKeyframes?: number
  minReferenceImages?: number
  minReferenceVideos?: number
  maxReferenceImages?: number
  maxReferenceVideos?: number
  maxReferenceAudios?: number
  maxSubjects?: number
  maxVoices?: number
  maxTotalImages?: number
  maxTotalReferences?: number
  referenceImageConstraint?: VideoGenMediaConstraintDto
  referenceVideoConstraint?: VideoGenMediaConstraintDto
  referenceAudioConstraint?: VideoGenMediaConstraintDto
  supports: {
    seed: boolean
    negativePrompt: boolean
    watermark: boolean
    audio: boolean
    cameraFixed: boolean
    lastFrame: boolean
    /** 多关键帧拼接(见 server VideoGenCapabilities.supports.keyframes)。 */
    keyframes: boolean
    videoEdit?: boolean
    videoExtend?: boolean
    mixedReferences?: boolean
  }
  execution: 'async'
}

export type VideoGenMediaConstraintDto = {
  mimeTypes?: string[]
  maxBytes?: number
  minDurationSec?: number
  maxDurationSec?: number
  maxTotalDurationSec?: number
  minWidth?: number
  maxWidth?: number
  minHeight?: number
  maxHeight?: number
  minAspectRatio?: number
  maxAspectRatio?: number
  minFrameRate?: number
  maxFrameRate?: number
  minPixels?: number
  maxPixels?: number
}

/** Standard/Pro 模型模式;能力随模式返回,未配置的 Pro 为 available=false。 */
export type VideoGenModelModeDto = {
  id: 'standard' | 'pro'
  label: 'Standard' | 'Pro'
  model: string | null
  available: boolean
  capabilities: VideoGenCapabilitiesDto
}

export type VideoGenProviderDto = {
  id: string
  label?: string
  defaultModel?: string | null
  modelAliases?: Record<string, string>
  models?: { id: string; label: string; capabilities: VideoGenCapabilitiesDto }[]
  /** Whether the provider exposes subject/voice resources. */
  resources?: boolean
  capabilities: VideoGenCapabilitiesDto
  modelModes: VideoGenModelModeDto[]
}

/** Body for createVideoJob — the fields the shot-card dialog produces. */
export type CreateVideoJobBody = {
  provider?: string
  model?: string
  prompt: string
  /** Language of the drama's creative content; localizes the composed prompt. */
  contentLanguage?: DramaContentLanguage
  mode?: 'text_to_video' | 'image_to_video'
  shotId?: string
  aspectRatio?: string
  durationSec?: number
  resolution?: string
  firstFrameAssetId?: string
  lastFrameAssetId?: string
  seed?: number
  /** Structured materials (v2) — the server composes the final prompt from it. */
  brief?: VideoBrief
  /** 制片胶片 roll-level fields (the production view's 开机拍摄). */
  sceneId?: string
  rollId?: string
  timeline?: { text: string; durationSec?: number; shotId?: string; keyframeAssetId?: string }[]
  artStyle?: string
  productionLevel?: 'classic' | 'ultra'
  /** Capability-negotiated advanced inputs. */
  keyframeAssetIds?: string[]
  storyboardAssetIds?: (string | string[] | null)[]
  autoReferences?: boolean
  referenceImageAssetIds?: string[]
  /** 制片双模式:失效参考可跳过;manual 在 adaptive 规划中锁定参考。 */
  referenceMissingPolicy?: 'skip'
  referenceMode?: 'agent' | 'manual'
  referenceVideoAssetIds?: string[]
  referenceAudioAssetIds?: string[]
  baseVideoAssetId?: string
  videoOperation?: 'generate' | 'edit' | 'extend'
  subjectIds?: string[]
  voiceIds?: string[]
}

export type VideoPreflightBody = Pick<CreateVideoJobBody,
  'provider' | 'model' | 'productionLevel' | 'mode' | 'prompt' | 'brief' |
  'timeline' | 'durationSec' | 'resolution' | 'aspectRatio' |
  'firstFrameAssetId' | 'storyboardAssetIds' | 'referenceImageAssetIds'
>

/** API error carrying the server's error-envelope code. */
export class VideoGenApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message)
    this.name = 'VideoGenApiError'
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
    const message = payload?.error?.message ?? `video-gen request failed with status ${response.status}`
    throw new VideoGenApiError(code, message, response.status)
  }
  return payload as T
}

function base(baseUrl: string, dramaId: string): string {
  const root = baseUrl.replace(/\/+$/, '')
  return `${root}/dramas/${encodeURIComponent(dramaId)}/video-gen`
}

export async function listVideoGenProviders(
  baseUrl: string,
  dramaId: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ providers: VideoGenProviderDto[]; defaultProvider: string | null }> {
  return request(fetchFn, 'GET', `${base(baseUrl, dramaId)}/providers`)
}

export async function createVideoJob(
  baseUrl: string,
  dramaId: string,
  body: CreateVideoJobBody,
  fetchFn: typeof fetch = fetch,
): Promise<VideoGenJobDto> {
  const payload = await request<{ job: VideoGenJobDto }>(
    fetchFn,
    'POST',
    `${base(baseUrl, dramaId)}/jobs`,
    body,
  )
  return payload.job
}

export async function checkVideoPreflight(
  baseUrl: string,
  dramaId: string,
  body: VideoPreflightBody,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  await request(fetchFn, 'POST', `${base(baseUrl, dramaId)}/preflight`, body)
}

export async function createAgentVideoJob(
  baseUrl: string,
  dramaId: string,
  body: CreateVideoJobBody,
  fetchFn: typeof fetch = fetch,
): Promise<VideoGenJobDto> {
  const payload = await request<{ job: VideoGenJobDto }>(
    fetchFn,
    'POST',
    `${base(baseUrl, dramaId)}/agent-jobs`,
    body,
  )
  return payload.job
}

export async function getVideoJob(
  baseUrl: string,
  dramaId: string,
  jobId: string,
  fetchFn: typeof fetch = fetch,
): Promise<VideoGenJobDto> {
  const payload = await request<{ job: VideoGenJobDto }>(
    fetchFn,
    'GET',
    `${base(baseUrl, dramaId)}/jobs/${encodeURIComponent(jobId)}`,
  )
  return payload.job
}

export async function listVideoJobs(
  baseUrl: string,
  dramaId: string,
  limit = 100,
  fetchFn: typeof fetch = fetch,
): Promise<VideoGenJobDto[]> {
  const payload = await request<{ jobs: VideoGenJobDto[] }>(
    fetchFn,
    'GET',
    `${base(baseUrl, dramaId)}/jobs?limit=${limit}`,
  )
  return payload.jobs
}

export async function listRollVideoPreviews(
  baseUrl: string,
  dramaId: string,
  fetchFn: typeof fetch = fetch,
  { includeHistory = false } = {},
): Promise<RollVideoPreview[]> {
  const payload = await request<{ previews: RollVideoPreview[] }>(
    fetchFn,
    'GET',
    `${base(baseUrl, dramaId)}/roll-previews${includeHistory ? '?include=history' : ''}`,
  )
  return payload.previews
}

export async function listVideoPreviewFrames(
  baseUrl: string,
  dramaId: string,
  videoAssetId: string,
  count: number,
  fetchFn: typeof fetch = fetch,
): Promise<string[]> {
  const payload = await request<{ frameAssetIds: string[] }>(
    fetchFn,
    'GET',
    `${base(baseUrl, dramaId)}/preview-frames/${encodeURIComponent(videoAssetId)}?count=${count}`,
  )
  return payload.frameAssetIds
}
