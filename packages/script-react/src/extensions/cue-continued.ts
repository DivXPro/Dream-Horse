import type { Node as PMNode } from '@tiptap/pm/model'

/**
 * Blocks that belong to a speech run: walking back over them keeps looking
 * for the previous speaker (dialogue/parenthetical are the previous speech
 * itself; an action beat between two cues does not interrupt the character).
 */
const SPEECH_RUN_TYPES = new Set(['action', 'dialogue', 'parenthetical'])

/** Stable identity of a cue: the dictionary id when linked, else its raw text. */
function cueIdentity(node: PMNode): string | null {
  const characterId = node.attrs.characterId as string | null
  if (characterId) return `id:${characterId}`
  const text = node.textContent.trim()
  return text ? `text:${text}` : null
}

/**
 * Whether the character cue at `pos` continues the same character's speech
 * (screenplay "(CONT'D)" / asian "（续）"): the previous cue above it belongs
 * to the same character with only speech-run blocks in between. A scene
 * heading, transition or note — or a different character — breaks the run.
 */
export function isContinuedCue(doc: PMNode, pos: number): boolean {
  const children: { pos: number; node: PMNode }[] = []
  doc.forEach((node, offset) => children.push({ pos: offset, node }))
  const index = children.findIndex((child) => child.pos === pos)
  if (index <= 0) return false
  const self = children[index]!.node
  if (self.type.name !== 'characterCue') return false
  const selfId = cueIdentity(self)
  if (!selfId) return false
  for (let i = index - 1; i >= 0; i -= 1) {
    const node = children[i]!.node
    if (SPEECH_RUN_TYPES.has(node.type.name)) continue
    if (node.type.name === 'characterCue') return cueIdentity(node) === selfId
    return false
  }
  return false
}
