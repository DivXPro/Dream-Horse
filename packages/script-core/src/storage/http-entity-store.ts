import type { EntityRefreshKind, EntityRelation, EntityStore } from '../entity-store.js'
import { throwIfDramaMissing } from '../errors.js'
import type { Character, Location, Prop, WorldSetting } from '../schema.js'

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
      | 'location_image'
      | 'storyboard_shot'
      | 'production_image'
      | 'prop_image'
      | 'reference_audio',
  ): Promise<{ assetId: string }>
  url(assetId: string): string
}

type CharacterListDto = { characters: Character[] }
type LocationListDto = { locations: Location[] }
type PropListDto = { props: Prop[] }
type RelationListDto = { relations: EntityRelation[] }
type WorldSettingListDto = { worldSettings: WorldSetting[] }

/**
 * EntityStore backed by the DreamLoom server's entity routes
 * (`<baseUrl>/dramas/<dramaId>/characters|locations|props[/relations]|world-settings`).
 *
 * Write-through semantics (pinned by the EntityStore contract): upserts and
 * deletes mutate the local cache and notify subscribers SYNCHRONOUSLY, then
 * persist to the server in the background. World setting and prop writes serialize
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
  const locations = new Map<string, Location>()
  const props = new Map<string, Prop>()
  const propVersions = new Map<string, number>()
  const pendingPropWrites = new Map<string, number>()
  const propWriteChains = new Map<string, Promise<void>>()
  const characterRelations = new Map<string, EntityRelation>()
  const locationRelations = new Map<string, EntityRelation>()
  const worldSettings = new Map<string, WorldSetting>()
  const worldSettingVersions = new Map<string, number>()
  const pendingWorldSettingWrites = new Map<string, number>()
  const worldSettingWriteChains = new Map<string, Promise<void>>()
  const listeners = new Set<() => void>()
  const pendingWrites = new Set<Promise<void>>()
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

  async function getJson<T>(path: string): Promise<T> {
    const response = await fetchFn(`${base}${path}`)
    if (response.status !== 200) {
      await throwIfDramaMissing(response)
      throw new Error(`HttpEntityStore: GET ${path} failed with status ${response.status}`)
    }
    return (await response.json()) as T
  }

  // Per-kind reloaders replace server-owned state and propagate deletions.
  // World settings and props additionally preserve entries with in-flight or newer writes.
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
    locations: async () => {
      const dto = await getJson<LocationListDto>('/locations')
      replaceMap(locations, dto.locations)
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
    locationRelations: async () => {
      const dto = await getJson<RelationListDto>('/locations/relations')
      replaceMap(locationRelations, dto.relations)
    },
    worldSettings: async () => {
      const versionsAtStart = new Map(worldSettingVersions)
      const pendingAtStart = new Set(pendingWorldSettingWrites.keys())
      const dto = await getJson<WorldSettingListDto>('/world-settings')
      const next = new Map<string, WorldSetting>()
      for (const setting of dto.worldSettings) next.set(setting.id, setting)
      const ids = new Set([...versionsAtStart.keys(), ...worldSettingVersions.keys()])
      for (const id of ids) {
        const changed = versionsAtStart.get(id) !== worldSettingVersions.get(id)
        if (!changed && !pendingAtStart.has(id) && !pendingWorldSettingWrites.has(id)) continue
        const local = worldSettings.get(id)
        if (local === undefined) next.delete(id)
        else next.set(id, local)
      }
      replaceMap(worldSettings, [...next.values()])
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
    const write = persist().catch((error: unknown) => {
      if (previous === undefined) map.delete(id)
      else map.set(id, previous)
      notify()
      notifyWriteError(error)
    })
    pendingWrites.add(write)
    void write.finally(() => pendingWrites.delete(write))
  }

  function writeWorldSetting(
    id: string,
    next: WorldSetting | undefined,
    persist: () => Promise<void>,
  ): void {
    if (next === undefined && !worldSettings.has(id)) return
    const version = (worldSettingVersions.get(id) ?? 0) + 1
    worldSettingVersions.set(id, version)
    pendingWorldSettingWrites.set(id, (pendingWorldSettingWrites.get(id) ?? 0) + 1)
    if (next === undefined) worldSettings.delete(id)
    else worldSettings.set(id, next)
    notify()

    let pendingReleased = false
    const releasePending = () => {
      if (pendingReleased) return
      pendingReleased = true
      const pending = (pendingWorldSettingWrites.get(id) ?? 1) - 1
      if (pending === 0) pendingWorldSettingWrites.delete(id)
      else pendingWorldSettingWrites.set(id, pending)
    }
    const previousWrite = worldSettingWriteChains.get(id) ?? Promise.resolve()
    const write = previousWrite.catch(() => {}).then(persist)
      .catch(async (error: unknown) => {
        if (worldSettingVersions.get(id) === version) {
          releasePending()
          worldSettingVersions.delete(id)
          try {
            await refresh(['worldSettings'])
          } catch {}
        }
        notifyWriteError(error)
      })
      .finally(releasePending)
    worldSettingWriteChains.set(id, write)
    const cleanup = () => {
      if (worldSettingWriteChains.get(id) === write) worldSettingWriteChains.delete(id)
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
    const write = previousWrite.catch(() => {}).then(persist)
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

  const entityPath = (kind: 'characters' | 'locations', id: string): string =>
    `/${kind}/${encodeURIComponent(id)}`
  const relationPath = (kind: 'characters' | 'locations', id: string): string =>
    `/${kind}/relations/${encodeURIComponent(id)}`

  return {
    ready,
    getCharacters: () => [...characters.values()],
    getCharacter: (id) => characters.get(id),
    getLocations: () => [...locations.values()],
    getLocation: (id) => locations.get(id),
    getProps: () => [...props.values()],
    getProp: (id) => props.get(id),
    upsertCharacter: (character) =>
      writeThrough(characters, character.id, character, () =>
        send('PUT', entityPath('characters', character.id), character),
      ),
    upsertLocation: (location) =>
      writeThrough(locations, location.id, location, () =>
        send('PUT', entityPath('locations', location.id), location),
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
      writeThrough(characters, id, undefined, () => send('DELETE', entityPath('characters', id))),
    deleteLocation: (id) =>
      writeThrough(locations, id, undefined, () => send('DELETE', entityPath('locations', id))),
    getWorldSettings: () => [...worldSettings.values()],
    getWorldSetting: (id) => worldSettings.get(id),
    upsertWorldSetting: (setting) =>
      writeWorldSetting(setting.id, setting, () =>
        send('PUT', `/world-settings/${encodeURIComponent(setting.id)}`, setting),
      ),
    deleteWorldSetting: (id) =>
      writeWorldSetting(id, undefined, () =>
        send('DELETE', `/world-settings/${encodeURIComponent(id)}`),
      ),
    getCharacterRelations: () => [...characterRelations.values()],
    getLocationRelations: () => [...locationRelations.values()],
    upsertCharacterRelation: (relation) =>
      writeThrough(characterRelations, relation.id, relation, () =>
        send('PUT', relationPath('characters', relation.id), relation),
      ),
    deleteCharacterRelation: (id) =>
      writeThrough(characterRelations, id, undefined, () =>
        send('DELETE', relationPath('characters', id)),
      ),
    upsertLocationRelation: (relation) =>
      writeThrough(locationRelations, relation.id, relation, () =>
        send('PUT', relationPath('locations', relation.id), relation),
      ),
    deleteLocationRelation: (id) =>
      writeThrough(locationRelations, id, undefined, () =>
        send('DELETE', relationPath('locations', id)),
      ),
    refresh,
    flushWrites: async () => {
      while (pendingWrites.size > 0) await Promise.all([...pendingWrites])
    },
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
