import type { EntityRelation, EntityStore } from '../entity-store.js'
import type { Character, Location, Prop } from '../schema.js'

/**
 * Asset store backed by the DreamLoom server's asset routes
 * (`<baseUrl>/workspaces/<workspaceId>/assets`). `url()` is a pure local
 * string concat — asset bytes are fetched by the browser/<img> directly.
 */
export interface AssetStore {
  upload(
    file: Blob,
    type: 'character_avatar' | 'character_styling' | 'location_image' | 'storyboard_shot',
  ): Promise<{ assetId: string }>
  url(assetId: string): string
}

type CharacterListDto = { characters: Character[] }
type LocationListDto = { locations: Location[] }
type RelationListDto = { relations: EntityRelation[] }

/**
 * EntityStore backed by the DreamLoom server's entity routes
 * (`<baseUrl>/workspaces/<workspaceId>/characters|locations[/relations]`).
 *
 * Write-through semantics (pinned by the EntityStore contract): upserts and
 * deletes mutate the local cache and notify subscribers SYNCHRONOUSLY, then
 * persist to the server in the background. If the write fails, the cache is
 * rolled back to the previous entry, subscribers are notified again, and the
 * error is delivered to `onWriteError` listeners. Deleting an id that is not
 * in the cache is a no-op (no notify, no HTTP write), matching the memory
 * implementation.
 *
 * Props have no server route (they live in the document, not the entity
 * tables), so they are kept cache-only here.
 */
export function createHttpEntityStore(
  baseUrl: string,
  workspaceId: string,
  fetchFn: typeof fetch = fetch,
): EntityStore {
  const root = baseUrl.replace(/\/+$/, '')
  const base = `${root}/workspaces/${encodeURIComponent(workspaceId)}`

  const characters = new Map<string, Character>()
  const locations = new Map<string, Location>()
  const props = new Map<string, Prop>()
  const characterRelations = new Map<string, EntityRelation>()
  const locationRelations = new Map<string, EntityRelation>()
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
      throw new Error(`HttpEntityStore: ${method} ${path} failed with status ${response.status}`)
    }
  }

  async function getJson<T>(path: string): Promise<T> {
    const response = await fetchFn(`${base}${path}`)
    if (response.status !== 200) {
      throw new Error(`HttpEntityStore: GET ${path} failed with status ${response.status}`)
    }
    return (await response.json()) as T
  }

  const ready = (async () => {
    const [characterList, locationList, characterRelationList, locationRelationList] =
      await Promise.all([
        getJson<CharacterListDto>('/characters'),
        getJson<LocationListDto>('/locations'),
        getJson<RelationListDto>('/characters/relations'),
        getJson<RelationListDto>('/locations/relations'),
      ])
    for (const character of characterList.characters) characters.set(character.id, character)
    for (const location of locationList.locations) locations.set(location.id, location)
    for (const relation of characterRelationList.relations) {
      characterRelations.set(relation.id, relation)
    }
    for (const relation of locationRelationList.relations) {
      locationRelations.set(relation.id, relation)
    }
  })()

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
    // Cache-only: props ride on the document, not the entity routes.
    upsertProp: (prop) => {
      props.set(prop.id, prop)
      notify()
    },
    deleteCharacter: (id) =>
      writeThrough(characters, id, undefined, () => send('DELETE', entityPath('characters', id))),
    deleteLocation: (id) =>
      writeThrough(locations, id, undefined, () => send('DELETE', entityPath('locations', id))),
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
  workspaceId: string,
  fetchFn: typeof fetch = fetch,
): AssetStore {
  const root = baseUrl.replace(/\/+$/, '')
  const base = `${root}/workspaces/${encodeURIComponent(workspaceId)}`
  return {
    async upload(file, type) {
      const form = new FormData()
      form.append('file', file)
      const response = await fetchFn(`${base}/assets?type=${type}`, {
        method: 'POST',
        body: form,
      })
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`HttpAssetStore: POST /assets failed with status ${response.status}`)
      }
      return (await response.json()) as { assetId: string }
    },
    url: (assetId) => `${base}/assets/${assetId}`,
  }
}
