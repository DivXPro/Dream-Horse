import type { EntityDictionary, EntitySeed } from './entity-dictionary.js'
import type {
  Character,
  CharacterId,
  Location,
  LocationId,
  Prop,
  PropId,
  WorldSetting,
  WorldSettingId,
} from './schema.js'

export type EntityRelation = {
  id: string
  fromId: string
  toId: string
  label: string
  createdAt: number
}

/** 可被 refresh 重拉的数据类别;与服务端 entities.changed 事件的 kinds 对齐。 */
export type EntityRefreshKind =
  | 'characters'
  | 'locations'
  | 'props'
  | 'characterRelations'
  | 'locationRelations'
  | 'worldSettings'

export interface EntityStore extends EntityDictionary {
  readonly ready: Promise<void>
  deleteCharacter(id: CharacterId): void
  deleteLocation(id: LocationId): void
  deleteProp(id: PropId): void
  getWorldSettings(): readonly WorldSetting[]
  getWorldSetting(id: WorldSettingId): WorldSetting | undefined
  upsertWorldSetting(setting: WorldSetting): void
  deleteWorldSetting(id: WorldSettingId): void
  getCharacterRelations(): readonly EntityRelation[]
  getLocationRelations(): readonly EntityRelation[]
  upsertCharacterRelation(relation: EntityRelation): void
  deleteCharacterRelation(id: string): void
  upsertLocationRelation(relation: EntityRelation): void
  deleteLocationRelation(id: string): void
  /**
   * 从服务端重拉指定类别(缺省全部),以服务端数据整体替换本地缓存并通知
   * 订阅者——用于服务端旁路写入(Agent 工具、其他客户端)后的同步。
   * 内存实现无服务端可拉,为 resolved no-op。
   */
  refresh(kinds?: readonly EntityRefreshKind[]): Promise<void>
  /** Wait for writes already submitted to a persistent store; a no-op in memory. */
  flushWrites(): Promise<void>
  /** 异步写回失败时回调（write-through 模式）；内存实现永不触发 */
  onWriteError(listener: (error: unknown) => void): () => void
}

export function createMemoryEntityStore(seed?: Partial<EntitySeed>): EntityStore {
  const characters = new Map<string, Character>(Object.entries(seed?.characters ?? {}))
  const locations = new Map<string, Location>(Object.entries(seed?.locations ?? {}))
  const props = new Map<string, Prop>(Object.entries(seed?.props ?? {}))
  const characterRelations = new Map<string, EntityRelation>()
  const locationRelations = new Map<string, EntityRelation>()
  const worldSettings = new Map<string, WorldSetting>()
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
    getWorldSettings: () => [...worldSettings.values()],
    getWorldSetting: (id) => worldSettings.get(id),
    getProps: () => [...props.values()],
    getProp: (id) => props.get(id),
    upsertCharacter: (character) => { characters.set(character.id, character); notify() },
    upsertLocation: (location) => { locations.set(location.id, location); notify() },
    upsertWorldSetting: (setting) => { worldSettings.set(setting.id, setting); notify() },
    upsertProp: (prop) => { props.set(prop.id, prop); notify() },
    deleteCharacter: (id) => { if (characters.delete(id)) notify() },
    deleteLocation: (id) => { if (locations.delete(id)) notify() },
    deleteProp: (id) => { if (props.delete(id)) notify() },
    deleteWorldSetting: (id) => { if (worldSettings.delete(id)) notify() },
    getCharacterRelations: () => [...characterRelations.values()],
    getLocationRelations: () => [...locationRelations.values()],
    upsertCharacterRelation: (relation) => { characterRelations.set(relation.id, relation); notify() },
    deleteCharacterRelation: (id) => { if (characterRelations.delete(id)) notify() },
    upsertLocationRelation: (relation) => { locationRelations.set(relation.id, relation); notify() },
    deleteLocationRelation: (id) => { if (locationRelations.delete(id)) notify() },
    refresh: async () => {},
    flushWrites: async () => {},
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    onWriteError: () => () => {},
  }
}
