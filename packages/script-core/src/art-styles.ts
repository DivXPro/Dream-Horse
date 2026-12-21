import seeds from './art-styles.json' with { type: 'json' }

export const ART_STYLE_PROMPT_LIMIT = 600

export type ArtStyle = {
  id: string
  name: string
  description: string
  film: string
  imagePrompt: string
  videoPrompt: string
  referenceImage: string | null
  archived: boolean
}

export type ArtStyleInput = Omit<ArtStyle, 'id' | 'archived'>
export type ArtStylePatch = {
  [K in keyof Omit<ArtStyle, 'id'>]?: Omit<ArtStyle, 'id'>[K] | undefined
}

const seedsById = new Map(seeds.map((seed) => [seed.id, seed]))

export const BUILT_IN_ART_STYLES: readonly ArtStyle[] = seeds.map((seed) => ({
  id: seed.id,
  name: seed.names['zh-CN'],
  description: seed.description,
  film: seed.film,
  imagePrompt: seed.imagePrompt,
  videoPrompt: seed.videoPrompt,
  referenceImage: `production/styles/${seed.id}.webp`,
  archived: false,
}))

export function findArtStyle(styles: readonly ArtStyle[], value: string | undefined): ArtStyle | undefined {
  if (!value) return undefined
  const exact = styles.find(({ id }) => id === value)
  if (exact) return exact
  const seed = seeds.find(({ names }) => Object.values(names).includes(value))
  return seed && styles.find(({ id }) => id === seed.id)
}

export function artStyleDisplayName(style: ArtStyle, language: string | undefined): string {
  const seed = seedsById.get(style.id)
  if (!seed || style.name !== seed.names['zh-CN']) return style.name
  const names: Record<string, string> = seed.names
  return names[language ?? 'zh-CN'] ?? names.en ?? style.name
}

export function artStylePrompt(style: ArtStyle, medium: 'image' | 'video', language: string): string {
  const seed = seedsById.get(style.id)
  const prompt = medium === 'image' ? style.imagePrompt : style.videoPrompt
  const original = medium === 'image' ? seed?.imagePrompt : seed?.videoPrompt
  const english = medium === 'image' ? seed?.imageEn : seed?.videoEn
  return language !== 'zh-CN' && prompt === original && english ? english : prompt
}
