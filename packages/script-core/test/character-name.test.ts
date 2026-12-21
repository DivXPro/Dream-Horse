import { describe, expect, it } from 'vitest'
import { createMemoryEntityStore } from '../src/entity-store.js'
import { UNKNOWN_CHARACTER_NAME, resolveCharacterName } from '../src/index.js'

describe('resolveCharacterName', () => {
  it('returns the dictionary’s latest name for a linked character', () => {
    const store = createMemoryEntityStore({
      characters: {
        character_001: { id: 'character_001', name: '林萧', color: 'amber', createdAt: 0 },
      },
    })
    expect(resolveCharacterName(store, 'character_001')).toBe('林萧')

    store.upsertCharacter({ id: 'character_001', name: '沈青', color: 'amber', createdAt: 0 })
    expect(resolveCharacterName(store, 'character_001')).toBe('沈青')
  })

  it('falls back to 未知角色 when the id is missing', () => {
    const store = createMemoryEntityStore()
    expect(resolveCharacterName(store, 'character_missing')).toBe(UNKNOWN_CHARACTER_NAME)
    expect(UNKNOWN_CHARACTER_NAME).toBe('未知角色')
  })

  it('falls back to 未知角色 for an undefined dictionary', () => {
    expect(resolveCharacterName(undefined, 'character_001')).toBe(UNKNOWN_CHARACTER_NAME)
  })

  it('resolves to 未知角色 after deleteCharacter', () => {
    const store = createMemoryEntityStore({
      characters: {
        character_001: { id: 'character_001', name: '林萧', color: 'amber', createdAt: 0 },
      },
    })
    store.deleteCharacter('character_001')
    expect(resolveCharacterName(store, 'character_001')).toBe('未知角色')
  })
})
