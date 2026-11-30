import type { VideoGenProvider } from './types.js'

export const KLING_VIDEO_MODELS = [
  { id: 'kling-4.0-flash', label: 'Kling 4.0 Flash' },
  { id: 'kling-4.0', label: 'Kling 4.0' },
] as const

export const SEEDANCE_VIDEO_MODELS = [
  { id: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5' },
  { id: 'doubao-seedance-2-5-flash-261115', label: 'Seedance 2.5 Flash' },
] as const

export const LIBTV_VIDEO_MODELS = [
  { id: 'star-video2.5', label: 'Seedance 2.5' },
  { id: 'kling-v4', label: 'Kling 4.0' },
  { id: 'magi-2', label: 'MAGI-2' },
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
  if (typeof explicitModel === 'string') return explicitModel
  if (productionLevel === 'ultra') {
    const pro = provider.models
      ? provider.proModel
      : proModelForProvider(provider.id)
    if (pro) return pro
  }
  return provider.models ? provider.defaultModel : undefined
}
