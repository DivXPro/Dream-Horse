/**
 * Client for the server's image-generation job API
 * (`<baseUrl>/dramas/<dramaId>/image-gen/...`). Mirrors the video-gen
 * client: baseUrl is the API root ('/api' in the browser, absolute in tests),
 * dramaId is path-encoded.
 */

import type { CharacterLookImageCommand, DramaContentLanguage, EntityImageJobCommand, ImageModelSelection, ReplaceEntityImageCommand } from '@dreamloom/script-core'

export type ImageGenJobStatus = 'queued' | 'running' | 'finalizing' | 'succeeded' | 'failed'

/** Image job targets (the asset types an image job can produce). */
export type ImageGenTargetType =
  | 'character_avatar'
  | 'character_styling'
  | 'set_image'
  | 'prop_image'
  | 'storyboard_shot'
  | 'production_shot'
  | 'production_image'

/**
 * 图片回填绑定:job 完成时产物归属的字段。character/set/prop 由服务端
 * 回填、记录图片版本并广播变更。shot 在客户端 CRDT,服务端只广播 assets
 * 事件,由客户端回填监听(useShotBindingBackfill)写入 shot.assetId;
 * productionShot 同理(写入 productionShot.imageAssetId)。
 */
export type ResourceImageBinding = (
  | { entity: 'character'; entityId: string; field: 'avatarAssetId' }
  | { entity: 'character'; entityId: string; field: 'lookAsset'; lookAssetRole: 'reference' | 'three_view' }
  | { entity: 'set'; entityId: string; field: 'imageAssetId' | 'topViewAssetId' | 'multiViewAssetId' }
  | { entity: 'prop'; entityId: string; field: 'imageAssetId' }
) & { expectedAssetId?: string }

export type EntityImageBinding =
  | ResourceImageBinding
  | { entity: 'shot'; entityId: string; sceneId: string; expectedAssetId?: string; expectedStageReferenceAssetId?: string | null }
  | { entity: 'productionShot'; entityId: string; sceneId: string; expectedImageRevision?: string; expectedStageReferenceAssetId?: string | null }
  | {
      entity: 'productionImage'
      entityId: string
      rollId: string
      sceneId: string
      expectedOperationId: string
    }

/** Retried historical jobs may still contain the retired three-view field. */
export function isThreeViewImageBinding(binding: EntityImageBinding | undefined): boolean {
  if (binding?.entity !== 'character') return false
  if (binding.field === 'lookAsset') return binding.lookAssetRole === 'three_view'
  return (binding as unknown as { field?: unknown }).field === 'stylingThreeViewAssetId'
}

/**
 * Structured materials for the 分镜定稿/堪景 chains — assembled web-side, the
 * server composes the final prompt from them (and persists both for audit).
 * references 与 referenceAssetIds 同序:每张参考图一句说明,让模型把图和
 * 角色/布景名字对上号。
 */
export type ImageBrief = {
  artStyle?: string
  set?: string
  characters?: string[]
  shots?: string[]
  references?: string[]
  /** Agent 规划说明 / 降级原因(≤200 字);不参与「参考图N」编号。 */
  note?: string
}

/** Persisted request fields the UI reads back (reference bytes never persist). */
export type ImageGenJobRequest = {
  prompt: string
  mode: 'text_to_image' | 'image_to_image' | 'edit'
  size: { width: number; height: number }
  targetAssetType: ImageGenTargetType
  referenceAssetIds: string[]
  maskAssetId?: string
  seed?: number
  quality?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'auto'
  n: number
  options: { watermark?: boolean; enhancePrompt?: boolean; series?: boolean }
  /** Index key (characterId / setId / sceneId) for job lookup. */
  refId?: string
  /** Structured materials submitted with the job. */
  brief?: ImageBrief
  /** Language of the drama's creative content; localizes the composed prompt. */
  contentLanguage?: DramaContentLanguage
  /** The final prompt the server composed and the provider received. */
  composedPrompt?: string
  /** 完成时服务端回填的实体图片字段(若有)。 */
  binding?: EntityImageBinding
  entityGeneration?: { description: string; referenceAssetIds: string[] }
}

