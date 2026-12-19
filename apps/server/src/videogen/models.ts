import type { VideoGenProvider } from './types.js'

export const KLING_VIDEO_MODELS = [
  { id: 'kling-4.0-flash', label: 'Kling 4.0 Flash' },
  { id: 'kling-4.0', label: 'Kling 4.0' },
  { id: 'kling-4.5-preview', label: 'Kling 4.5 Preview' },
] as const

export const MINIMAX_VIDEO_MODELS = [
  { id: 'MiniMax-H3', label: 'MiniMax H3' },
  { id: 'MiniMax-H3-Highspeed', label: 'MiniMax H3 Highspeed' },
  { id: 'MiniMax-H3-Lite', label: 'MiniMax H3 Lite' },
] as const

export const GOOGLE_VIDEO_MODELS = [{ id: 'gemini-omni-1.2-flash', label: 'Gemini Omni 1.2 Flash' }] as const

export const GOOGLE_VIDEO_MODEL_ALIASES = {
  'veo-3.1-generate-preview': GOOGLE_VIDEO_MODELS[0].id,
  'veo-3.1-fast-generate-preview': GOOGLE_VIDEO_MODELS[0].id,
  'veo-3.1-lite-generate-preview': GOOGLE_VIDEO_MODELS[0].id,
}

export const SEEDANCE_BASE_MODEL = 'doubao-seedance-2-5-260628'
export const SEEDANCE_26_MODEL = 'doubao-seedance-2-6-261215'
export const SEEDANCE_DRAFT_MODEL = 'doubao-seedance-2-5-draft'

export const SEEDANCE_VIDEO_MODELS = [
  { id: SEEDANCE_BASE_MODEL, label: 'Seedance 2.5' },
  { id: SEEDANCE_26_MODEL, label: 'Seedance 2.6' },
  { id: SEEDANCE_DRAFT_MODEL, label: 'Seedance 2.5 Draft' },
  { id: 'doubao-seedance-2-5-flash-261115', label: 'Seedance 2.5 Flash' },
] as const

export const HAPPYWAN_VIDEO_MODELS = [
  { id: 'happywan', label: 'HappyWan' },
  { id: 'happywan-prime', label: 'HappyWan Prime' },
  { id: 'happywan-prime-us', label: 'HappyWan Prime US' },
] as const

export const PIXVERSE_VIDEO_MODELS = [
  { id: 'v7', label: 'PixVerse V7' },
] as const

export const RUNWAY_VIDEO_MODELS = [
  { id: 'gen4.5', label: 'Runway Gen-4.5' },
  { id: 'seedance2_5', label: 'Seedance 2.5' },
  { id: 'seedance2_5_flash', label: 'Seedance 2.5 Flash' },
  { id: 'seedance2', label: 'Seedance 2.0' },
  { id: 'seedance2_fast', label: 'Seedance 2.0 Fast' },
  { id: 'seedance2_mini', label: 'Seedance 2.0 Mini' },
  { id: 'happywan', label: 'HappyWan' },
  { id: 'happywan_prime', label: 'HappyWan Prime' },
  { id: 'kling_4_5', label: 'Kling 4.5' },
  { id: 'pixverse_v7', label: 'PixVerse V7' },
] as const

const proModels: Record<string, string | undefined> = {
  'kling-video': KLING_VIDEO_MODELS[1].id,
}

export function proModelForProvider(
  providerId: string,
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  return env[`VIDEO_GEN_ULTRA_MODEL_${providerId.toUpperCase().replaceAll('-', '_')}`] ?? proModels[providerId]
}

export function videoModel(provider: VideoGenProvider, explicitModel: unknown, productionLevel: unknown) {
  if (typeof explicitModel === 'string') {
    return provider.modelAliases && Object.hasOwn(provider.modelAliases, explicitModel)
      ? provider.modelAliases[explicitModel]
      : explicitModel
  }
  if (productionLevel === 'ultra') {
    const pro = provider.models
      ? provider.proModel
      : proModelForProvider(provider.id)
    if (pro) return pro
  }
  return provider.models ? provider.defaultModel : undefined
}
