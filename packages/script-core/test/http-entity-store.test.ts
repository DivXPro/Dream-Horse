import { describe, expect, test, vi } from 'vitest'
import { createMemoryEntityStore, type EntityStore } from '../src/entity-store.js'
import type { Prop } from '../src/schema.js'
import { createHttpAssetStore, createHttpEntityStore } from '../src/storage/http-entity-store.js'

const pocketWatch: Prop = {
  id: 'prop_watch',
  name: '旧怀表',
  category: '随身物品',
  description: '停在十一点',
  imageAssetId: 'asset_watch',
  createdAt: 1000,
}

/**
 * Response-router fixture standing in for the DreamHorse server: records every
 * request and serves a tiny in-memory prop list (all other entity lists are
 * empty). The mutable `state.props` plays the role of the server-side table,
 * so tests can rewrite "server" data between refresh calls.
 */
function createResponseRouter() {
  const state = { props: [pocketWatch] }
  const requests: { method: string; url: string }[] = []
  const list = (key: string, items: unknown[]) =>
    new Response(JSON.stringify({ [key]: items }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    requests.push({ method, url })
    if (method === 'GET') {
      if (url.endsWith('/props')) return list('props', state.props)
      if (url.endsWith('/characters')) return list('characters', [])
      if (url.endsWith('/sets')) return list('sets', [])
      if (url.endsWith('/characters/relations')) return list('relations', [])
      if (url.endsWith('/sets/relations')) return list('relations', [])
      if (url.endsWith('/worldbuilding-settings')) return list('worldbuildingSettings', [])
      return new Response('not found', { status: 404 })
    }
    if (method === 'PUT' && url.includes('/props/')) {
      const prop = JSON.parse(String(init?.body)) as Prop
      state.props = [...state.props.filter((p) => p.id !== prop.id), prop]
      return new Response(null, { status: 204 })
    }
    if (method === 'DELETE' && url.includes('/props/')) {
      const id = decodeURIComponent(url.split('/props/')[1] ?? '')
      state.props = state.props.filter((p) => p.id !== id)
      return new Response(null, { status: 204 })
    }
    return new Response(null, { status: 204 })
  }
  return { state, requests, fetchFn }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

const imageEntities = [
  {
    kind: 'characters',
    save: (store: EntityStore, name: string) => store.upsertCharacter({ id: 'id', name, color: 'slate', createdAt: 1 }),
    read: (store: EntityStore) => store.getCharacter('id'),
  },
  {
    kind: 'sets',
    save: (store: EntityStore, name: string) => store.upsertSet({ id: 'id', name, createdAt: 1 }),
    read: (store: EntityStore) => store.getSet('id'),
  },
  {
    kind: 'props',
    save: (store: EntityStore, name: string) => store.upsertProp({ id: 'id', name, createdAt: 1 }),
    read: (store: EntityStore) => store.getProp('id'),
  },
] as const

describe.each(imageEntities)('HttpEntityStore $kind', ({ kind, save, read }) => {
  test('a stale list cannot erase a new entity even after its PUT completes', async () => {
    const loading = deferred<void>()
    const list = deferred<Response>()
    const { fetchFn } = createResponseRouter()
    let intercept = false
    const store = createHttpEntityStore('/api', 'w1', (url, init) => {
      if (intercept && String(url).endsWith('/' + kind)) {
        loading.resolve()
        return list.promise
      }
      return fetchFn(url, init)
    })
    await store.ready
    intercept = true
    const refresh = store.refresh([kind])
    await loading.promise
    await save(store, 'new')
    list.resolve(Response.json({ [kind]: [] }))
    await refresh
    expect(read(store)?.name).toBe('new')
  })

  test('reports each PUT outcome and preserves a queued edit when the earlier PUT fails', async () => {
    const first = deferred<Response>()
    const second = deferred<Response>()
    const requests: string[] = []
    const { fetchFn } = createResponseRouter()
    const store = createHttpEntityStore('/api', 'w1', (url, init) => {
      if (init?.method !== 'PUT') return fetchFn(url, init)
      requests.push(JSON.parse(String(init.body)).name)
      return requests.length === 1 ? first.promise : second.promise
    })
    await store.ready
    const errors = vi.fn()
    store.onWriteError(errors)
    const older = save(store, 'first')
    const newer = save(store, 'second')
    expect(read(store)?.name).toBe('second')
    await new Promise<void>((done) => setTimeout(done, 0))
    expect(requests).toEqual(['first'])
    first.resolve(new Response(null, { status: 500 }))
    await expect(older).rejects.toThrow(/500/)
    expect(errors).toHaveBeenCalledTimes(1)
    expect(read(store)?.name).toBe('second')
    second.resolve(new Response(null, { status: 204 }))
    await newer
    expect(requests).toEqual(['first', 'second'])
  })
})

describe('HttpEntityStore props', () => {
  test('an image command waiting on two writes sees an earlier failure even if the later write succeeds', async () => {
    const first = deferred<Response>()
    let putCount = 0
    const { fetchFn } = createResponseRouter()
    const store = createHttpEntityStore('/api', 'w1', (url, init) => {
      if (init?.method === 'PUT' && ++putCount === 1) return first.promise
      return fetchFn(url, init)
    })
    await store.ready
    store.upsertProp({ ...pocketWatch, name: 'first' })
    const newer = store.upsertProp({ ...pocketWatch, name: 'second' })
    const waiting = store.waitForImageEntityWrites!('prop', pocketWatch.id)
    first.resolve(new Response(null, { status: 500 }))
    await expect(waiting).rejects.toThrow(/500/)
    await newer
    await expect(store.waitForImageEntityWrites!('prop', pocketWatch.id)).resolves.toBeUndefined()
    expect(store.getProp(pocketWatch.id)?.name).toBe('second')
  })

  test('loads, upserts, refreshes and deletes props through HTTP', async () => {
    const { state, requests, fetchFn } = createResponseRouter()
    const store = createHttpEntityStore('/api', 'w1', fetchFn)
    await store.ready
    expect(store.getProps()).toEqual([pocketWatch])

    store.upsertProp({ ...pocketWatch, category: '关键道具' })
    expect(store.getProp('prop_watch')?.category).toBe('关键道具')
    await vi.waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({
          method: 'PUT',
          url: '/api/dramas/w1/props/prop_watch',
        }),
      ),
    )

    state.props = []
    await store.refresh(['props'])
    expect(store.getProps()).toEqual([])

    store.upsertProp(pocketWatch)
    store.deleteProp('prop_watch')
    await vi.waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({
          method: 'DELETE',
          url: '/api/dramas/w1/props/prop_watch',
        }),
      ),
    )
  })

  test('memory store deletes a prop and notifies once', () => {
    const store = createMemoryEntityStore({ props: { prop_watch: pocketWatch } })
    const listener = vi.fn()
    store.subscribe(listener)

    store.deleteProp('prop_watch')
    expect(store.getProps()).toEqual([])
    expect(listener).toHaveBeenCalledTimes(1)

    store.deleteProp('prop_watch')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('HttpAssetStore prop_image', () => {
  test('upload forwards type=prop_image and returns the server asset id', async () => {
    const requests: { method: string; url: string }[] = []
    const fetchFn: typeof fetch = async (input, init) => {
      requests.push({ method: init?.method ?? 'POST', url: String(input) })
      return new Response(JSON.stringify({ assetId: 'asset_prop_1' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      })
    }
    const store = createHttpAssetStore('/api', 'w1', fetchFn)
    const { assetId } = await store.upload(new Blob(['x']), 'prop_image')
    expect(assetId).toBe('asset_prop_1')
    expect(requests).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: '/api/dramas/w1/assets?type=prop_image',
      }),
    ])
  })
})
