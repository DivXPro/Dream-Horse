import { composeCharacterAvatarPrompt } from '@dreamloom/script-core'
import type { Character } from '@dreamloom/script-core'

/** 形象图提示词预填:外貌描写优先,兜底名字 + 通用句式。 */
export function avatarPrompt(character: Character): string {
  return composeCharacterAvatarPrompt(character)
}
