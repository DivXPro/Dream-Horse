import { createVideoGenComposerFromEnv, type PromptComposer } from './compose.js'
import { extractLastFrame, type PreviewFrameExtractor } from './frames.js'
import { higgsfieldClientFromEnv } from '../higgsfield/client.js'
import { LibTVClient } from '../libtv/client.js'
import { libtvAccessTokenFromEnv } from '../libtv/oauth.js'
import { createLibTVMediaPublisher } from '../libtv/publisher.js'
import {
  createOrderedMediaPublisher,
  type MediaPublisher,
} from '../storage/media-publisher.js'
import { createHiggsfieldVideoProvider } from './providers/higgsfield.js'
import { createKlingVideoProvider } from './providers/kling.js'
import { createLibTVVideoProvider } from './providers/libtv.js'
import { createMiniMaxVideoProvider } from './providers/minimax.js'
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
 *   VIDEO_GEN_DEFAULT_PROVIDER = seedance | kling-video | veo | minimax-video | higgsfield | libtv
 *   VIDEO_GEN_PUBLIC_BASE_URL  = public address of this server for URL-only
 *                                frame providers (falls back to
 *                                IMAGE_GEN_PUBLIC_BASE_URL)
 *   ARK_API_KEY        (+ ARK_BASE_URL)           — 火山方舟 Seedance 2.5
 *   KLING_API_KEY      (+ KLING_VIDEO_BASE_URL)   — 官方 Kling 4.0
 *                                                  (默认 api-beijing；
 *                                                   海外用 api-singapore)
 *   KLING_VOICE_PREVIEW_HOSTS — 可选,逗号分隔的试听音频 CDN 白名单;
 *                                                  设置后只允许 Kling 域名和这些域名
 *   GOOGLE_API_KEY     (+ GOOGLE_VIDEO_BASE_URL)  — Gemini API (Veo 3.1)
 *   MINIMAX_API_KEY    (+ MINIMAX_BASE_URL)       — MiniMax Hailuo H3
 *   HF_CREDENTIALS    (+ HF_API_BASE, HF_VIDEO_MODEL) — Higgsfield
 *   VIDEO_GEN_HIGGSFIELD_UPLOADS = 1 — fall back to Higgsfield when LibTV
 *                                      cannot publish a required public URL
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
  if (env['GOOGLE_API_KEY']) {
    providers.set('veo', createVeoProvider({
      apiKey: env['GOOGLE_API_KEY'],
      ...(env['GOOGLE_VIDEO_BASE_URL'] ? { baseUrl: env['GOOGLE_VIDEO_BASE_URL'] } : {}),
    }))
  }
  if (env['MINIMAX_API_KEY']) {
    providers.set('minimax-video', createMiniMaxVideoProvider({
      apiKey: env['MINIMAX_API_KEY'],
      ...(env['MINIMAX_BASE_URL'] ? { baseUrl: env['MINIMAX_BASE_URL'] } : {}),
    }))
  }

  const higgsfield = higgsfieldClientFromEnv(env)
  const higgsfieldVideo = higgsfield &&
    createHiggsfieldVideoProvider(higgsfield, options?.disabledModels ?? [], env['HF_VIDEO_MODEL'])
  if (higgsfieldVideo) providers.set(higgsfieldVideo.id, higgsfieldVideo)

  const libtvToken = libtvAccessTokenFromEnv(env)
  const libtvProject = env['LIBTV_PROJECT_ID']?.trim()
  const libtv = libtvToken ? new LibTVClient({ accessToken: libtvToken }) : undefined
  if (libtv && libtvProject) {
    providers.set('libtv', createLibTVVideoProvider(libtv, libtvProject))
  }

  const publishers: MediaPublisher[] = []
  if (libtv) publishers.push(createLibTVMediaPublisher(libtv, libtvProject))
  if (env['VIDEO_GEN_HIGGSFIELD_UPLOADS'] === '1' && higgsfield) publishers.push(higgsfield)
  const referencePublisher = options?.referencePublisher === undefined
    ? createOrderedMediaPublisher(...publishers)
    : options.referencePublisher
  const publicBaseUrl = env['VIDEO_GEN_PUBLIC_BASE_URL'] ?? env['IMAGE_GEN_PUBLIC_BASE_URL']
  const transport = {
    ...(publicBaseUrl ? { publicBaseUrl } : {}),
    ...(referencePublisher ? { referencePublisher } : {}),
  }

  const defaultProvider = env['VIDEO_GEN_DEFAULT_PROVIDER']
  if (defaultProvider !== undefined && defaultProvider !== '') {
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
