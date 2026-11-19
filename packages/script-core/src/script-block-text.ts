import { resolveCharacterName } from './character-name.js'
import { resolveInlineMentionText } from './inline-mentions.js'
import type { EntityDictionary } from './entity-dictionary.js'
import type { ScriptNode } from './schema.js'

/**
 * 剧本块展示文本的唯一口径:链接了角色的 characterCue 走字典里的最新名字,
 * 其余块(含未链接的 cue)保留自身文本——绝不把 cue 的旧文本当作名字。
 * `!= null` 同时兜住缺字段的旧文档/脏数据,与未链接同样回退到块文本。
 */
export function displayBlockText(block: ScriptNode, dictionary: EntityDictionary): string {
  if (block.type === 'characterCue' && block.characterId != null) {
    return resolveCharacterName(dictionary, block.characterId)
  }
  return resolveInlineMentionText(
    block.text,
    'mentions' in block ? block.mentions : undefined,
    dictionary,
  )
}
