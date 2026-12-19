import type { MediaPublisher } from '../storage/media-publisher.js'

export type VideoGenMode = 'text_to_video' | 'image_to_video'

/** Canonical resolution vocabulary; adapters map to provider-specific enums. */
export type VideoGenResolution = '480p' | '720p' | '768p' | '1080p' | '2k' | '4k'

/**
 * Provider-declared reference-media limits. Adapters advertise only the
 * checks their API applies; omitted fields stay unvalidated for that provider.
 */
export interface VideoGenMediaConstraint {
  mimeTypes?: string[]
  maxBytes?: number
  minDurationSec?: number
  maxDurationSec?: number
  /** Aggregate duration across all files in this material class. */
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

export interface VideoGenCapabilities {
  modes: VideoGenMode[]
  /** Aspect-ratio strings accepted by the provider, e.g. ['16:9','9:16']. */
  aspectRatios: string[]
  /** Inclusive [min,max] duration in seconds. */
  durationRange: [number, number]
  durationOptions?: number[]
  /** Canonical resolutions the provider can emit. */
  resolutions: VideoGenResolution[]
  /** Max reference frames accepted (0 = text-to-video only). */
  maxFrames: 0 | 1 | 2
  /** Whether frames travel as raw bytes (base64) or public URLs. */
  frameInput: 'bytes' | 'url'
  /** Prefer inline Base64 for frames/reference images even when URLs exist. */
  preferInlineImages?: boolean
  supports: {
    seed: boolean
    negativePrompt: boolean
    watermark: boolean
    audio: boolean
    cameraFixed: boolean
    lastFrame: boolean
    /** 多关键帧拼接:provider 能按 timeline 每段的关键帧图生成。不支持的
     *  provider 由服务端降级为「首帧 + 文本时间轴」(见 service.createJob)。 */
    keyframes: boolean
    /** Provider supports video editing (base_video / edit-intent). */
    videoEdit?: boolean
    /** Provider supports video extension (extend-intent). */
    videoExtend?: boolean
    /** Provider allows keyframes/first-last frames together with references. */
    mixedReferences?: boolean
  }
  execution: 'async'
  /** Reference video transport; 'bytes' means the adapter prefers inline Base64. */
  referenceVideoInput?: 'url' | 'bytes'
  /** Reference audio transport; omitted means URL-only. */
  referenceAudioInput?: 'url' | 'bytes'
  /** Per-file audio limit for providers that accept reference audio. */
  referenceAudioMaxBytes?: number
  /** Accepted MIME types for reference audio; omitted means no local check. */
  referenceAudioMimeTypes?: string[]
  /** Capability-gated image constraints (frames + reference images). */
  referenceImageConstraint?: VideoGenMediaConstraint
  /** Capability-gated reference-video constraints. */
  referenceVideoConstraint?: VideoGenMediaConstraint
  /** Capability-gated reference-audio constraints. */
  referenceAudioConstraint?: VideoGenMediaConstraint
  /** Per-file limit for provider-managed voice samples (Kling custom voices). */
  voiceSampleMaxBytes?: number
  /** Maximum serialized submit payload; adapters enforce it before fetching. */
  maxRequestBytes?: number
  /**
   * Advanced, capability-gated limits. Omitted means 0 (unsupported), so
   * existing providers keep their behaviour without declaring these.
   */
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
}

/** Provider ids the registry knows about; adapters add themselves here. */
export const VIDEO_GEN_PROVIDER_IDS = [
  'seedance',
  'kling-video',
  'veo',
  'minimax-video',
  'higgsfield',
  'happywan',
  'pixverse',
  'runway',
] as const

/** Reference frame passed to adapters as raw bytes (service-resolved). */
export interface VideoGenFrameRef {
  mimeType: string
  data: Buffer
}

/** Reference video passed to adapters as a URL, raw bytes, or both. */
export interface VideoGenVideoRef {
  assetId?: string
  url?: string
  mimeType?: string
  data?: Buffer
  label?: string
  role: 'feature' | 'edit'
}

/** Canonical service-level request. Adapters map it to provider vocabulary. */
export interface VideoGenRequest {
  model?: string
  idempotencyKey?: string
  prompt: string
  mode: VideoGenMode
  /** Aspect ratio string like '16:9'; adapters snap to their own enum. */
  aspectRatio: string
  durationSec: number
  resolution: VideoGenResolution
  firstFrame?: VideoGenFrameRef
  lastFrame?: VideoGenFrameRef
  seed?: number
  options: {
    watermark?: boolean
    audio?: boolean
    cameraFixed?: boolean
    negativePrompt?: string
    enhancePrompt?: boolean
  }
  /**
   * Absolute URLs for first/last frames (built by the service from
   * VIDEO_GEN_PUBLIC_BASE_URL / IMAGE_GEN_PUBLIC_BASE_URL), in the order
   * [firstFrame?, lastFrame?]. URL-only frame providers (MiniMax, Seedance)
   * read these and must throw PROVIDER_ERROR when frames exist but URLs are
   * absent.
   */
  frameUrls?: { first?: string; last?: string }
  /** True when the caller supplied aspectRatio; adapters may prefer 'adaptive'. */
  aspectRatioExplicit?: boolean
  /** Ordered keyframes (first … last); keyframeUrls is parallel. */
  keyframes?: VideoGenFrameRef[]
  keyframeUrls?: string[]
  /** Reference images for Omni-style providers; labels are prompt hints. */
  referenceImages?: VideoGenFrameRef[]
  referenceImageUrls?: string[]
  referenceImageLabels?: string[]
  /** Purpose/scope parallel to reference images (Agent- or template-derived). */
  referenceImageUsages?: { purpose: string; scope: string; kind?: 'style' | 'storyboard' }[]
  /** feature_video / base_video references (URL and/or raw bytes). */
  referenceVideos?: VideoGenVideoRef[]
  /** Reference audio (Seedance 2.5); URL and/or raw bytes. */
  referenceAudios?: { assetId?: string; url?: string; mimeType?: string; data?: Buffer; label?: string }[]
  /** Video task intent; adapters map it to their own task-type switches. */
  videoOperation?: VideoGenOperation
  /** Provider-managed subjects (Kling element ids). */
  subjects?: { id: string; label?: string; purpose?: string; scope?: string }[]
  /** Provider-managed voices (Kling voice ids). */
  voices?: { id: string; label?: string }[]
  /**
   * Optional deterministic prompt compilation result. Adapters that support a
   * compiler use the pre-assigned reference ids instead of renumbering.
   */
  compiled?: VideoGenCompiledPrompt
}

export type VideoGenCompiledPrompt = {
  prompt: string
  elements: { index: number; id: string; label: string; purpose: string; scope: string }[]
  images: { index: number; id: string; label: string; purpose: string; scope: string }[]
  videos: { index: number; id: string; label: string; role: 'feature' | 'edit' }[]
  voices: { slot: string; id: string; label: string }[]
  audios?: { index: number; label: string }[]
}

export interface GeneratedVideo {
  data: Buffer
  mimeType: string
  durationMs?: number
}

export type VideoGenResult =
  | { kind: 'pending'; providerTaskId: string }
  | { kind: 'completed'; videos: GeneratedVideo[] }

export type VideoGenOperation = 'generate' | 'edit' | 'extend'
export const VIDEO_GEN_OPERATIONS: VideoGenOperation[] = ['generate', 'edit', 'extend']

export type VideoGenResourceKind = 'subject' | 'voice'
export type VideoGenResourceStatus = 'queued' | 'processing' | 'succeeded' | 'failed'

export interface VideoGenSubjectInput {
  name: string
  description: string
  imageUrls?: { frontal: string; refer: string[] }
  videoUrl?: string
  voiceId?: string
}

export interface VideoGenVoiceInput {
  name: string
  audioUrl: string
}

export interface VideoGenPresetVoice {
  id: string
  name: string
  previewUrl?: string
  /** Kling: "kling" for the official library, creator ids for user voices. */
  ownedBy?: string
}

export interface VideoGenPresetVoicePage {
  voices: VideoGenPresetVoice[]
  total?: number
}

export type VideoGenResourceCheck = {
  status: VideoGenResourceStatus
  externalId?: string
  message?: string
}

/** Optional per-provider subject/voice lifecycle (Kling elements/voices). */
export interface VideoGenResourceProvider {
  listPresetVoices?(input: { pageNum: number; pageSize: number }): Promise<VideoGenPresetVoicePage>
  downloadPresetVoice?(previewUrl: string): Promise<{ data: Buffer; mimeType: string }>
  createSubject(input: VideoGenSubjectInput): Promise<{ providerTaskId: string }>
  checkSubject(providerTaskId: string): Promise<VideoGenResourceCheck>
  createVoice(input: VideoGenVoiceInput): Promise<{ providerTaskId: string }>
  checkVoice(providerTaskId: string): Promise<VideoGenResourceCheck>
  deleteResource?(kind: VideoGenResourceKind, externalId: string): Promise<void>
}

export interface VideoGenProvider {
  id: string // one of VIDEO_GEN_PROVIDER_IDS
  models?: readonly { id: string; label: string }[]
  modelAliases?: Readonly<Record<string, string>>
  referencePublisher?: MediaPublisher
  /** Provider 默认模型 ID,供拍摄界面展示 Standard 的实际模型。 */
  defaultModel?: string
  proModel?: string
  /**
   * 不可逆的配置指纹(区域/端点 + 凭据派生值)。主体注册用它识别换 Key
   * 或换区域后失效的历史主体;缺失时按 provider.id 视为稳定配置。
   */
  configHash?: string
  capabilities: VideoGenCapabilities
  /** Model-specific limits (e.g. Seedance 2.5 vs 2.5 flash). */
  capabilitiesFor?(model?: string): VideoGenCapabilities
  /** Pure prompt compilation (reference numbering + legend), when supported. */
  compilePrompt?(request: VideoGenRequest): VideoGenCompiledPrompt
  /** Submit a generation; all v1 providers are async and resolve 'pending'. */
  generate(request: VideoGenRequest): Promise<VideoGenResult>
  /** Poll one submitted task once; downloads result URLs on success. */
  checkTask(providerTaskId: string): Promise<VideoGenResult>
  /** Subject/voice management, when the provider exposes it. */
  resources?: VideoGenResourceProvider
}
