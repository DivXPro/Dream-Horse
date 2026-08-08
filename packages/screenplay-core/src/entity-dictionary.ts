import type { Character, CharacterId, Location, LocationId, Prop, PropId } from './schema.js'

export type EntitySeed = {
  characters: Record<string, Character>
  locations: Record<string, Location>
  props: Record<string, Prop>
}

export interface EntityDictionary {
  getCharacters(): readonly Character[]
  getCharacter(id: CharacterId): Character | undefined
  getLocations(): readonly Location[]
  getLocation(id: LocationId): Location | undefined
  getProps(): readonly Prop[]
  getProp(id: PropId): Prop | undefined
  upsertCharacter(character: Character): void
  upsertLocation(location: Location): void
  upsertProp(prop: Prop): void
  subscribe(listener: () => void): () => void
}

export function createMemoryEntityDictionary(seed?: Partial<EntitySeed>): EntityDictionary {
  const characters = new Map<string, Character>(Object.entries(seed?.characters ?? {}))
  const locations = new Map<string, Location>(Object.entries(seed?.locations ?? {}))
  const props = new Map<string, Prop>(Object.entries(seed?.props ?? {}))
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  return {
    getCharacters: () => [...characters.values()],
    getCharacter: (id) => characters.get(id),
    getLocations: () => [...locations.values()],
    getLocation: (id) => locations.get(id),
    getProps: () => [...props.values()],
    getProp: (id) => props.get(id),
    upsertCharacter: (character) => { characters.set(character.id, character); notify() },
    upsertLocation: (location) => { locations.set(location.id, location); notify() },
    upsertProp: (prop) => { props.set(prop.id, prop); notify() },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
