import type { CharacterId, InlineMention } from './schema.js'

export type MentionMarkerParse = {
  /** Plain text with every `@名字` marker stripped (mentions are zero-width atoms). */
  text: string
  mentions: InlineMention[]
  /** Names after `@` that matched no dictionary character (先建后用 violations). */
  unknownNames: string[]
}

/** Characters that terminate a name scan after an unmatched `@`. */
const NAME_BOUNDARY = /[\s@,。、,;:!?“”‘’'"()《》〈〉…—·]/

/**
 * Parse `@真名` markers in a shot description into zero-width inline mentions:
 * each matched marker is removed from the text and recorded as
 * `{ characterId, index }` at the UTF-16 offset where it stood (renderers show
 * the character name at that position). Matching is longest-name-first so
 * overlapping names (「老周」 vs 「老周头」) resolve greedily. Unmatched `@名字`
 * runs are kept literal in the text and reported in `unknownNames` — callers
 * (agent tools) reject those to enforce 先建后用.
 */
export function parseMentionMarkers(
  description: string,
  characters: readonly { id: CharacterId; name: string }[],
): MentionMarkerParse {
  const byNameLength = [...characters].sort((a, b) => b.name.length - a.name.length)
  let text = ''
  const mentions: InlineMention[] = []
  const unknownNames: string[] = []
  let cursor = 0
  while (cursor < description.length) {
    const at = description.indexOf('@', cursor)
    if (at === -1) {
      text += description.slice(cursor)
      break
    }
    text += description.slice(cursor, at)
    const matched = byNameLength.find((c) => c.name.length > 0 && description.startsWith(c.name, at + 1))
    if (matched) {
      mentions.push({ characterId: matched.id, index: text.length })
      cursor = at + 1 + matched.name.length
      continue
    }
    const rest = description.slice(at + 1)
    const boundary = rest.search(NAME_BOUNDARY)
    const name = boundary === -1 ? rest : rest.slice(0, boundary)
    if (name.length > 0) unknownNames.push(name)
    text += '@'
    cursor = at + 1
  }
  return { text, mentions, unknownNames }
}
