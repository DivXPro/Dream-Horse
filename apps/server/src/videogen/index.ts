import { createVideoGenComposerFromEnv, type PromptComposer } from './compose.js'
import { extractLastFrame, type PreviewFrameExtractor } from './frames.js'
import { higgsfieldClientFromEnv } from '../higgsfield/client.js'
import {
  createOrderedMediaPublisher,
  type MediaPublisher,
} from '../storage/media-publisher.js'
import { createHiggsfieldVideoProvider } from './providers/higgsfield.js'
import { createHappyWanProvider } from './providers/happywan.js'
import { createKlingVideoProvider } from './providers/kling.js'
import { createMiniMaxVideoProvider } from './providers/minimax.js'
import { createPixVerseProvider } from './providers/pixverse.js'
import { createRunwayProvider } from './providers/runway.js'
import { createSeedanceVideoProvider } from './providers/seedance.js'
import { createVeoProvider } from './providers/veo.js'
import type { VideoGenMediaProbe } from './media.js'
import type { VideoGenProvider } from './types.js'

export type VideoGenEnvConfig = {
  /** Configured providers keyed by id, in deterministic order. */
  providers: Map<string, VideoGenProvider>
  jobProviders?: Map<string, VideoGenProvider>
  defaultProvider?: string
  /** Public base URL of this server; needed by URL-only frame providers. */
  publicBaseUrl?: string
  referencePublisher?: MediaPublisher
  /**
   * Prompt-composition agent layer: when a job carries a structured `brief`,
   * the composer synthesizes the final prompt from it (template default;
   * MiniMax chat when its key is configured). Hand-built configs may omit it
   * — the service then falls back to the template composer.
   */
  composer?: PromptComposer
  /**
   * 尾帧接力: extracts the last frame of a finished video (env-built configs
   * default to ffmpeg via {@link extractLastFrame}; the service falls back to
   * the same when omitted). Injectable so tests never spawn ffmpeg.
   */
  frameExtractor?: (video: Buffer) => Promise<Buffer | null>
  previewFrameExtractor?: PreviewFrameExtractor
  /** Metadata probe for reference media capability checks; defaults to ffprobe. */
  mediaProbe?: VideoGenMediaProbe
}

/**
 * Enable video-gen providers from env. Each provider appears only when its
 * key is set; the server boots fine with none configured (routes then reply
 * PROVIDER_NOT_CONFIGURED). Keys are per-vendor, not shared with image-gen:
 * Kling 4.0 uses the official Kling API key, not the 百炼 key.
 *
 *   VIDEO_GEN_DEFAULT_PROVIDER = seedance | kling-video | veo | minimax-video | higgsfield |
 *                                happywan | pixverse | runway
 *   VIDEO_GEN_PUBLIC_BASE_URL  = public address of this server for URL-only
 *                                frame providers (falls back to
 *                                IMAGE_GEN_PUBLIC_BASE_URL)
 *   ARK_API_KEY        (+ ARK_BASE_URL)           — 火山方舟 Seedance 2.5
 *   KLING_API_KEY      (+ KLING_VIDEO_BASE_URL)   — 官方 Kling 4.0
 *                                                  (默认 api-beijing；
 *                                                   海外用 api-singapore)
 *   KLING_VOICE_PREVIEW_HOSTS — 可选,逗号分隔的试听音频 CDN 白名单;
 *                                                  设置后只允许 Kling 域名和这些域名
 *   GOOGLE_API_KEY     (+ GOOGLE_VIDEO_BASE_URL)  — Gemini API (Gemini Omni)
 *   MINIMAX_API_KEY    (+ MINIMAX_BASE_URL)       — MiniMax Hailuo H3
 *   HF_CREDENTIALS    (+ HF_API_BASE, HF_VIDEO_MODEL) — Higgsfield
 *   DASHSCOPE_API_KEY  (+ HAPPYWAN_BASE_URL, fallback DASHSCOPE_BASE_URL)
 *                                                  — 阿里云百炼 HappyWan
 *   PIXVERSE_API_KEY   (+ PIXVERSE_BASE_URL)      — PixVerse V7
 *   RUNWAY_API_KEY     (+ RUNWAY_BASE_URL)        — Runway Dev API
 *                                                   (兼容 RUNWAYML_API_SECRET)
 *   VIDEO_GEN_HIGGSFIELD_UPLOADS = 1 — publish references with Higgsfield
 *
 * Prompt composition (the agent layer, Laper-style):
 *   VIDEO_GEN_COMPOSER = template            — force offline template
 *   MINIMAX_TEXT_MODEL = MiniMax-M2          — chat model for composition
 *   With MINIMAX_API_KEY set (and composer not forced to template), briefs
 *   are composed by MiniMax chat with automatic fallback to the template.
 */
