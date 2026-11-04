import { describe, expect, it } from 'vitest'
import { createMemoryEntityStore } from '@dreamloom/script-core'
import type { BlockId, ScriptNode } from '@dreamloom/script-core'
import { displayBlockText } from './script-block-text.js'

type CharacterCueBlock = Extract<ScriptNode, { type: 'characterCue' }>

function cue(overrides: Partial<CharacterCueBlock> = {}): CharacterCueBlock {
  return {
    type: 'characterCue',
    blockId: 'block_003' as BlockId,
    characterId: null,
    text: '林萧',
    ...overrides,
  }
}

describe('displayBlockText', () => {
  it('renders the dictionary’s renamed cue name', () => {
    const store = createMemoryEntityStore({
      characters: {
        character_001: { id: 'character_001', name: '林萧', color: 'amber', createdAt: 0 },
      },
    })
    store.upsertCharacter({ id: 'character_001', name: '沈青', color: 'amber', createdAt: 0 })

    const block = cue({ characterId: 'character_001' as CharacterCueBlock['characterId'] })
    expect(displayBlockText(block, store)).toBe('沈青')
  })

  it('renders 未知角色 after the linked character is deleted', () => {
    const store = createMemoryEntityStore({
      characters: {
        character_001: { id: 'character_001', name: '林萧', color: 'amber', createdAt: 0 },
      },
    })
    store.deleteCharacter('character_001')

    const block = cue({ characterId: 'character_001' as CharacterCueBlock['characterId'] })
    expect(displayBlockText(block, store)).toBe('未知角色')
  })

  it('keeps the raw text for an unlinked cue', () => {
    const store = createMemoryEntityStore()
    expect(displayBlockText(cue({ characterId: null }), store)).toBe('林萧')
  })

  it('keeps the raw text for a malformed cue without a characterId field', () => {
    const store = createMemoryEntityStore()
    // 老文档/脏数据可能根本没有 characterId 字段:与未链接同样回退到块文本。
    const block = { type: 'characterCue', blockId: 'block_003', text: '林萧' } as unknown as ScriptNode
    expect(displayBlockText(block, store)).toBe('林萧')
  })

  it('resolves mixed inline mentions in prose, including a deleted prop snapshot', () => {
    const store = createMemoryEntityStore({
      characters: {
        character_001: { id: 'character_001', name: '林萧', color: 'amber', createdAt: 0 },
      },
    })
    const block: ScriptNode = {
      type: 'action',
      blockId: 'block_002' as BlockId,
      text: '拿起,走向。',
      mentions: [
        { propId: 'prop_gone' as never, name: '旧怀表', index: 2 },
        { characterId: 'character_001' as never, index: 5 },
      ],
    }
    const text = displayBlockText(block, store)
    expect(text).toBe('拿起旧怀表,走向林萧。')
    expect(text).not.toContain('prop_gone')
    expect(text).not.toContain('character_001')
  })

  it('keeps the raw text for non-cue blocks', () => {
    const store = createMemoryEntityStore()
    const block: ScriptNode = { type: 'action', blockId: 'block_002' as BlockId, text: '雨水顺着铁皮屋顶滴落。' }
    expect(displayBlockText(block, store)).toBe('雨水顺着铁皮屋顶滴落。')
  })
})