export type ImageGenJobDto = {
  id: string
  dramaId: string
  provider: string
  model: string | null
  status: ImageGenJobStatus
  request: ImageGenJobRequest
  assetIds: string[] | null
  error: { code: string; message: string } | null
  createdAt: number
  updatedAt: number
}

export type ImageGenCapabilitiesDto = {
  modes: Array<'text_to_image' | 'image_to_image' | 'edit'>
  sizeHandling: 'arbitrary' | 'enum-ratios' | 'tiers'
  maxReferences: number
  maxOutputs?: number
  outputCounts?: number[]
  supports: {
    seed: boolean
    negativePrompt: boolean
    watermark: boolean
    mask: boolean
    series: boolean
  }
  execution: 'sync' | 'async'
}

export type ImageGenModelDto = {
  id: string
  label: string
  capabilities?: ImageGenCapabilitiesDto
}

export type ImageGenProviderDto = {
  id: string
  label?: string
  supplier?: { id: string; label: string }
  defaultModel?: string | null
  models?: ImageGenModelDto[]
  capabilities: ImageGenCapabilitiesDto
}

/** Server-selected default models for image generation and editing. */
export type ImageGenModelDefaults = Partial<Record<'generation' | 'edit', ImageModelSelection>>

export type ImageGenProvidersResponse = {
  providers: ImageGenProviderDto[]
  defaultProvider: string | null
  modelDefaults?: ImageGenModelDefaults
}

/** Body for createImageJob — what the entity cards and roll storyboard produce. */
export type CreateImageJobBody = {
  provider?: string
  model?: string
  prompt: string
  /** Language of the drama's creative content; localizes the composed prompt. */
  contentLanguage?: DramaContentLanguage
  mode?: 'text_to_image' | 'image_to_image' | 'edit'
  size?: { width: number; height: number }
  targetAssetType: ImageGenTargetType
  /** 制片参考模式;manual 在 adaptive 规划中锁定入口参考集合。 */
  referenceMode?: 'agent' | 'manual'
  /** adaptive 时由 Agent 选画幅;固定值仅作审计,尺寸仍以 size 为准。 */
  aspectRatio?: '16:9' | '9:16' | '1:1' | '4:3' | '3:4' | 'adaptive'
  referenceAssetIds?: string[]
  /** 制片双模式链路:跳过失效参考并记录提示,而不是让整任务失败。 */
  referenceMissingPolicy?: 'skip'
  maskAssetId?: string
  n?: number
  seed?: number
  quality?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'auto'
  negativePrompt?: string
  options?: { watermark?: boolean; enhancePrompt?: boolean; series?: boolean }
  /** Index key so the UI can find this job later (characterId/setId/sceneId). */
  refId?: string
  /** Structured materials — the server composes the final prompt from it. */
  brief?: ImageBrief
  /** 图片回填绑定;实体形象/布景图/镜头图链路必传。 */
  binding?: EntityImageBinding
}

/** API error carrying the server's error-envelope code. */
export class ImageGenApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message)
    this.name = 'ImageGenApiError'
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
    const message = payload?.error?.message ?? `image-gen request failed with status ${response.status}`
    throw new ImageGenApiError(code, message, response.status)
  }
  return payload as T
}

function base(baseUrl: string, dramaId: string): string {
  const root = baseUrl.replace(/\/+$/, '')
  return `${root}/dramas/${encodeURIComponent(dramaId)}/image-gen`
}

export async function listEntityImageVersions(
  baseUrl: string, dramaId: string, kind: ResourceImageBinding['entity'], fetchFn: typeof fetch = fetch, entityId?: string,
): Promise<ReplaceEntityImageCommand[]> {
  const query = new URLSearchParams({ kind })
  if (entityId !== undefined) query.set('entityId', entityId)
  const payload = await request<{ versions: ReplaceEntityImageCommand[] }>(
    fetchFn, 'GET', `${base(baseUrl, dramaId)}/entity-image-history?${query}`,
  )
  return payload.versions
}

