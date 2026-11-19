import { describe, expect, test } from 'vitest'
import type { EntitySeed } from '../../src/entity-dictionary.js'
import type { EntityRelation, EntityStore } from '../../src/entity-store.js'
import { seedFeatureFilmEntities } from '../../src/fixtures.js'
import type { Character, Set, WorldbuildingSetting } from '../../src/schema.js'

/**
 * Implementation-agnostic contract for the EntityStore interface. Every store
 * implementation (in-memory, HTTP) must pass this same suite. `makeStore` is
 * invoked once per test case and must return an isolated store seeded with the
 * given entities; `close` releases it.
 *
 * Note on write semantics: upserts are write-through — a write is synchronously
 * visible to reads on the same store without awaiting anything. Relations are
 * undirected: `fromId`/`toId` is storage order only, so getters must return
 * exactly what was upserted, and upserting with an existing id overwrites.
 */
export function describeEntityStoreContract(
  name: string,
  makeStore: (seed?: Partial<EntitySeed>) => Promise<{ store: EntityStore; close(): Promise<void> }>,
): void {
  describe(`EntityStore contract: ${name}`, () => {
    test('ready resolves and seeded entities are readable', async () => {
      const { store, close } = await makeStore(seedFeatureFilmEntities())
      try {
        await store.ready
        expect(store.getCharacters().map((c) => c.id)).toEqual(
          expect.arrayContaining(['character_001', 'character_002']),
        )
        expect(store.getCharacter('character_001')?.name).toBe('林萧')
        expect(store.getCharacter('character_002')?.color).toBe('sage')
        expect(store.getSet('set_001')?.name).toBe('旧货码头')
        expect(store.getProp('prop_001')?.name).toBe('怀表')
      } finally {
        await close()
      }
    })

    test('upsertCharacter is synchronously readable and notifies subscribers', async () => {
      const { store, close } = await makeStore()
      try {
        let calls = 0
        const off = store.subscribe(() => {
          calls += 1
        })
        const character: Character = {
          id: 'character_900',
          name: '阿黎',
          color: 'slate',
          createdAt: 1,
        }
        store.upsertCharacter(character)
        expect(store.getCharacter('character_900')).toEqual(character)
        expect(store.getCharacters().map((c) => c.id)).toContain('character_900')
        expect(calls).toBe(1)
        off()
        store.upsertCharacter({ ...character, id: 'character_901', name: '小满' })
        expect(calls).toBe(1)
      } finally {
        await close()
      }
    })

    test('upsertCharacter with an existing id overwrites instead of duplicating', async () => {
      const { store, close } = await makeStore()
      try {
        store.upsertCharacter({ id: 'character_900', name: '阿黎', color: 'slate', createdAt: 1 })
        store.upsertCharacter({ id: 'character_900', name: '阿黎(改)', color: 'rose', createdAt: 2 })
        const matches = store.getCharacters().filter((c) => c.id === 'character_900')
        expect(matches).toHaveLength(1)
        expect(matches[0]?.name).toBe('阿黎(改)')
        expect(matches[0]?.color).toBe('rose')
      } finally {
        await close()
      }
    })

    test('deleteCharacter removes the character', async () => {
      const { store, close } = await makeStore()
      try {
        store.upsertCharacter({ id: 'character_900', name: '阿黎', color: 'slate', createdAt: 1 })
        store.deleteCharacter('character_900')
        expect(store.getCharacter('character_900')).toBeUndefined()
        expect(store.getCharacters().map((c) => c.id)).not.toContain('character_900')
      } finally {
        await close()
      }
    })

    test('deleteSet removes the set', async () => {
      const { store, close } = await makeStore()
      try {
        const set: Set = { id: 'set_900', name: '天台', createdAt: 1 }
        store.upsertSet(set)
        expect(store.getSet('set_900')).toEqual(set)
        store.deleteSet('set_900')
        expect(store.getSet('set_900')).toBeUndefined()
        expect(store.getSets().map((l) => l.id)).not.toContain('set_900')
      } finally {
        await close()
      }
    })

    test('character relations upsert, overwrite by id, and delete round-trip', async () => {
      const { store, close } = await makeStore()
      try {
        let calls = 0
        store.subscribe(() => {
          calls += 1
        })
        const relation: EntityRelation = {
          id: 'rel_1',
          fromId: 'character_001',
          toId: 'character_002',
          label: '师徒',
          createdAt: 5,
        }
        store.upsertCharacterRelation(relation)
        expect(store.getCharacterRelations()).toEqual([relation])
        expect(calls).toBe(1)

        const updated: EntityRelation = { ...relation, label: '旧友' }
        store.upsertCharacterRelation(updated)
        expect(store.getCharacterRelations()).toEqual([updated])

        store.deleteCharacterRelation('rel_1')
        expect(store.getCharacterRelations()).toEqual([])
      } finally {
        await close()
      }
    })

    test('set relations upsert and delete round-trip, isolated from character relations', async () => {
      const { store, close } = await makeStore()
      try {
        const relation: EntityRelation = {
          id: 'rel_9',
          fromId: 'set_001',
          toId: 'set_002',
          label: '相邻',
          createdAt: 7,
        }
        store.upsertSetRelation(relation)
        expect(store.getSetRelations()).toEqual([relation])
        expect(store.getCharacterRelations()).toEqual([])

        store.deleteSetRelation('rel_9')
        expect(store.getSetRelations()).toEqual([])
      } finally {
        await close()
      }
    })

    test('worldbuilding settings upsert, overwrite, notify and delete round-trip', async () => {
      const { store, close } = await makeStore()
      try {
        let calls = 0
        const off = store.subscribe(() => { calls += 1 })
        const setting: WorldbuildingSetting = {
          id: 'world_900',
          name: '时代背景',
          content: '近未来海滨城市',
          sortOrder: 0,
          createdAt: 1,
        }
        store.upsertWorldbuildingSetting(setting)
        expect(store.getWorldbuildingSetting('world_900')).toEqual(setting)
        expect(store.getWorldbuildingSettings()).toEqual([setting])
        expect(calls).toBe(1)

        const updated = { ...setting, content: '被海墙包围的旧城', sortOrder: 2 }
        store.upsertWorldbuildingSetting(updated)
        expect(store.getWorldbuildingSettings()).toEqual([updated])
        expect(calls).toBe(2)

        store.deleteWorldbuildingSetting('world_900')
        expect(store.getWorldbuildingSetting('world_900')).toBeUndefined()
        expect(store.getWorldbuildingSettings()).toEqual([])
        expect(calls).toBe(3)
        off()
      } finally {
        await close()
      }
    })

    test('refresh resolves, with and without explicit kinds', async () => {
      const { store, close } = await makeStore()
      try {
        await store.refresh()
        await store.refresh(['characters', 'setRelations', 'worldbuildingSettings'])
      } finally {
        await close()
      }
    })

    test('onWriteError returns an unsubscribe function', async () => {
      const { store, close } = await makeStore()
      try {
        const off = store.onWriteError(() => {})
        expect(typeof off).toBe('function')
        off()
      } finally {
        await close()
      }
    })
  })
}
