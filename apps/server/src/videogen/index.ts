import { createKlingVideoProvider } from './providers/kling.js'
import { createMiniMaxVideoProvider } from './providers/minimax.js'
import { createSeedanceVideoProvider } from './providers/seedance.js'
import { createVeoProvider } from './providers/veo.js'
import type { VideoGenProvider } from './types.js'

export type VideoGenEnvConfig = {
  /** Configured providers keyed by id, in deterministic order. */
  providers: Map<string, VideoGenProvider>
  defaultProvider?: string
  /** Public base URL of this server; needed by URL-only frame providers. */
  publicBaseUrl?: string
}

/**
 * Enable video-gen providers from env. API keys are shared with the image-gen
 * providers (ARK/DASHSCOPE/GOOGLE/MINIMAX) — no new secrets. A provider
 * appears only when its key is set; the server boots fine with none
 * configured (routes then reply PROVIDER_NOT_CONFIGURED).
 *
 *   VIDEO_GEN_DEFAULT_PROVIDER = seedance | kling-video | veo | minimax-video
 *   VIDEO_GEN_PUBLIC_BASE_URL  = public address of this server for URL-only
 *                                frame providers (falls back to
 *                                IMAGE_GEN_PUBLIC_BASE_URL)
 *   ARK_API_KEY        (+ ARK_BASE_URL)         — 火山方舟 Seedance
 *   DASHSCOPE_API_KEY  (+ DASHSCOPE_BASE_URL)   — 可灵 via 阿里云百炼
 *   GOOGLE_API_KEY     (+ GOOGLE_VIDEO_BASE_URL) — Gemini API (Veo 3.1)
 *   MINIMAX_API_KEY    (+ MINIMAX_BASE_URL)     — MiniMax Hailuo H3
 */
export function createVideoGenProvidersFromEnv(
  env: Record<string, string | undefined>,
): VideoGenEnvConfig {
  const providers = new Map<string, VideoGenProvider>()

  if (env['ARK_API_KEY']) {
    providers.set('seedance', createSeedanceVideoProvider({
      apiKey: env['ARK_API_KEY'],
      ...(env['ARK_BASE_URL'] ? { baseUrl: env['ARK_BASE_URL'] } : {}),
    }))
  }
  if (env['DASHSCOPE_API_KEY']) {
    providers.set('kling-video', createKlingVideoProvider({
      apiKey: env['DASHSCOPE_API_KEY'],
      ...(env['DASHSCOPE_BASE_URL'] ? { baseUrl: env['DASHSCOPE_BASE_URL'] } : {}),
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

  const publicBaseUrl = env['VIDEO_GEN_PUBLIC_BASE_URL'] ?? env['IMAGE_GEN_PUBLIC_BASE_URL']

  const defaultProvider = env['VIDEO_GEN_DEFAULT_PROVIDER']
  if (defaultProvider !== undefined && defaultProvider !== '') {
    if (!providers.has(defaultProvider)) {
      throw new Error(
        `VIDEO_GEN_DEFAULT_PROVIDER "${defaultProvider}" has no API key configured (or is not a known provider)`,
      )
    }
    return { providers, defaultProvider, ...(publicBaseUrl ? { publicBaseUrl } : {}) }
  }
  const first = providers.keys().next().value
  return {
    providers,
    ...(first ? { defaultProvider: first } : {}),
    ...(publicBaseUrl ? { publicBaseUrl } : {}),
  }
}
