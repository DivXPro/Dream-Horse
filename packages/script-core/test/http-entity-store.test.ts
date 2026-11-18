import { describe, expect, test, vi } from 'vitest'
import { createMemoryEntityStore } from '../src/entity-store.js'
import type { Character, Prop } from '../src/schema.js'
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
 * Response-router fixture standing in for the DreamLoom server: records every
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
      if (url.endsWith('/locations')) return list('locations', [])
      if (url.endsWith('/characters/relations')) return list('relations', [])
      if (url.endsWith('/locations/relations')) return list('relations', [])
      if (url.endsWith('/world-settings')) return list('worldSettings', [])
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

describe('HttpEntityStore write draining', () => {
  test('flushWrites waits for the latest character write before look persistence', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const character: Character = { id: 'character_1', name: '林萧', color: 'slate', createdAt: 1 }
    const fetchFn: typeof fetch = async (input, init) => {
      if (init?.method === 'PUT' && String(input).endsWith('/characters/character_1')) {
        await gate
        return new Response(null, { status: 204 })
      }
      return new Response(JSON.stringify({
        characters: [character], locations: [], props: [], relations: [], worldSettings: [],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const store = createHttpEntityStore('/api', 'w1', fetchFn)
    await store.ready
    store.upsertCharacter({ ...character, bio: '新的小传' })
    let flushed = false
    const draining = store.flushWrites().then(() => { flushed = true })
    await Promise.resolve()
    expect(flushed).toBe(false)
    release()
    await draining
    expect(store.getCharacter('character_1')?.bio).toBe('新的小传')
  })
})

describe('HttpEntityStore props', () => {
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
