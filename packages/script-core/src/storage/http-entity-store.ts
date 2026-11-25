import type { EntityRefreshKind, EntityRelation, EntityStore } from '../entity-store.js'
import { throwIfDramaMissing } from '../errors.js'
import type { Character, Set as DramaSet, Prop, WorldbuildingSetting } from '../schema.js'

/**
 * Asset store backed by the DreamLoom server's asset routes
 * (`<baseUrl>/dramas/<dramaId>/assets`). `url()` is a pure local
 * string concat — asset bytes are fetched by the browser/<img> directly.
 */
export interface AssetStore {
  upload(
    file: Blob,
    type:
      | 'character_avatar'
      | 'character_styling'
      | 'set_image'
      | 'storyboard_shot'
      | 'production_image'
      | 'production_video'
      | 'prop_image'
      | 'reference_audio',
  ): Promise<{ assetId: string }>
  url(assetId: string): string
}

type CharacterListDto = { characters: Character[] }
type SetListDto = { sets: DramaSet[] }
type PropListDto = { props: Prop[] }
type RelationListDto = { relations: EntityRelation[] }
type WorldbuildingSettingListDto = { worldbuildingSettings: WorldbuildingSetting[] }

/**
 * EntityStore backed by the DreamLoom server's entity routes
 * (`<baseUrl>/dramas/<dramaId>/characters|sets|props[/relations]|worldbuilding-settings`).
 *
 * Write-through semantics (pinned by the EntityStore contract): upserts and
 * deletes mutate the local cache and notify subscribers SYNCHRONOUSLY, then
 * persist to the server in the background. Worldbuilding setting and prop writes serialize
 * per id; if the latest write fails, the cache is reconciled from the server,
 * subscribers are notified again, and the error is delivered to `onWriteError` listeners.
 * Deleting an id that is not in the cache is a no-op (no notify, no HTTP write),
 * matching the memory implementation.
 *
 * `refresh(kinds)` re-fetches the given lists (default: all entity kinds) and
 * reconciles the local cache with the server's state, notifying subscribers once
 * — the sync path for writes that bypass this store (agent tools, other clients),
 * typically driven by the server's SSE `entities.changed` broadcast.
 */
