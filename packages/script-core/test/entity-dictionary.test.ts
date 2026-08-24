import { describe, expect, it } from 'vitest'
import { createMemoryEntityDictionary } from '../src/entity-dictionary.js'

describe('memory entity dictionary', () => {
  it('reads and upserts entities and notifies subscribers', () => {
    const dict = createMemoryEntityDictionary()
    const seen: string[] = []
    dict.subscribe(() => seen.push('change'))

    dict.upsertLocation({ id: 'location_001', name: '旧货码头', createdAt: 0 })
    dict.upsertCharacter({ id: 'character_001', name: '林萧', color: 'amber', createdAt: 0 })
    dict.upsertProp({ id: 'prop_001', name: '怀表', createdAt: 0 })

    expect(dict.getLocation('location_001')?.name).toBe('旧货码头')
    expect(dict.getCharacter('character_001')?.name).toBe('林萧')
    expect(dict.getProp('prop_001')?.name).toBe('怀表')
    expect(dict.getLocations().map((l) => l.name)).toContain('旧货码头')
    expect(dict.getCharacters()).toHaveLength(1)
    expect(seen).toEqual(['change', 'change', 'change'])
  })

  it('seeds from a partial entity record and unsubscribes', () => {
    const dict = createMemoryEntityDictionary({
      locations: { location_001: { id: 'location_001', name: '旧货码头', createdAt: 0 } },
    })
    expect(dict.getLocation('location_001')?.name).toBe('旧货码头')
    expect(dict.getCharacters()).toHaveLength(0)
    expect(dict.getProps()).toHaveLength(0)

    let calls = 0
    const off = dict.subscribe(() => { calls += 1 })
    dict.upsertProp({ id: 'prop_001', name: '怀表', createdAt: 0 })
    expect(calls).toBe(1)
    off()
    dict.upsertProp({ id: 'prop_002', name: '围巾', createdAt: 0 })
    expect(calls).toBe(1)
  })
})
