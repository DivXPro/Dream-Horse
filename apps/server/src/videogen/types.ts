export type VideoGenMode = 'text_to_video' | 'image_to_video'

/** Canonical resolution vocabulary; adapters map to provider-specific enums. */
export type VideoGenResolution = '480p' | '720p' | '1080p' | '4k'

export interface VideoGenCapabilities {
  modes: VideoGenMode[]
  /** Aspect-ratio strings accepted by the provider, e.g. ['16:9','9:16']. */
  aspectRatios: string[]
  /** Inclusive [min,max] duration in seconds. */
  durationRange: [number, number]
  /** Canonical resolutions the provider can emit. */
  resolutions: VideoGenResolution[]
  /** Max reference frames accepted (0 = text-to-video only). */
  maxFrames: 0 | 1 | 2
  /** Whether frames travel as raw bytes (base64) or public URLs. */
  frameInput: 'bytes' | 'url'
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
  }
  execution: 'async'
}

/** Reference frame passed to adapters as raw bytes (service-resolved). */
export interface VideoGenFrameRef {
  mimeType: string
  data: Buffer
}

/** Canonical service-level request. Adapters map it to provider vocabulary. */
export interface VideoGenRequest {
  model?: string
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
   * [firstFrame?, lastFrame?]. URL-only providers (Kling, MiniMax, Seedance)
   * read these and must throw PROVIDER_ERROR when frames exist but URLs are
   * absent.
   */
  frameUrls?: { first?: string; last?: string }
}

export interface GeneratedVideo {
  data: Buffer
  mimeType: string
  durationMs?: number
}

export type VideoGenResult =
  | { kind: 'pending'; providerTaskId: string }
  | { kind: 'completed'; videos: GeneratedVideo[] }

export interface VideoGenProvider {
  id: string // 'seedance' | 'kling-video' | 'veo' | 'minimax-video'
  capabilities: VideoGenCapabilities
  /** Submit a generation; all v1 providers are async and resolve 'pending'. */
  generate(request: VideoGenRequest): Promise<VideoGenResult>
  /** Poll one submitted task once; downloads result URLs on success. */
  checkTask(providerTaskId: string): Promise<VideoGenResult>
}