export function createHttpEntityStore(
  baseUrl: string,
  dramaId: string,
  fetchFn: typeof fetch = fetch,
): EntityStore {
  const root = baseUrl.replace(/\/+$/, '')
  const base = `${root}/dramas/${encodeURIComponent(dramaId)}`

  const characters = new Map<string, Character>()
  const pendingImageEntityWrites = new Map<string, Set<Promise<void>>>()
  const sets = new Map<string, DramaSet>()
  const props = new Map<string, Prop>()
  const propVersions = new Map<string, number>()
  const pendingPropWrites = new Map<string, number>()
  const propWriteChains = new Map<string, Promise<void>>()
  const characterRelations = new Map<string, EntityRelation>()
  const setRelations = new Map<string, EntityRelation>()
  const worldbuildingSettings = new Map<string, WorldbuildingSetting>()
  const worldbuildingSettingVersions = new Map<string, number>()
  const pendingWorldbuildingSettingWrites = new Map<string, number>()
  const worldbuildingSettingWriteChains = new Map<string, Promise<void>>()
  const listeners = new Set<() => void>()
  const errorListeners = new Set<(error: unknown) => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const notifyWriteError = (error: unknown) => {
    for (const listener of errorListeners) listener(error)
  }

  async function send(method: string, path: string, body?: unknown): Promise<void> {
    const init: RequestInit = { method }
    if (body !== undefined) {
      init.headers = { 'content-type': 'application/json' }
      init.body = JSON.stringify(body)
    }
    const response = await fetchFn(`${base}${path}`, init)
    if (response.status < 200 || response.status >= 300) {
      await throwIfDramaMissing(response)
      throw new Error(`HttpEntityStore: ${method} ${path} failed with status ${response.status}`)
    }
  }

  function trackImageEntityWrite(kind: 'character' | 'set' | 'prop', id: string, write: Promise<void>): Promise<void> {
    const key = `${kind}:${id}`
    const pending = pendingImageEntityWrites.get(key) ?? new Set<Promise<void>>()
    pending.add(write)
    pendingImageEntityWrites.set(key, pending)
    const remove = () => {
      pending.delete(write)
      if (pending.size === 0) pendingImageEntityWrites.delete(key)
    }
    void write.then(remove, remove)
    return write
  }

  async function getJson<T>(path: string): Promise<T> {
    const response = await fetchFn(`${base}${path}`)
    if (response.status !== 200) {
      await throwIfDramaMissing(response)
      throw new Error(`HttpEntityStore: GET ${path} failed with status ${response.status}`)
    }
    return (await response.json()) as T
  }

  // Per-kind reloaders replace server-owned state and propagate deletions.
  // Worldbuilding settings and props additionally preserve entries with in-flight or newer writes.
  // Shared by the initial load and refresh().
  function replaceMap<T extends { id: string }>(map: Map<string, T>, items: T[]): void {
    map.clear()
    for (const item of items) map.set(item.id, item)
  }
  const loaders: Record<EntityRefreshKind, () => Promise<void>> = {
    characters: async () => {
      const dto = await getJson<CharacterListDto>('/characters')
      replaceMap(characters, dto.characters)
    },
    sets: async () => {
      const dto = await getJson<SetListDto>('/sets')
      replaceMap(sets, dto.sets)
    },
    props: async () => {
      const versionsAtStart = new Map(propVersions)
      const pendingAtStart = new Set(pendingPropWrites.keys())
      const dto = await getJson<PropListDto>('/props')
      const next = new Map<string, Prop>()
      for (const prop of dto.props) next.set(prop.id, prop)
      const ids = new Set([...versionsAtStart.keys(), ...propVersions.keys()])
      for (const id of ids) {
        const changed = versionsAtStart.get(id) !== propVersions.get(id)
        if (!changed && !pendingAtStart.has(id) && !pendingPropWrites.has(id)) continue
        const local = props.get(id)
        if (local === undefined) next.delete(id)
        else next.set(id, local)
      }
      replaceMap(props, [...next.values()])
    },
    characterRelations: async () => {
      const dto = await getJson<RelationListDto>('/characters/relations')
      replaceMap(characterRelations, dto.relations)
    },
    setRelations: async () => {
      const dto = await getJson<RelationListDto>('/sets/relations')
      replaceMap(setRelations, dto.relations)
    },
    worldbuildingSettings: async () => {
      const versionsAtStart = new Map(worldbuildingSettingVersions)
      const pendingAtStart = new Set(pendingWorldbuildingSettingWrites.keys())
      const dto = await getJson<WorldbuildingSettingListDto>('/worldbuilding-settings')
      const next = new Map<string, WorldbuildingSetting>()
      for (const setting of dto.worldbuildingSettings) next.set(setting.id, setting)
      const ids = new Set([...versionsAtStart.keys(), ...worldbuildingSettingVersions.keys()])
      for (const id of ids) {
        const changed = versionsAtStart.get(id) !== worldbuildingSettingVersions.get(id)
        if (!changed && !pendingAtStart.has(id) && !pendingWorldbuildingSettingWrites.has(id)) continue
        const local = worldbuildingSettings.get(id)
        if (local === undefined) next.delete(id)
        else next.set(id, local)
      }
      replaceMap(worldbuildingSettings, [...next.values()])
    },
  }
  const ALL_KINDS = Object.keys(loaders) as EntityRefreshKind[]

  const ready = Promise.all(ALL_KINDS.map((kind) => loaders[kind]())).then(() => undefined)

  // Refreshes serialize: a slow refresh must never overlap the next one, or an
  // older response could land after a newer one and resurrect stale entries.
  // A failed refresh does not poison the chain — the next one still runs.
  let refreshChain: Promise<void> = Promise.resolve()

  function refresh(kinds?: readonly EntityRefreshKind[]): Promise<void> {
    const targets = kinds && kinds.length > 0 ? kinds : ALL_KINDS
    const run = async () => {
      await ready
      await Promise.all(targets.map((kind) => loaders[kind]()))
      // Single notify after all targets land: subscribers re-render once per
      // refresh, not once per list.
      notify()
    }
    const result = refreshChain.catch(() => {}).then(run)
    refreshChain = result.catch(() => {})
    return result
  }

  // Write-through helper: apply `next` (undefined = delete) to the cache and
  // notify synchronously, fire-and-forget the HTTP write, and on failure
  // restore the previous entry, notify again, and report to error listeners.
  function writeThrough<T>(
    map: Map<string, T>,
    id: string,
    next: T | undefined,
    persist: () => Promise<void>,
  ): void {
    const previous = map.get(id)
    if (next === undefined) {
      if (previous === undefined) return // deleting a nonexistent id: no notify, no write
      map.delete(id)
    } else {
      map.set(id, next)
    }
    notify()
    void persist().catch((error: unknown) => {
      if (previous === undefined) map.delete(id)
      else map.set(id, previous)
      notify()
      notifyWriteError(error)
    })
  }

  function writeWorldbuildingSetting(
    id: string,
    next: WorldbuildingSetting | undefined,
    persist: () => Promise<void>,
  ): void {
    if (next === undefined && !worldbuildingSettings.has(id)) return
    const version = (worldbuildingSettingVersions.get(id) ?? 0) + 1
    worldbuildingSettingVersions.set(id, version)
    pendingWorldbuildingSettingWrites.set(id, (pendingWorldbuildingSettingWrites.get(id) ?? 0) + 1)
    if (next === undefined) worldbuildingSettings.delete(id)
    else worldbuildingSettings.set(id, next)
    notify()

    let pendingReleased = false
    const releasePending = () => {
      if (pendingReleased) return
      pendingReleased = true
      const pending = (pendingWorldbuildingSettingWrites.get(id) ?? 1) - 1
      if (pending === 0) pendingWorldbuildingSettingWrites.delete(id)
      else pendingWorldbuildingSettingWrites.set(id, pending)
    }
    const previousWrite = worldbuildingSettingWriteChains.get(id) ?? Promise.resolve()
    const write = previousWrite.catch(() => {}).then(persist)
      .catch(async (error: unknown) => {
        if (worldbuildingSettingVersions.get(id) === version) {
          releasePending()
          worldbuildingSettingVersions.delete(id)
          try {
            await refresh(['worldbuildingSettings'])
          } catch {}
        }
        notifyWriteError(error)
      })
      .finally(releasePending)
    worldbuildingSettingWriteChains.set(id, write)
    const cleanup = () => {
      if (worldbuildingSettingWriteChains.get(id) === write) worldbuildingSettingWriteChains.delete(id)
    }
    void write.then(cleanup, cleanup)
  }

  function writeProp(
    id: string,
    next: Prop | undefined,
    persist: () => Promise<void>,
  ): void {
    if (next === undefined && !props.has(id)) return
    const version = (propVersions.get(id) ?? 0) + 1
    propVersions.set(id, version)
    pendingPropWrites.set(id, (pendingPropWrites.get(id) ?? 0) + 1)
    if (next === undefined) props.delete(id)
    else props.set(id, next)
    notify()

    let pendingReleased = false
    const releasePending = () => {
      if (pendingReleased) return
      pendingReleased = true
      const pending = (pendingPropWrites.get(id) ?? 1) - 1
      if (pending === 0) pendingPropWrites.delete(id)
      else pendingPropWrites.set(id, pending)
    }
    const previousWrite = propWriteChains.get(id) ?? Promise.resolve()
    const persisted = trackImageEntityWrite('prop', id, previousWrite.catch(() => {}).then(persist))
    const write = persisted
      .catch(async (error: unknown) => {
        if (propVersions.get(id) === version) {
          releasePending()
          propVersions.delete(id)
          try {
            await refresh(['props'])
          } catch {}
        }
        notifyWriteError(error)
      })
      .finally(releasePending)
    propWriteChains.set(id, write)
    const cleanup = () => {
      if (propWriteChains.get(id) === write) propWriteChains.delete(id)
    }
    void write.then(cleanup, cleanup)
  }

  const entityPath = (kind: 'characters' | 'sets', id: string): string =>
    `/${kind}/${encodeURIComponent(id)}`
  const relationPath = (kind: 'characters' | 'sets', id: string): string =>
    `/${kind}/relations/${encodeURIComponent(id)}`

  return {
    ready,
    async waitForImageEntityWrites(kind, id) {
      await Promise.all(pendingImageEntityWrites.get(`${kind}:${id}`) ?? [])
    },
    getCharacters: () => [...characters.values()],
    getCharacter: (id) => characters.get(id),
    getSets: () => [...sets.values()],
    getSet: (id) => sets.get(id),
    getProps: () => [...props.values()],
    getProp: (id) => props.get(id),
    upsertCharacter: (character) =>
      writeThrough(characters, character.id, character, () =>
        trackImageEntityWrite('character', character.id, send('PUT', entityPath('characters', character.id), character)),
      ),
    upsertSet: (set) =>
      writeThrough(sets, set.id, set, () =>
        trackImageEntityWrite('set', set.id, send('PUT', entityPath('sets', set.id), set)),
      ),
    upsertProp: (prop) =>
      writeProp(prop.id, prop, () =>
        send('PUT', `/props/${encodeURIComponent(prop.id)}`, prop),
      ),
    deleteProp: (id) =>
      writeProp(id, undefined, () =>
        send('DELETE', `/props/${encodeURIComponent(id)}`),
      ),
    deleteCharacter: (id) =>
      writeThrough(characters, id, undefined, () =>
        trackImageEntityWrite('character', id, send('DELETE', entityPath('characters', id))),
      ),
    deleteSet: (id) =>
      writeThrough(sets, id, undefined, () =>
        trackImageEntityWrite('set', id, send('DELETE', entityPath('sets', id))),
      ),
    getWorldbuildingSettings: () => [...worldbuildingSettings.values()],
    getWorldbuildingSetting: (id) => worldbuildingSettings.get(id),
    upsertWorldbuildingSetting: (setting) =>
      writeWorldbuildingSetting(setting.id, setting, () =>
        send('PUT', `/worldbuilding-settings/${encodeURIComponent(setting.id)}`, setting),
      ),
    deleteWorldbuildingSetting: (id) =>
      writeWorldbuildingSetting(id, undefined, () =>
        send('DELETE', `/worldbuilding-settings/${encodeURIComponent(id)}`),
      ),
    getCharacterRelations: () => [...characterRelations.values()],
    getSetRelations: () => [...setRelations.values()],
    upsertCharacterRelation: (relation) =>
      writeThrough(characterRelations, relation.id, relation, () =>
        send('PUT', relationPath('characters', relation.id), relation),
      ),
    deleteCharacterRelation: (id) =>
      writeThrough(characterRelations, id, undefined, () =>
        send('DELETE', relationPath('characters', id)),
      ),
    upsertSetRelation: (relation) =>
      writeThrough(setRelations, relation.id, relation, () =>
        send('PUT', relationPath('sets', relation.id), relation),
      ),
    deleteSetRelation: (id) =>
      writeThrough(setRelations, id, undefined, () =>
        send('DELETE', relationPath('sets', id)),
      ),
    refresh,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    onWriteError: (listener) => {
      errorListeners.add(listener)
      return () => errorListeners.delete(listener)
    },
  }
}

/**
 * AssetStore backed by the server's asset routes. `upload` POSTs the file as
 * multipart form data (field name `file`); `url` is synchronous string concat.
 */
export function createHttpAssetStore(
  baseUrl: string,
  dramaId: string,
  fetchFn: typeof fetch = fetch,
): AssetStore {
  const root = baseUrl.replace(/\/+$/, '')
  const base = `${root}/dramas/${encodeURIComponent(dramaId)}`
  return {
    async upload(file, type) {
      const form = new FormData()
      form.append('file', file)
      const response = await fetchFn(`${base}/assets?type=${type}`, {
        method: 'POST',
        body: form,
      })
      if (response.status < 200 || response.status >= 300) {
        await throwIfDramaMissing(response)
        throw new Error(`HttpAssetStore: POST /assets failed with status ${response.status}`)
      }
      return (await response.json()) as { assetId: string }
    },
    url: (assetId) => `${base}/assets/${assetId}`,
  }
}