export function createVideoGenProvidersFromEnv(
  env: Record<string, string | undefined>,
  options?: { disabledModels?: readonly string[]; referencePublisher?: MediaPublisher | null },
): VideoGenEnvConfig {
  const composer = createVideoGenComposerFromEnv(env)
  const providers = new Map<string, VideoGenProvider>()

  if (env['ARK_API_KEY']) {
    providers.set('seedance', createSeedanceVideoProvider({
      apiKey: env['ARK_API_KEY'],
      ...(env['ARK_BASE_URL'] ? { baseUrl: env['ARK_BASE_URL'] } : {}),
    }))
  }
  if (env['KLING_API_KEY']) {
    providers.set('kling-video', createKlingVideoProvider({
      apiKey: env['KLING_API_KEY'],
      ...(env['KLING_VIDEO_BASE_URL'] ? { baseUrl: env['KLING_VIDEO_BASE_URL'] } : {}),
      ...(env['KLING_VOICE_PREVIEW_HOSTS']
        ? { voicePreviewHosts: env['KLING_VOICE_PREVIEW_HOSTS'].split(',').map((host) => host.trim()).filter(Boolean) }
        : {}),
    }))
  }
  const googleApiKey = env['GOOGLE_API_KEY'] || env['GEMINI_API_KEY']
  if (googleApiKey) {
    providers.set('veo', createVeoProvider({
      apiKey: googleApiKey,
      ...(env['GOOGLE_VIDEO_BASE_URL'] ? { baseUrl: env['GOOGLE_VIDEO_BASE_URL'] } : {}),
    }))
  }
  if (env['MINIMAX_API_KEY']) {
    providers.set('minimax-video', createMiniMaxVideoProvider({
      apiKey: env['MINIMAX_API_KEY'],
      ...(env['MINIMAX_BASE_URL'] ? { baseUrl: env['MINIMAX_BASE_URL'] } : {}),
    }))
  }
  const happywanBase = env['HAPPYWAN_BASE_URL'] ?? env['DASHSCOPE_BASE_URL']
  if (env['DASHSCOPE_API_KEY'] && happywanBase) {
    providers.set('happywan', createHappyWanProvider({
      apiKey: env['DASHSCOPE_API_KEY'],
      baseUrl: happywanBase,
    }))
  }
  if (env['PIXVERSE_API_KEY']) {
    providers.set('pixverse', createPixVerseProvider({
      apiKey: env['PIXVERSE_API_KEY'],
      ...(env['PIXVERSE_BASE_URL'] ? { baseUrl: env['PIXVERSE_BASE_URL'] } : {}),
    }))
  }
  const runwayApiKey = env['RUNWAY_API_KEY'] ?? env['RUNWAYML_API_SECRET']
  if (runwayApiKey) {
    providers.set('runway', createRunwayProvider({
      apiKey: runwayApiKey,
      ...(env['RUNWAY_BASE_URL'] ? { baseUrl: env['RUNWAY_BASE_URL'] } : {}),
    }))
  }

  const higgsfield = higgsfieldClientFromEnv(env)
  const higgsfieldVideo = higgsfield &&
    createHiggsfieldVideoProvider(higgsfield, options?.disabledModels ?? [], env['HF_VIDEO_MODEL'])
  if (higgsfieldVideo) providers.set(higgsfieldVideo.id, higgsfieldVideo)

  const referencePublisher = options?.referencePublisher === undefined
    ? (env['VIDEO_GEN_HIGGSFIELD_UPLOADS'] === '1' && higgsfield
        ? createOrderedMediaPublisher(higgsfield) : undefined)
    : options.referencePublisher
  const publicBaseUrl = env['VIDEO_GEN_PUBLIC_BASE_URL'] ?? env['IMAGE_GEN_PUBLIC_BASE_URL']
  const transport = {
    ...(publicBaseUrl ? { publicBaseUrl } : {}),
    ...(referencePublisher ? { referencePublisher } : {}),
  }

  const defaultProvider = env['VIDEO_GEN_DEFAULT_PROVIDER']
  if (defaultProvider && defaultProvider !== 'libtv') {
    if (!providers.has(defaultProvider)) {
      throw new Error(
        `VIDEO_GEN_DEFAULT_PROVIDER "${defaultProvider}" has no API key configured (or is not a known provider)`,
      )
    }
    return { providers, defaultProvider, composer, frameExtractor: extractLastFrame, ...transport }
  }
  const first = providers.keys().next().value
  return {
    providers,
    composer,
    frameExtractor: extractLastFrame,
    ...(first ? { defaultProvider: first } : {}),
    ...transport,
  }
}
