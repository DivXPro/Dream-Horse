import type { EntityDictionary } from './entity-dictionary.js'
import type { CharacterId } from './schema.js'

export const UNKNOWN_CHARACTER_NAME = '未知角色'

/**
 * 人物名的唯一解析口径:实体字典是链接人物名的唯一事实来源。
 * 链接了 characterId 却查不到(已删除/同步缺失)时返回 `未知角色`,
 * 绝不回退到块里存的旧文本。
 */
export function resolveCharacterName(
  dictionary: EntityDictionary | undefined,
  characterId: CharacterId,
): string {
  return dictionary?.getCharacter(characterId)?.name ?? UNKNOWN_CHARACTER_NAME
}
