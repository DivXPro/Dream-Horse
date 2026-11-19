import type { Character, CharacterId, Set, SetId, Prop, PropId } from './schema.js'

export type EntitySeed = {
  characters: Record<string, Character>
  sets: Record<string, Set>
  props: Record<string, Prop>
}

export interface EntityDictionary {
  getCharacters(): readonly Character[]
  getCharacter(id: CharacterId): Character | undefined
  getSets(): readonly Set[]
  getSet(id: SetId): Set | undefined
  getProps(): readonly Prop[]
  getProp(id: PropId): Prop | undefined
  upsertCharacter(character: Character): void
  upsertSet(set: Set): void
  upsertProp(prop: Prop): void
  subscribe(listener: () => void): () => void
}

export function createMemoryEntityDictionary(seed?: Partial<EntitySeed>): EntityDictionary {
  const characters = new Map<string, Character>(Object.entries(seed?.characters ?? {}))
  const sets = new Map<string, Set>(Object.entries(seed?.sets ?? {}))
  const props = new Map<string, Prop>(Object.entries(seed?.props ?? {}))
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  return {
    getCharacters: () => [...characters.values()],
    getCharacter: (id) => characters.get(id),
    getSets: () => [...sets.values()],
    getSet: (id) => sets.get(id),
    getProps: () => [...props.values()],
    getProp: (id) => props.get(id),
    upsertCharacter: (character) => { characters.set(character.id, character); notify() },
    upsertSet: (set) => { sets.set(set.id, set); notify() },
    upsertProp: (prop) => { props.set(prop.id, prop); notify() },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
