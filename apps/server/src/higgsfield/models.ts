export const HIGGSFIELD_SEEDANCE_DRAFT_MODEL = 'seedance-2.5-draft'

export const HIGGSFIELD_VIDEO_MODELS = [
  { id: 'seedance-2.5', label: 'Seedance 2.5' },
  { id: HIGGSFIELD_SEEDANCE_DRAFT_MODEL, label: 'Seedance 2.5 Draft' },
  { id: 'kling-4.0', label: 'Kling 4.0' },
  { id: 'minimax-h3-highspeed', label: 'MiniMax H3 Highspeed' },
  { id: 'minimax-h3-lite', label: 'MiniMax H3 Lite' },
  { id: 'kling-4.0-flash', label: 'Kling 4.0 Flash' },
  { id: 'seedance-2.0', label: 'Seedance 2.0' },
  { id: 'happy-wan', label: 'Happy Wan' },
  { id: 'happy-wan-prime', label: 'Happy Wan Prime' },
  { id: 'wan-3.0', label: 'Wan 3.0' },
  { id: 'wan-3.0-prime', label: 'Wan 3.0 Prime' },
  { id: 'cinema-studio-4.0', label: 'Cinema Studio 4.0' },
  { id: 'grok-imagine-video-1.5', label: 'Grok Imagine Video 1.5' },
  { id: 'ltx-2.5-fast', label: 'LTX 2.5 Fast' },
  { id: 'ltx-2.5-pro', label: 'LTX 2.5 Pro' },
  { id: 'pixverse-v6', label: 'PixVerse 6' },
  { id: 'happy-horse-1.1', label: 'Happy Horse 1.1' },
  { id: 'happy-horse-1.0', label: 'Happy Horse 1.0' },
  { id: 'wan-2.7', label: 'Wan 2.7' },
  { id: 'wan-2.6', label: 'Wan 2.6' },
  { id: 'kling-3.0', label: 'Kling 3.0' },
  { id: 'kling-3.0-turbo', label: 'Kling 3.0 Turbo' },
  { id: 'kling-2.6-pro', label: 'Kling 2.6 Pro' },
  { id: 'kling-2.5-turbo-standard', label: 'Kling 2.5 Turbo Standard' },
  { id: 'kling-2.5-turbo-pro', label: 'Kling 2.5 Turbo Pro' },
  { id: 'minimax-hailuo-2.3', label: 'MiniMax Hailuo 2.3 Standard' },
  { id: 'kling-o3', label: 'Kling O3' },
  { id: 'kling-o1', label: 'Kling O1 (Omni)' },
  { id: 'kling-3.0-motion-control', label: 'Kling 3.0 Motion Control' },
  { id: 'kling-2.6-motion-control', label: 'Kling 2.6 Motion Control' },
  { id: 'genjutsu', label: 'Genjutsu Motion Transfer' },
  { id: 'genjutsu-light', label: 'Genjutsu Light Motion Transfer' },
  { id: 'genjutsu-object-swap', label: 'Genjutsu Object Swap' },
  { id: 'genjutsu-light-object-swap', label: 'Genjutsu Light Object Swap' },
  { id: 'magi-2', label: 'MAGI-2' },
] as const

export const HIGGSFIELD_IMAGE_MODELS = [
  { id: 'seedream-5.0-pro', label: 'Seedream 5.0 Pro' },
  { id: 'kling-image-4.0', label: 'Kling Image 4.0' },
  { id: 'grok-imagine-image-2.0', label: 'Grok Imagine 2.0' },
  { id: 'soul-2', label: 'Soul 2' },
  { id: 'soul-standard', label: 'Soul Standard' },
  { id: 'qwen-image-3', label: 'Qwen Image 3' },
  { id: 'ideogram-4.0', label: 'Ideogram 4.0' },
  { id: 'z-image-turbo', label: 'Z-Image Turbo' },
  { id: 'recraft-4.1', label: 'Recraft 4.1' },
  { id: 'recraft-4.1-pro', label: 'Recraft 4.1 Pro' },
  { id: 'recraft-4.1-utility', label: 'Recraft 4.1 Utility' },
  { id: 'recraft-4.1-utility-pro', label: 'Recraft 4.1 Utility Pro' },
  { id: 'marketing-studio-image', label: 'Marketing Studio Image' },
  { id: 'marketing-studio-image-flare', label: 'Marketing Studio Image Flare' },
  { id: 'marketing-studio-image-sunburst', label: 'Marketing Studio Image Sunburst' },
  { id: 'ai-influencer', label: 'AI Influencer' },
] as const

export function enabledModelCatalog<T extends { id: string }>(
  catalog: readonly T[],
  disabled: readonly string[],
  preferred?: string,
): { models: T[]; defaultModel: T['id'] | undefined } {
  const models = catalog.filter(({ id }) => !disabled.includes(id))
  return { models, defaultModel: (models.find(({ id }) => id === preferred) ?? models[0])?.id }
}
