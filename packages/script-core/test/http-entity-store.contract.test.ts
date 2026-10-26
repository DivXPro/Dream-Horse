import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { buildServer } from '@dreamloom/server/src/server.js'
import { createLocalObjectStorage } from '@dreamloom/server/src/storage/local.js'
import { registerWorkspace } from '@dreamloom/server/src/tenancy.js'
import { describeEntityStoreContract } from './contracts/entity-store.contract.js'
import { createHttpAssetStore, createHttpEntityStore } from '../src/storage/http-entity-store.js'

let baseUrl = ''
let assetsDir = ''
let app: Awaited<ReturnType<typeof buildServer>>

beforeAll(async () => {
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-http-entity-store-assets-'))
  app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(assetsDir) })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const address = app.server.address()
  if (typeof address === 'string' || !address) throw new Error('no address')
  baseUrl = `http://127.0.0.1:${address.port}/api`
})

afterAll(async () => {
  await app.close()
  rmSync(assetsDir, { recursive: true, force: true })
})

// All contract cases share one server; each store binds a fresh workspace id so
// no data leaks between cases. The seed is applied through the store's own
// write-through upserts — cache updates are synchronous, so the seeded reads
// below stay implementation-agnostic (no direct route calls here).
describeEntityStoreContract('http', async (seed) => {
  // tenancy 钩子对未注册工作区一律 404,每个用例的独立工作区先注册。
  const workspaceId = `w-${crypto.randomUUID()}`
  await registerWorkspace(app.db, workspaceId)
  const store = createHttpEntityStore(baseUrl, workspaceId)
  await store.ready
  for (const character of Object.values(seed?.characters ?? {})) store.upsertCharacter(character)
  for (const location of Object.values(seed?.locations ?? {})) store.upsertLocation(location)
  for (const prop of Object.values(seed?.props ?? {})) store.upsertProp(prop)
  return { store, close: async () => {} }
})

// 1x1 transparent PNG (same fixture bytes as the server's asset route test).
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

describe('HttpAssetStore', () => {
  test('upload posts multipart form data and returns the server asset id', async () => {
    const workspaceId = `w-${crypto.randomUUID()}`
    await registerWorkspace(app.db, workspaceId)
    const store = createHttpAssetStore(baseUrl, workspaceId)
    const bytes = Buffer.from(TINY_PNG_BASE64, 'base64')
    const { assetId } = await store.upload(new Blob([bytes], { type: 'image/png' }), 'character_avatar')
    expect(typeof assetId).toBe('string')
    expect(assetId).not.toBe('')
  })

  test('url() synchronously concatenates baseUrl, workspace id and asset id', () => {
    const workspaceId = `w-${crypto.randomUUID()}`
    const store = createHttpAssetStore(baseUrl, workspaceId)
    expect(store.url('asset_123')).toBe(`${baseUrl}/workspaces/${workspaceId}/assets/asset_123`)
  })

  test('upload rejects when the server responds non-2xx', async () => {
    const failingFetch: typeof fetch = async () => new Response('nope', { status: 500 })
    const store = createHttpAssetStore(baseUrl, `w-${crypto.randomUUID()}`, failingFetch)
    await expect(store.upload(new Blob(['x']), 'location_image')).rejects.toThrow(/500/)
  })
})

