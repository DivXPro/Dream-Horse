export const HIGGSFIELD_SEEDANCE_DRAFT_MODEL = 'seedance-2.5-draft'

export const HIGGSFIELD_VIDEO_MODELS = [
  { id: 'seedance-2.5', label: 'Seedance 2.5' },
  { id: HIGGSFIELD_SEEDANCE_DRAFT_MODEL, label: 'Seedance 2.5 Draft' },
  { id: 'kling-4.0', label: 'Kling 4.0' },
  { id: 'minimax-h3-highspeed', label: 'MiniMax H3 Highspeed' },
  { id: 'minimax-h3-lite', label: 'MiniMax H3 Lite' },
] as const

export const HIGGSFIELD_IMAGE_MODELS = [
  { id: 'seedream-5.0-pro', label: 'Seedream 5.0 Pro' },
] as const

export function enabledModelCatalog<T extends { id: string }>(
  catalog: readonly T[],
  disabled: readonly string[],
  preferred?: string,
): { models: T[]; defaultModel: T['id'] | undefined } {
  const models = catalog.filter(({ id }) => !disabled.includes(id))
  return { models, defaultModel: (models.find(({ id }) => id === preferred) ?? models[0])?.id }
}
