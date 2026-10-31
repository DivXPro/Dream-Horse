export type ImageGenMode = 'text_to_image' | 'image_to_image' | 'edit'
export type SizeHandling = 'arbitrary' | 'enum-ratios' | 'tiers'
export type ImageGenQuality = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'auto'

export interface ImageGenCapabilities {
  modes: ImageGenMode[]
  sizeHandling: SizeHandling
  /** Max reference images accepted (0 = references unsupported). */
  maxReferences: number
  supports: {
    seed: boolean
    negativePrompt: boolean
    watermark: boolean
    mask: boolean
    series: boolean
  }
  execution: 'sync' | 'async'
}

/** Reference image passed to adapters as raw bytes (service-resolved). */
export interface ImageGenImageRef {
  mimeType: string
  data: Buffer
}

/** Canonical service-level request. Adapters map it to provider vocabulary. */
export interface ImageGenRequest {
  model?: string
  prompt: string
  negativePrompt?: string
  mode: ImageGenMode
  /** Target size in pixels; the adapter maps it to its own size vocabulary. */
  size: { width: number; height: number }
  references: ImageGenImageRef[]
  mask?: ImageGenImageRef
  seed?: number
  quality?: ImageGenQuality
  n: number
  options: { watermark?: boolean; enhancePrompt?: boolean; series?: boolean }
  /**
   * Absolute URLs for the same references (built by the service from
   * IMAGE_GEN_PUBLIC_BASE_URL). URL-only providers (Kling) read these and
   * must throw PROVIDER_ERROR when references exist but URLs are absent.
   */
  referenceUrls?: string[]
}

export interface GeneratedImage {
  data: Buffer
  mimeType: string
}

export type ImageGenResult =
  | { kind: 'completed'; images: GeneratedImage[] }
  | { kind: 'pending'; providerTaskId: string }

export interface ImageGenProvider {
  id: string // 'openai' | 'seedream' | 'imagen' | 'kling' | 'minimax'
  capabilities: ImageGenCapabilities
  /** Submit a generation. Sync providers resolve 'completed' inline. */
  generate(request: ImageGenRequest): Promise<ImageGenResult>
  /** Async providers only: poll one submitted task once. */
  checkTask?(providerTaskId: string): Promise<ImageGenResult>
}
