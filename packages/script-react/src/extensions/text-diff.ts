import { diffChars } from 'diff'

export type TextDiffSegment = { type: 'same' | 'insert' | 'delete'; text: string }

/** Character diff with adjacent same-kind runs merged and empty runs dropped. */
export function diffSegments(before: string, after: string): TextDiffSegment[] {
  const parts = diffChars(before, after)
  const segments: TextDiffSegment[] = []
  for (const part of parts) {
    if (part.value === '') continue
    const type: TextDiffSegment['type'] = part.added ? 'insert' : part.removed ? 'delete' : 'same'
    const last = segments.at(-1)
    if (last && last.type === type) last.text += part.value
    else segments.push({ type, text: part.value })
  }
  return segments
}

export type BlockChangeSet = {
  blockId: string
  kind: 'update' | 'insert' | 'delete'
  beforeText: string
  afterText: string
}
