import { UNKNOWN_CHARACTER_NAME } from './character-name.js'
import type { EntityDictionary } from './entity-dictionary.js'
import type { InlineMention } from './schema.js'

/**
 * 把零宽 mention 按偏移插回纯文本,得到带实体名的展示文本。
 *
 * - 人物名始终经 `EntityDictionary` 解析;查不到时按 `missingCharacter`
 *   渲染「未知角色」(默认)或空串(`'skip'`)。
 * - 道具名优先取字典里的最新名;道具已删除或字典缺失时回退到 mention
 *   里存的 `name` 快照,保证文本始终可读。
 *
 * `mentions` 无需有序——内部按 `index` 排序;索引按写入侧的约定夹紧到
 * `[0, text.length]`。
 */
export function resolveInlineMentionText(
  text: string,
  mentions: readonly InlineMention[] | undefined,
  dictionary: EntityDictionary | undefined,
  options?: { missingCharacter?: 'unknown' | 'skip' },
): string {
  if (!mentions || mentions.length === 0) return text
  const missingCharacter = options?.missingCharacter ?? 'unknown'
  let out = ''
  let cursor = 0
  const sorted = [...mentions].sort((a, b) => a.index - b.index)
  for (const mention of sorted) {
    const index = Math.min(Math.max(mention.index, 0), text.length)
    out += text.slice(cursor, index)
    if ('characterId' in mention) {
      const name = dictionary?.getCharacter(mention.characterId)?.name
      if (name !== undefined) {
        out += name
      } else if (missingCharacter === 'unknown') {
        out += UNKNOWN_CHARACTER_NAME
      }
      // 'skip': 什么都不插,原子零宽即空串。
    } else {
      out += dictionary?.getProp(mention.propId)?.name ?? mention.name
    }
    cursor = index
  }
  out += text.slice(cursor)
  return out
}
