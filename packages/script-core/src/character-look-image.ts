import { z } from 'zod'
import { DRAMA_CONTENT_LANGUAGES } from './language.js'

export const characterLookImageKinds = ['styling', 'three_view'] as const

export const characterLookImageCommand = z.object({
  characterId: z.string().min(1).max(100),
  kind: z.enum(characterLookImageKinds),
  contentLanguage: z.enum(DRAMA_CONTENT_LANGUAGES).optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
}).strict()

export type CharacterLookImageCommand = z.infer<typeof characterLookImageCommand>

/** Both look images share the job history and progress indicator on a character card. */
export function characterLookJobRefId(characterId: string): string {
  return `${characterId}:styling`
}
