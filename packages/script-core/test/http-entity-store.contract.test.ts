import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { buildServer } from '@dreamloom/server/src/server.js'
import { createLocalObjectStorage } from '@dreamloom/server/src/storage/local.js'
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
  const store = createHttpEntityStore(baseUrl, `w-${crypto.randomUUID()}`)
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
    const store = createHttpAssetStore(baseUrl, `w-${crypto.randomUUID()}`)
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