export async function selectEntityImageVersion(
  baseUrl: string, dramaId: string, command: ReplaceEntityImageCommand, fetchFn: typeof fetch = fetch,
): Promise<void> {
  await request(fetchFn, 'PUT', `${base(baseUrl, dramaId)}/entity-image-history`, command)
}

export async function listImageGenProviders(
  baseUrl: string,
  dramaId: string,
  fetchFn: typeof fetch = fetch,
): Promise<ImageGenProvidersResponse> {
  return request(fetchFn, 'GET', `${base(baseUrl, dramaId)}/providers`)
}

export async function createImageJob(
  baseUrl: string,
  dramaId: string,
  body: CreateImageJobBody,
  fetchFn: typeof fetch = fetch,
): Promise<ImageGenJobDto> {
  const payload = await request<{ job: ImageGenJobDto }>(
    fetchFn,
    'POST',
    `${base(baseUrl, dramaId)}/jobs`,
    body,
  )
  return payload.job
}

export async function createCharacterLookJob(
  baseUrl: string,
  dramaId: string,
  command: CharacterLookImageCommand,
  fetchFn: typeof fetch = fetch,
): Promise<ImageGenJobDto> {
  const payload = await request<{ job: ImageGenJobDto }>(
    fetchFn,
    'POST',
    `${base(baseUrl, dramaId)}/character-look-jobs`,
    command,
  )
  return payload.job
}

export type CharacterLookReference = {
  characterId: string
  assetId: string
  avatarAssetId: string
  costumeAssetId: string
}

export type CharacterLookReferenceResult = {
  references: readonly CharacterLookReference[]
  unavailableAssetIds: readonly string[]
}

export async function createCharacterLookReferences(
  baseUrl: string, dramaId: string, characterIds: string[], fetchFn: typeof fetch,
): Promise<CharacterLookReferenceResult> {
  return request<CharacterLookReferenceResult>(
    fetchFn, 'POST', `${base(baseUrl, dramaId)}/character-look-references`, { characterIds },
  )
}

export async function createEntityImageJob(
  baseUrl: string,
  dramaId: string,
  command: EntityImageJobCommand,
  fetchFn: typeof fetch = fetch,
): Promise<ImageGenJobDto> {
  const payload = await request<{ job: ImageGenJobDto }>(
    fetchFn,
    'POST',
    `${base(baseUrl, dramaId)}/entity-image-jobs`,
    command,
  )
  return payload.job
}

/**
 * Agent 模式建任务:服务端先用 Agent 检索相关实体参考图再提交;
 * 规划失败自动降级为直接生成,返回形状与 createImageJob 完全一致。
 */
export async function createAgentJob(
  baseUrl: string,
  dramaId: string,
  body: CreateImageJobBody,
  fetchFn: typeof fetch = fetch,
): Promise<ImageGenJobDto> {
  const payload = await request<{ job: ImageGenJobDto }>(
    fetchFn,
    'POST',
    `${base(baseUrl, dramaId)}/agent-jobs`,
    body,
  )
  return payload.job
}

export async function getImageJob(
  baseUrl: string,
  dramaId: string,
  jobId: string,
  fetchFn: typeof fetch = fetch,
): Promise<ImageGenJobDto> {
  const payload = await request<{ job: ImageGenJobDto }>(
    fetchFn,
    'GET',
    `${base(baseUrl, dramaId)}/jobs/${encodeURIComponent(jobId)}`,
  )
  return payload.job
}

export async function listImageJobs(
  baseUrl: string,
  dramaId: string,
  limit = 100,
  fetchFn: typeof fetch = fetch,
): Promise<ImageGenJobDto[]> {
  const payload = await request<{ jobs: ImageGenJobDto[] }>(
    fetchFn,
    'GET',
    `${base(baseUrl, dramaId)}/jobs?limit=${limit}`,
  )
  return payload.jobs
}

export async function listImageJobSnapshot(
  baseUrl: string,
  dramaId: string,
  fetchFn: typeof fetch = fetch,
): Promise<ImageGenJobDto[]> {
  const payload = await request<{ jobs: ImageGenJobDto[] }>(
    fetchFn, 'GET', `${base(baseUrl, dramaId)}/jobs?limit=100&snapshot=1`,
  )
  return payload.jobs
}