// refresh() is the sync path for server-side writes that bypass the store
// (agent tools, other clients): these cases write DIRECTLY via the entity
// routes, then assert the store converges on refresh.
describe('HttpEntityStore refresh', () => {
  function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (reason?: unknown) => void
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise
      reject = rejectPromise
    })
    return { promise, resolve, reject }
  }

  async function makeWorkspace(fetchFn: typeof fetch = fetch) {
    const workspaceId = `w-${crypto.randomUUID()}`
    await registerWorkspace(app.db, workspaceId)
    const store = createHttpEntityStore(baseUrl, workspaceId, fetchFn)
    await store.ready
    return { workspaceId, store }
  }

  async function putDirect(workspaceId: string, kind: 'characters' | 'locations', entity: { id: string }) {
    const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/${kind}/${entity.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(entity),
    })
    expect(response.status).toBe(204)
  }

  async function deleteDirect(workspaceId: string, kind: 'characters' | 'locations', id: string) {
    const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/${kind}/${id}`, {
      method: 'DELETE',
    })
    expect(response.status).toBe(204)
  }

  const character = (id: string) => ({ id, name: '阿黎', color: 'slate', createdAt: 1 })
  const location = (id: string) => ({ id, name: '天台', createdAt: 1 })
  const worldSetting = (id: string, sortOrder = 0) => ({
    id, name: '核心规则', content: '魔法需要代价', sortOrder, createdAt: 1,
  })

  test('ready initially loads existing world settings', async () => {
    const workspaceId = `w-${crypto.randomUUID()}`
    await registerWorkspace(app.db, workspaceId)
    const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/world-settings/world_ready`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(worldSetting('world_ready')),
    })
    expect(response.status).toBe(204)
    const store = createHttpEntityStore(baseUrl, workspaceId)
    await store.ready
    expect(store.getWorldSetting('world_ready')?.name).toBe('核心规则')
  })

  test('refresh(worldSettings) picks up route writes and deletions', async () => {
    const { workspaceId, store } = await makeWorkspace()
    const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/world-settings/world_r1`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(worldSetting('world_r1')),
    })
    expect(response.status).toBe(204)
    await store.refresh(['worldSettings'])
    expect(store.getWorldSetting('world_r1')?.content).toBe('魔法需要代价')

    await fetch(`${baseUrl}/workspaces/${workspaceId}/world-settings/world_r1`, { method: 'DELETE' })
    await store.refresh(['worldSettings'])
    expect(store.getWorldSetting('world_r1')).toBeUndefined()
  })

  async function makeExistingWorldSettingStore(id: string, fetchFn: typeof fetch) {
    const workspaceId = `w-${crypto.randomUUID()}`
    await registerWorkspace(app.db, workspaceId)
    const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/world-settings/${id}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...worldSetting(id), name: '原值' }),
    })
    expect(response.status).toBe(204)
    const store = createHttpEntityStore(baseUrl, workspaceId, fetchFn)
    await store.ready
    return store
  }

  test('failed world setting write rolls back and reports onWriteError', async () => {
    const workspaceId = `w-${crypto.randomUUID()}`
    await registerWorkspace(app.db, workspaceId)
    const failingFetch: typeof fetch = (input, init) =>
      init?.method === 'PUT' && String(input).includes('/world-settings/')
        ? Promise.resolve(new Response('nope', { status: 500 }))
        : fetch(input, init)
    const store = createHttpEntityStore(baseUrl, workspaceId, failingFetch)
    await store.ready
    const errors: unknown[] = []
    store.onWriteError((error) => { errors.push(error) })
    store.upsertWorldSetting(worldSetting('world_fail'))
    expect(store.getWorldSetting('world_fail')).toBeDefined()
    await vi.waitFor(() => expect(errors).toHaveLength(1))
    expect(store.getWorldSetting('world_fail')).toBeUndefined()
  })

  test('refresh preserves an upsert made while its stale response is in flight', async () => {
    const refreshStarted = deferred<void>()
    const refreshResponse = deferred<Response>()
    const putResponse = deferred<Response>()
    let deferRefresh = false
    const controlledFetch: typeof fetch = (input, init) => {
      const url = String(input)
      if (deferRefresh && url.endsWith('/world-settings')) {
        refreshStarted.resolve()
        return refreshResponse.promise
      }
      if (init?.method === 'PUT' && url.includes('/world-settings/world_refresh_race')) {
        return putResponse.promise
      }
      return fetch(input, init)
    }
    const { store } = await makeWorkspace(controlledFetch)
    deferRefresh = true
    const refreshing = store.refresh(['worldSettings'])
    await refreshStarted.promise

    store.upsertWorldSetting({ ...worldSetting('world_refresh_race'), name: '新值' })
    refreshResponse.resolve(new Response(JSON.stringify({ worldSettings: [] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    }))
    await refreshing

    expect(store.getWorldSetting('world_refresh_race')?.name).toBe('新值')
    putResponse.resolve(new Response(null, { status: 204 }))
  })

  test('an older failed PUT does not roll back a newer world setting value', async () => {
    const firstPut = deferred<Response>()
    const secondPut = deferred<Response>()
    let putCount = 0
    const controlledFetch: typeof fetch = (input, init) => {
      if (init?.method === 'PUT' && String(input).includes('/world-settings/world_put_race')) {
        putCount += 1
        return putCount === 1 ? firstPut.promise : secondPut.promise
      }
      return fetch(input, init)
    }
    const { store } = await makeWorkspace(controlledFetch)
    const errors: unknown[] = []
    let notifications = 0
    store.onWriteError((error) => { errors.push(error) })
    store.subscribe(() => { notifications += 1 })

    store.upsertWorldSetting({ ...worldSetting('world_put_race'), name: '旧写入' })
    store.upsertWorldSetting({ ...worldSetting('world_put_race'), name: '新值' })
    expect(notifications).toBe(2)
    firstPut.resolve(new Response('nope', { status: 500 }))
    await vi.waitFor(() => expect(errors).toHaveLength(1))

    expect(store.getWorldSetting('world_put_race')?.name).toBe('新值')
    expect(notifications).toBe(2)
    secondPut.resolve(new Response(null, { status: 204 }))
  })

  test('world setting writes serialize per id and the server retains the newest value', async () => {
    const firstPut = deferred<void>()
    const secondPut = deferred<void>()
    const secondPutStarted = deferred<void>()
    const completions: string[] = []
    let putCount = 0
    const controlledFetch: typeof fetch = async (input, init) => {
      if (init?.method === 'PUT' && String(input).includes('/world-settings/world_write_queue')) {
        putCount += 1
        if (putCount === 1) await firstPut.promise
        else {
          secondPutStarted.resolve()
          await secondPut.promise
        }
        const response = await fetch(input, init)
        completions.push(String(JSON.parse(String(init.body)).name))
        return response
      }
      return fetch(input, init)
    }
    const { workspaceId, store } = await makeWorkspace(controlledFetch)

    store.upsertWorldSetting({ ...worldSetting('world_write_queue'), name: 'A' })
    store.upsertWorldSetting({ ...worldSetting('world_write_queue'), name: 'B' })
    await vi.waitFor(() => expect(putCount).toBe(1))
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(putCount).toBe(1)
    firstPut.resolve()
    await secondPutStarted.promise
    secondPut.resolve()

    await vi.waitFor(async () => {
      const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/world-settings`)
      const dto = await response.json()
      expect(dto.worldSettings[0]?.name).toBe('B')
    })
    expect(completions).toEqual(['A', 'B'])
    expect(store.getWorldSetting('world_write_queue')?.name).toBe('B')
  })

  test('two failed world setting writes converge locally and remotely to the original value', async () => {
    const firstPut = deferred<void>()
    let putCount = 0
    const controlledFetch: typeof fetch = async (input, init) => {
      if (init?.method === 'PUT' && String(input).includes('/world-settings/world_double_fail')) {
        putCount += 1
        if (putCount === 1) await firstPut.promise
        return new Response('nope', { status: 500 })
      }
      return fetch(input, init)
    }
    const workspaceId = `w-${crypto.randomUUID()}`
    await registerWorkspace(app.db, workspaceId)
    const original = await fetch(`${baseUrl}/workspaces/${workspaceId}/world-settings/world_double_fail`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...worldSetting('world_double_fail'), name: '原值' }),
    })
    expect(original.status).toBe(204)
    const store = createHttpEntityStore(baseUrl, workspaceId, controlledFetch)
    await store.ready
    const errors: unknown[] = []
    store.onWriteError((error) => { errors.push(error) })

    store.upsertWorldSetting({ ...worldSetting('world_double_fail'), name: 'A' })
    store.upsertWorldSetting({ ...worldSetting('world_double_fail'), name: 'B' })
    await vi.waitFor(() => expect(putCount).toBeGreaterThan(0))
    await new Promise<void>((resolve) => setImmediate(resolve))
    firstPut.resolve()
    await vi.waitFor(() => expect(errors).toHaveLength(2))

    expect(store.getWorldSetting('world_double_fail')?.name).toBe('原值')
    const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/world-settings`)
    const dto = await response.json()
    expect(dto.worldSettings[0]?.name).toBe('原值')
    expect(putCount).toBe(2)
  })

  test('a write made during failure reconciliation stays pending through later refreshes', async () => {
    const failureRefresh = deferred<void>()
    const failureRefreshStarted = deferred<void>()
    const secondPut = deferred<void>()
    const secondPutStarted = deferred<void>()
    let deferFailureRefresh = false
    let putCount = 0
    const controlledFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      if (init?.method === 'PUT' && url.includes('/world-settings/world_reconcile_race')) {
        putCount += 1
        if (putCount === 1) return new Response('nope', { status: 500 })
        secondPutStarted.resolve()
        await secondPut.promise
        return fetch(input, init)
      }
      if (deferFailureRefresh && init?.method === undefined && url.endsWith('/world-settings')) {
        deferFailureRefresh = false
        failureRefreshStarted.resolve()
        await failureRefresh.promise
      }
      return fetch(input, init)
    }
    const store = await makeExistingWorldSettingStore('world_reconcile_race', controlledFetch)
    const errors: unknown[] = []
    store.onWriteError((error) => { errors.push(error) })

    deferFailureRefresh = true
    store.upsertWorldSetting({ ...worldSetting('world_reconcile_race'), name: 'A' })
    await failureRefreshStarted.promise
    store.upsertWorldSetting({ ...worldSetting('world_reconcile_race'), name: 'B' })
    failureRefresh.resolve()
    await secondPutStarted.promise
    await store.refresh(['worldSettings'])

    expect(store.getWorldSetting('world_reconcile_race')?.name).toBe('B')
    expect(errors).toHaveLength(1)
    secondPut.resolve()
  })

  test('an older failed DELETE does not restore over a newer world setting value', async () => {
    const deleteResponse = deferred<Response>()
    const putResponse = deferred<Response>()
    const controlledFetch: typeof fetch = (input, init) => {
      const url = String(input)
      if (init?.method === 'DELETE' && url.includes('/world-settings/world_delete_race')) {
        return deleteResponse.promise
      }
      if (init?.method === 'PUT' && url.includes('/world-settings/world_delete_race')) {
        return putResponse.promise
      }
      return fetch(input, init)
    }
    const store = await makeExistingWorldSettingStore('world_delete_race', controlledFetch)
    const errors: unknown[] = []
    store.onWriteError((error) => { errors.push(error) })

    store.deleteWorldSetting('world_delete_race')
    store.upsertWorldSetting({ ...worldSetting('world_delete_race'), name: '新值' })
    deleteResponse.resolve(new Response('nope', { status: 500 }))
    await vi.waitFor(() => expect(errors).toHaveLength(1))

    expect(store.getWorldSetting('world_delete_race')?.name).toBe('新值')
    putResponse.resolve(new Response(null, { status: 204 }))
  })

  test('failed world setting update restores the existing value', async () => {
    const putResponse = deferred<Response>()
    const controlledFetch: typeof fetch = (input, init) =>
      init?.method === 'PUT' && String(input).includes('/world-settings/world_update_fail')
        ? putResponse.promise
        : fetch(input, init)
    const store = await makeExistingWorldSettingStore('world_update_fail', controlledFetch)
    const errors: unknown[] = []
    store.onWriteError((error) => { errors.push(error) })

    store.upsertWorldSetting({ ...worldSetting('world_update_fail'), name: '更新值' })
    expect(store.getWorldSetting('world_update_fail')?.name).toBe('更新值')
    putResponse.resolve(new Response('nope', { status: 500 }))
    await vi.waitFor(() => expect(errors).toHaveLength(1))

    expect(store.getWorldSetting('world_update_fail')?.name).toBe('原值')
  })

  test('failed world setting DELETE restores the existing value', async () => {
    const deleteResponse = deferred<Response>()
    const controlledFetch: typeof fetch = (input, init) =>
      init?.method === 'DELETE' && String(input).includes('/world-settings/world_delete_fail')
        ? deleteResponse.promise
        : fetch(input, init)
    const store = await makeExistingWorldSettingStore('world_delete_fail', controlledFetch)
    const errors: unknown[] = []
    store.onWriteError((error) => { errors.push(error) })

    store.deleteWorldSetting('world_delete_fail')
    expect(store.getWorldSetting('world_delete_fail')).toBeUndefined()
    deleteResponse.resolve(new Response('nope', { status: 500 }))
    await vi.waitFor(() => expect(errors).toHaveLength(1))

    expect(store.getWorldSetting('world_delete_fail')?.name).toBe('原值')
  })

  test('prop writes serialize per id even when the later completion is released first', async () => {
    const firstPut = deferred<void>()
    const secondPut = deferred<void>()
    const secondPutStarted = deferred<void>()
    const completions: string[] = []
    let putCount = 0
    const controlledFetch: typeof fetch = async (input, init) => {
      if (init?.method === 'PUT' && String(input).includes('/props/prop_write_queue')) {
        putCount += 1
        if (putCount === 1) await firstPut.promise
        else {
          secondPutStarted.resolve()
          await secondPut.promise
        }
        const response = await fetch(input, init)
        completions.push(String(JSON.parse(String(init.body)).name))
        return response
      }
      return fetch(input, init)
    }
    const { workspaceId, store } = await makeWorkspace(controlledFetch)

    store.upsertProp({ id: 'prop_write_queue', name: 'A', createdAt: 1 })
    store.upsertProp({ id: 'prop_write_queue', name: 'B', createdAt: 1 })
    await vi.waitFor(() => expect(putCount).toBe(1))
    secondPut.resolve()
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(putCount).toBe(1)
    firstPut.resolve()
    await secondPutStarted.promise

    await vi.waitFor(async () => {
      const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/props`)
      const dto = await response.json()
      expect(dto.props[0]?.name).toBe('B')
    })
    expect(completions).toEqual(['A', 'B'])
    expect(store.getProp('prop_write_queue')?.name).toBe('B')
  })

  test('an older failed prop PUT cannot roll back the newer successful value', async () => {
    const firstPut = deferred<Response>()
    const secondPut = deferred<Response>()
    const secondPutStarted = deferred<void>()
    let putCount = 0
    const controlledFetch: typeof fetch = async (input, init) => {
      if (init?.method === 'PUT' && String(input).includes('/props/prop_put_race')) {
        putCount += 1
        if (putCount === 1) return firstPut.promise
        secondPutStarted.resolve()
        await secondPut.promise
        return fetch(input, init)
      }
      return fetch(input, init)
    }
    const { workspaceId, store } = await makeWorkspace(controlledFetch)
    const errors: unknown[] = []
    let notifications = 0
    store.onWriteError((error) => { errors.push(error) })
    store.subscribe(() => { notifications += 1 })

    store.upsertProp({ id: 'prop_put_race', name: '旧写入', createdAt: 1 })
    store.upsertProp({ id: 'prop_put_race', name: '新值', createdAt: 1 })
    await vi.waitFor(() => expect(putCount).toBe(1))
    secondPut.resolve(new Response(null, { status: 204 }))
    firstPut.resolve(new Response('nope', { status: 500 }))
    await vi.waitFor(() => expect(errors).toHaveLength(1))
    await secondPutStarted.promise

    await vi.waitFor(async () => {
      const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/props`)
      const dto = await response.json()
      expect(dto.props[0]?.name).toBe('新值')
    })
    expect(store.getProp('prop_put_race')?.name).toBe('新值')
    expect(notifications).toBe(2)
  })

  test('refresh preserves a prop upsert made while its stale response is in flight', async () => {
    const refreshStarted = deferred<void>()
    const refreshResponse = deferred<Response>()
    const putResponse = deferred<Response>()
    let deferRefresh = false
    const controlledFetch: typeof fetch = (input, init) => {
      const url = String(input)
      if (deferRefresh && url.endsWith('/props')) {
        refreshStarted.resolve()
        return refreshResponse.promise
      }
      if (init?.method === 'PUT' && url.includes('/props/prop_refresh_race')) {
        return putResponse.promise
      }
      return fetch(input, init)
    }
    const { store } = await makeWorkspace(controlledFetch)
    deferRefresh = true
    const refreshing = store.refresh(['props'])
    await refreshStarted.promise

    store.upsertProp({ id: 'prop_refresh_race', name: '新值', createdAt: 1 })
    refreshResponse.resolve(new Response(JSON.stringify({ props: [] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    }))
    await refreshing

    expect(store.getProp('prop_refresh_race')?.name).toBe('新值')
    putResponse.resolve(new Response(null, { status: 204 }))
  })

  test('refresh() picks up characters written directly via the routes', async () => {
    const { workspaceId, store } = await makeWorkspace()
    expect(store.getCharacter('character_r1')).toBeUndefined()
    await putDirect(workspaceId, 'characters', character('character_r1'))
    await store.refresh()
    expect(store.getCharacter('character_r1')?.name).toBe('阿黎')
  })

  test('refresh(kinds) only reloads the requested kinds', async () => {
    const { workspaceId, store } = await makeWorkspace()
    await putDirect(workspaceId, 'characters', character('character_r2'))
    await putDirect(workspaceId, 'locations', location('location_r2'))

    await store.refresh(['characters'])
    expect(store.getCharacter('character_r2')).toBeDefined()
    expect(store.getLocation('location_r2')).toBeUndefined()

    await store.refresh(['locations'])
    expect(store.getLocation('location_r2')?.name).toBe('天台')
  })

  test('refresh propagates deletions (replace, not merge)', async () => {
    const { workspaceId, store } = await makeWorkspace()
    await putDirect(workspaceId, 'characters', character('character_r3'))
    await store.refresh(['characters'])
    expect(store.getCharacter('character_r3')).toBeDefined()

    await deleteDirect(workspaceId, 'characters', 'character_r3')
    await store.refresh(['characters'])
    expect(store.getCharacter('character_r3')).toBeUndefined()
  })

  test('refresh notifies subscribers once even when several kinds reload', async () => {
    const { workspaceId, store } = await makeWorkspace()
    await putDirect(workspaceId, 'characters', character('character_r4'))
    await putDirect(workspaceId, 'locations', location('location_r4'))
    let calls = 0
    store.subscribe(() => {
      calls += 1
    })
    await store.refresh(['characters', 'locations'])
    expect(calls).toBe(1)
  })
})
