import { describe, expect, it } from 'vitest'
import type { CharacterId, PropId } from '../src/index.js'
import {
  createMemoryEntityDictionary,
  resolveInlineMentionText,
  UNKNOWN_CHARACTER_NAME,
} from '../src/index.js'

function makeDictionary() {
  return createMemoryEntityDictionary({
    characters: {
      character_1: {
        id: 'character_1' as CharacterId,
        name: '老周',
        color: '#c0392b',
        createdAt: 0,
      },
    },
    props: {
      prop_1: {
        id: 'prop_1' as PropId,
        name: '旧怀表',
        createdAt: 0,
      },
    },
  })
}

describe('resolveInlineMentionText', () => {
  it('inserts names at their offsets regardless of mention order', () => {
    const dictionary = makeDictionary()
    const out = resolveInlineMentionText(
      '拿起并看向',
      [
        { characterId: 'character_1' as CharacterId, index: 4 },
        { propId: 'prop_1' as PropId, name: '旧怀表', index: 2 },
      ],
      dictionary,
    )
    // 拿(0)起(1)并(2)看(3)向(4): the prop atom sits at offset 2, the
    // character atom at offset 4 — atoms are zero-width, so offsets refer to
    // the base text, not the output.
    expect(out).toBe('拿起旧怀表并看老周向')
  })

  it('passes text through untouched when there are no mentions', () => {
    expect(resolveInlineMentionText('纯文本', undefined, makeDictionary())).toBe('纯文本')
    expect(resolveInlineMentionText('纯文本', [], makeDictionary())).toBe('纯文本')
  })

  it('uses the dictionary name when the prop is renamed after mention creation', () => {
    const dictionary = makeDictionary()
    dictionary.upsertProp({ id: 'prop_1' as PropId, name: '黄铜怀表', createdAt: 0 })
    const out = resolveInlineMentionText(
      '拿起',
      [{ propId: 'prop_1' as PropId, name: '旧怀表', index: 2 }],
      dictionary,
    )
    expect(out).toBe('拿起黄铜怀表')
  })

  it('falls back to the stored name snapshot when the prop is deleted', () => {
    const dictionary = makeDictionary()
    // prop_2 was never registered — the id points at a prop that no longer
    // exists (or never synced), so the snapshot name keeps the text
    // meaningful instead of rendering a broken reference.
    const out = resolveInlineMentionText(
      '拿起',
      [{ propId: 'prop_2' as PropId, name: '旧怀表', index: 2 }],
      dictionary,
    )
    expect(out).toBe('拿起旧怀表')
  })

  it('renders 未知角色 for a missing character by default, empty string in skip mode', () => {
    const dictionary = makeDictionary()
    const mentions = [{ characterId: 'character_gone' as CharacterId, index: 2 }]
    expect(resolveInlineMentionText('看向', mentions, dictionary)).toBe(
      `看向${UNKNOWN_CHARACTER_NAME}`,
    )
    expect(resolveInlineMentionText('看向', mentions, dictionary, { missingCharacter: 'skip' })).toBe(
      '看向',
    )
  })

  it('tolerates a missing dictionary entirely', () => {
    const out = resolveInlineMentionText(
      '拿起看向',
      [
        { characterId: 'character_1' as CharacterId, index: 2 },
        { propId: 'prop_1' as PropId, name: '旧怀表', index: 4 },
      ],
      undefined,
    )
    expect(out).toBe(`拿起${UNKNOWN_CHARACTER_NAME}看向旧怀表`)
  })
})
