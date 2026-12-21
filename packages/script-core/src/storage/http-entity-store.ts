import type { EntityRefreshKind, EntityRelation, EntityStore } from '../entity-store.js'
import { applySetImageReplacement } from '../entity-image.js'
import { throwIfDramaMissing } from '../errors.js'
import type { Character, Set as DramaSet, Prop, WorldbuildingSetting } from '../schema.js'

/**
 * Asset store backed by the DreamHorse server's asset routes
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
      | 'production_style_reference'
      | 'production_video'
      | 'prop_image'
      | 'reference_audio',
  ): Promise<{ assetId: string }>
  url(assetId: string): string
}

/**
 * EntityStore backed by the DreamHorse server's entity routes
 * (`<baseUrl>/dramas/<dramaId>/characters|sets|props[/relations]|worldbuilding-settings`).
 *
 * Write-through semantics (pinned by the EntityStore contract): upserts and
 * deletes mutate the local cache and notify subscribers SYNCHRONOUSLY, then
 * persist to the server in the background. Writes serialize per collection and id.
 * If the latest write fails, the cache is reconciled from the server,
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

  async function getJson<T>(path: string): Promise<T> {
    const response = await fetchFn(`${base}${path}`)
    if (response.status !== 200) {
      await throwIfDramaMissing(response)
      throw new Error(`HttpEntityStore: GET ${path} failed with status ${response.status}`)
    }
    return (await response.json()) as T
  }

  function collection<T extends { id: string }>(kind: EntityRefreshKind, path: string, field: string = kind) {
    let cache = new Map<string, T>()
    const writes = new Map<string, {
      confirmed: T | undefined
      tail: Promise<void>
      attempts: Set<Promise<void>>
    }>()
    // IDs with writes overlapping the current GET retain their local value,
    // including a deletion or a creation missing from the response.
    let protectedIds: Set<string> | undefined
    const setEntry = (id: string, value: T | undefined) => {
      if (value === undefined) cache.delete(id)
      else cache.set(id, value)
    }

    async function load(): Promise<void> {
      const protectedDuringLoad = new Set(writes.keys())
      protectedIds = protectedDuringLoad
      try {
        const dto = await getJson<Record<string, T[]>>(path)
        if (protectedIds !== protectedDuringLoad) return
        const previous = cache
        cache = new Map(dto[field]!.map((item) => [item.id, item]))
        for (const id of protectedDuringLoad) setEntry(id, previous.get(id))
      } finally {
        if (protectedIds === protectedDuringLoad) protectedIds = undefined
      }
    }

    function write(id: string, next: T | undefined, persist: () => Promise<void>): Promise<void> {
      const queue = writes.get(id) ?? {
        confirmed: cache.get(id), tail: Promise.resolve(), attempts: new Set<Promise<void>>(),
      }
      const result: Promise<void> = queue.tail.catch(() => {}).then(persist).then(
        () => {
          queue.confirmed = next
          if (queue.tail === result) writes.delete(id)
        },
        async (error: unknown) => {
          if (queue.tail === result) {
            writes.delete(id)
            // Multiple attempts may have failed. Roll back to the last
            // confirmed value even if the reconciliation GET also fails.
            setEntry(id, queue.confirmed)
            try {
              await refresh([kind])
            } catch {
              notify()
            }
          }
          notifyWriteError(error)
          throw error
        },
      )
      // Existing fire-and-forget callers receive errors via onWriteError.
      // Callers sequencing a server action can await this specific attempt.
      const release = () => { queue.attempts.delete(result) }
      void result.then(release, release)
      queue.tail = result
      queue.attempts.add(result)
      writes.set(id, queue)
      protectedIds?.add(id)
      setEntry(id, next)
      notify()
      return result
    }

    return {
      load, write,
      get: (id: string) => cache.get(id),
      list: () => [...cache.values()],
      pending: (id: string) => writes.get(id)?.attempts ?? [],
      upsert: (item: T) => write(item.id, item, () => send('PUT', `${path}/${encodeURIComponent(item.id)}`, item)),
      remove: (id: string) => {
        if (cache.has(id)) return write(id, undefined, () => send('DELETE', `${path}/${encodeURIComponent(id)}`))
      },
    }
  }

  const characters = collection<Character>('characters', '/characters')
  const sets = collection<DramaSet>('sets', '/sets')
  const props = collection<Prop>('props', '/props')
  const characterRelations = collection<EntityRelation>('characterRelations', '/characters/relations', 'relations')
  const setRelations = collection<EntityRelation>('setRelations', '/sets/relations', 'relations')
  const worldbuildingSettings = collection<WorldbuildingSetting>('worldbuildingSettings', '/worldbuilding-settings')
  const imageEntities = { character: characters, set: sets, prop: props }
  const loaders = {
    characters: characters.load,
    sets: sets.load,
    props: props.load,
    characterRelations: characterRelations.load,
    setRelations: setRelations.load,
    worldbuildingSettings: worldbuildingSettings.load,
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

  return {
    ready,
    async waitForImageEntityWrites(kind, id) {
      await Promise.all(imageEntities[kind].pending(id))
    },
    getCharacters: characters.list,
    getCharacter: characters.get,
    getSets: sets.list,
    getSet: sets.get,
    getProps: props.list,
    getProp: props.get,
    upsertCharacter: characters.upsert,
    upsertSet: sets.upsert,
    async bindSetStage(id, sceneId) {
      const current = sets.get(id)
      if (!current) return
      const { stageSceneId: _previous, ...set } = current
      const next = sceneId === null ? set : { ...set, stageSceneId: sceneId }
      try {
        await sets.write(id, next, () => send('PUT', `/sets/${encodeURIComponent(id)}/stage`, { sceneId }))
      } finally {
        // Ordinary set writes can overlap a binding change and leave an optimistic copy in the cache.
        await Promise.allSettled(sets.pending(id))
        await refresh(['sets']).catch(() => {})
      }
    },
    async replaceSetImage(id, kind, assetId) {
      const current = sets.get(id)
      const next = current && applySetImageReplacement(current, kind, assetId)
      await sets.write(id, next, () => send('PUT', '/image-gen/entity-image', {
        entityId: id, slot: `set_${kind}`, assetId,
      }))
      // The command updates only the slot. Read back the other fields and
      // dependent views from the same authoritative set used by the server.
      await refresh(['sets'])
    },
    upsertProp: props.upsert,
    deleteProp: props.remove,
    deleteCharacter: characters.remove,
    deleteSet: sets.remove,
    getWorldbuildingSettings: worldbuildingSettings.list,
    getWorldbuildingSetting: worldbuildingSettings.get,
    upsertWorldbuildingSetting: worldbuildingSettings.upsert,
    deleteWorldbuildingSetting: worldbuildingSettings.remove,
    getCharacterRelations: characterRelations.list,
    getSetRelations: setRelations.list,
    upsertCharacterRelation: characterRelations.upsert,
    deleteCharacterRelation: characterRelations.remove,
    upsertSetRelation: setRelations.upsert,
    deleteSetRelation: setRelations.remove,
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
