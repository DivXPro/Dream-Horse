import { resolveCharacterName } from '@dreamloom/script-core'
import type { EntityDictionary, ScriptNode } from '@dreamloom/script-core'

/**
 * 剧本块展示文本的唯一口径:链接了人物的 characterCue 走字典里的最新名字,
 * 其余块(含未链接的 cue)保留自身文本——绝不把 cue 的旧文本当作名字。
 */
export function displayBlockText(block: ScriptNode, dictionary: EntityDictionary): string {
  return block.type === 'characterCue' && block.characterId !== null
    ? resolveCharacterName(dictionary, block.characterId)
    : block.text
}
