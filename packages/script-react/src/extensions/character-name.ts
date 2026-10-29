import type { CharacterId, EntityDictionary } from '@dreamloom/script-core'

export const UNKNOWN_CHARACTER_NAME = '未知角色'

export function resolveCharacterName(
  dictionary: EntityDictionary | undefined,
  characterId: CharacterId,
): string {
  return dictionary?.getCharacter(characterId)?.name ?? UNKNOWN_CHARACTER_NAME
}
