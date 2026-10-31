import { createGoogleImageProvider } from './providers/imagen.js'
import { createKlingProvider } from './providers/kling.js'
import { createMiniMaxProvider } from './providers/minimax.js'
import { createOpenAIImageProvider } from './providers/openai.js'
import { createSeedreamProvider } from './providers/seedream.js'
import type { ImageGenProvider } from './types.js'

export type ImageGenEnvConfig = {
  /** Configured providers keyed by id, in deterministic order. */
  providers: Map<string, ImageGenProvider>
  defaultProvider?: string
  /** Public base URL of this server; needed by URL-only providers (Kling). */
  publicBaseUrl?: string
}

/**
 * Enable image-gen providers from env. A provider appears only when its API
 * key is set — the server boots fine with none configured (routes then reply
 * PROVIDER_NOT_CONFIGURED).
 *
 *   IMAGE_GEN_DEFAULT_PROVIDER = openai | seedream | imagen | kling | minimax
 *   IMAGE_GEN_PUBLIC_BASE_URL  = public address of this server (Kling i2i)
 *   OPENAI_API_KEY     (+ OPENAI_BASE_URL)
 *   ARK_API_KEY        (+ ARK_BASE_URL)         — 火山方舟 Seedream
 *   GOOGLE_API_KEY     (+ GOOGLE_IMAGE_BASE_URL) — Gemini Interactions API
 *   KLING_API_KEY      (+ KLING_IMAGE_BASE_URL)  — 可灵官方图片 API
 *   MINIMAX_API_KEY    (+ MINIMAX_BASE_URL)
 */
export function createImageGenProvidersFromEnv(
  env: Record<string, string | undefined>,
): ImageGenEnvConfig {
  const providers = new Map<string, ImageGenProvider>()

  if (env['OPENAI_API_KEY']) {
    providers.set('openai', createOpenAIImageProvider({
      apiKey: env['OPENAI_API_KEY'],
      ...(env['OPENAI_BASE_URL'] ? { baseUrl: env['OPENAI_BASE_URL'] } : {}),
      ...(env['OPENAI_IMAGE_MODEL'] ? { defaultModel: env['OPENAI_IMAGE_MODEL'] } : {}),
    }))
  }
  if (env['ARK_API_KEY']) {
    providers.set('seedream', createSeedreamProvider({
      apiKey: env['ARK_API_KEY'],
      ...(env['ARK_BASE_URL'] ? { baseUrl: env['ARK_BASE_URL'] } : {}),
    }))
  }
  if (env['GOOGLE_API_KEY']) {
    providers.set('imagen', createGoogleImageProvider({
      apiKey: env['GOOGLE_API_KEY'],
      ...(env['GOOGLE_IMAGE_BASE_URL'] ? { baseUrl: env['GOOGLE_IMAGE_BASE_URL'] } : {}),
    }))
  }
  const klingImageBase = env['KLING_IMAGE_BASE_URL'] ?? env['KLING_VIDEO_BASE_URL']
  if (env['KLING_API_KEY']) {
    providers.set('kling', createKlingProvider({
      apiKey: env['KLING_API_KEY'],
      ...(klingImageBase ? { baseUrl: klingImageBase } : {}),
      ...(env['KLING_IMAGE_MODEL'] ? { defaultModel: env['KLING_IMAGE_MODEL'] } : {}),
    }))
  }
  if (env['MINIMAX_API_KEY']) {
    providers.set('minimax', createMiniMaxProvider({
      apiKey: env['MINIMAX_API_KEY'],
      ...(env['MINIMAX_BASE_URL'] ? { baseUrl: env['MINIMAX_BASE_URL'] } : {}),
    }))
  }

  const defaultProvider = env['IMAGE_GEN_DEFAULT_PROVIDER']
  if (defaultProvider !== undefined && defaultProvider !== '') {
    if (!providers.has(defaultProvider)) {
      throw new Error(
        `IMAGE_GEN_DEFAULT_PROVIDER "${defaultProvider}" has no API key configured (or is not a known provider)`,
      )
    }
    return {
      providers,
      defaultProvider,
      ...(env['IMAGE_GEN_PUBLIC_BASE_URL'] ? { publicBaseUrl: env['IMAGE_GEN_PUBLIC_BASE_URL'] } : {}),
    }
  }
  const first = providers.keys().next().value
  return {
    providers,
    ...(first ? { defaultProvider: first } : {}),
    ...(env['IMAGE_GEN_PUBLIC_BASE_URL'] ? { publicBaseUrl: env['IMAGE_GEN_PUBLIC_BASE_URL'] } : {}),
  }
}
