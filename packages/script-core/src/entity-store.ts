import type { EntityDictionary, EntitySeed } from './entity-dictionary.js'
import type { Character, CharacterId, Location, LocationId, Prop, PropId } from './schema.js'

export type EntityRelation = {
  id: string
  fromId: string
  toId: string
  label: string
  createdAt: number
}

export interface EntityStore extends EntityDictionary {
  readonly ready: Promise<void>
  deleteCharacter(id: CharacterId): void
  deleteLocation(id: LocationId): void
  getCharacterRelations(): readonly EntityRelation[]
  getLocationRelations(): readonly EntityRelation[]
  upsertCharacterRelation(relation: EntityRelation): void
  deleteCharacterRelation(id: string): void
  upsertLocationRelation(relation: EntityRelation): void
  deleteLocationRelation(id: string): void
  /** 异步写回失败时回调（write-through 模式）；内存实现永不触发 */
  onWriteError(listener: (error: unknown) => void): () => void
}

export function createMemoryEntityStore(seed?: Partial<EntitySeed>): EntityStore {
  const characters = new Map<string, Character>(Object.entries(seed?.characters ?? {}))
  const locations = new Map<string, Location>(Object.entries(seed?.locations ?? {}))
  const props = new Map<string, Prop>(Object.entries(seed?.props ?? {}))
  const characterRelations = new Map<string, EntityRelation>()
  const locationRelations = new Map<string, EntityRelation>()
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  return {
    ready: Promise.resolve(),
    getCharacters: () => [...characters.values()],
    getCharacter: (id) => characters.get(id),
    getLocations: () => [...locations.values()],
    getLocation: (id) => locations.get(id),
    getProps: () => [...props.values()],
    getProp: (id) => props.get(id),
    upsertCharacter: (character) => { characters.set(character.id, character); notify() },
    upsertLocation: (location) => { locations.set(location.id, location); notify() },
    upsertProp: (prop) => { props.set(prop.id, prop); notify() },
    deleteCharacter: (id) => { if (characters.delete(id)) notify() },
    deleteLocation: (id) => { if (locations.delete(id)) notify() },
    getCharacterRelations: () => [...characterRelations.values()],
    getLocationRelations: () => [...locationRelations.values()],
    upsertCharacterRelation: (relation) => { characterRelations.set(relation.id, relation); notify() },
    deleteCharacterRelation: (id) => { if (characterRelations.delete(id)) notify() },
    upsertLocationRelation: (relation) => { locationRelations.set(relation.id, relation); notify() },
    deleteLocationRelation: (id) => { if (locationRelations.delete(id)) notify() },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    onWriteError: () => () => {},
  }
}
