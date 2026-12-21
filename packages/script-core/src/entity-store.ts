import type { EntityDictionary, EntitySeed } from './entity-dictionary.js'
import { applySetImageReplacement, type SetImageKind } from './entity-image.js'
import type {
  Character,
  CharacterId,
  Set,
  SetId,
  Prop,
  PropId,
  WorldbuildingSetting,
  WorldbuildingSettingId,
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
  | 'sets'
  | 'props'
  | 'characterRelations'
  | 'setRelations'
  | 'worldbuildingSettings'

export interface EntityStore extends EntityDictionary {
  readonly ready: Promise<void>
  /** Attach an uploaded asset without resubmitting the rest of the set. */
  replaceSetImage(id: SetId, kind: SetImageKind, assetId: string): void | Promise<void>
  bindSetStage(id: SetId, sceneId: string | null): void | Promise<void>
  /** HTTP stores expose persistence for callers that need to sequence related writes. */
  upsertCharacter(character: Character): void | Promise<void>
  upsertSet(set: Set): void | Promise<void>
  upsertProp(prop: Prop): void | Promise<void>
  /** Wait for pending writes before a server command reads the entity. */
  waitForImageEntityWrites?(kind: 'character' | 'set' | 'prop', id: string): Promise<void>
  deleteCharacter(id: CharacterId): void
  deleteSet(id: SetId): void
  deleteProp(id: PropId): void
  getWorldbuildingSettings(): readonly WorldbuildingSetting[]
  getWorldbuildingSetting(id: WorldbuildingSettingId): WorldbuildingSetting | undefined
  upsertWorldbuildingSetting(setting: WorldbuildingSetting): void
  deleteWorldbuildingSetting(id: WorldbuildingSettingId): void
  getCharacterRelations(): readonly EntityRelation[]
  getSetRelations(): readonly EntityRelation[]
  upsertCharacterRelation(relation: EntityRelation): void | Promise<void>
  deleteCharacterRelation(id: string): void | Promise<void>
  upsertSetRelation(relation: EntityRelation): void
  deleteSetRelation(id: string): void
  /**
   * 从服务端重拉指定类别(缺省全部),以服务端数据整体替换本地缓存并通知
   * 订阅者——用于服务端旁路写入(Agent 工具、其他客户端)后的同步。
   * 内存实现无服务端可拉,为 resolved no-op。
   */
  refresh(kinds?: readonly EntityRefreshKind[]): Promise<void>
  /** 异步写回失败时回调（write-through 模式）；内存实现永不触发 */
  onWriteError(listener: (error: unknown) => void): () => void
}

export function createMemoryEntityStore(seed?: Partial<EntitySeed>): EntityStore {
  const characters = new Map<string, Character>(Object.entries(seed?.characters ?? {}))
  const sets = new Map<string, Set>(Object.entries(seed?.sets ?? {}))
  const props = new Map<string, Prop>(Object.entries(seed?.props ?? {}))
  const characterRelations = new Map<string, EntityRelation>()
  const setRelations = new Map<string, EntityRelation>()
  const worldbuildingSettings = new Map<string, WorldbuildingSetting>()
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  return {
    ready: Promise.resolve(),
    getCharacters: () => [...characters.values()],
    getCharacter: (id) => characters.get(id),
    getSets: () => [...sets.values()],
    getSet: (id) => sets.get(id),
    replaceSetImage(id, kind, assetId) {
      const current = sets.get(id)
      if (!current) return
      const next = applySetImageReplacement(current, kind, assetId)
      if (next === current) return
      sets.set(id, next)
      notify()
    },
    bindSetStage(id, sceneId) {
      const current = sets.get(id)
      if (!current) return
      const { stageSceneId: _previous, ...set } = current
      sets.set(id, sceneId === null ? set : { ...set, stageSceneId: sceneId })
      notify()
    },
    getWorldbuildingSettings: () => [...worldbuildingSettings.values()],
    getWorldbuildingSetting: (id) => worldbuildingSettings.get(id),
    getProps: () => [...props.values()],
    getProp: (id) => props.get(id),
    upsertCharacter: (character) => { characters.set(character.id, character); notify() },
    upsertSet: (set) => { sets.set(set.id, set); notify() },
    upsertWorldbuildingSetting: (setting) => { worldbuildingSettings.set(setting.id, setting); notify() },
    upsertProp: (prop) => { props.set(prop.id, prop); notify() },
    deleteCharacter: (id) => { if (characters.delete(id)) notify() },
    deleteSet: (id) => { if (sets.delete(id)) notify() },
    deleteProp: (id) => { if (props.delete(id)) notify() },
    deleteWorldbuildingSetting: (id) => { if (worldbuildingSettings.delete(id)) notify() },
    getCharacterRelations: () => [...characterRelations.values()],
    getSetRelations: () => [...setRelations.values()],
    upsertCharacterRelation: (relation) => { characterRelations.set(relation.id, relation); notify() },
    deleteCharacterRelation: (id) => { if (characterRelations.delete(id)) notify() },
    upsertSetRelation: (relation) => { setRelations.set(relation.id, relation); notify() },
    deleteSetRelation: (id) => { if (setRelations.delete(id)) notify() },
    refresh: async () => {},
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    onWriteError: () => () => {},
  }
}
