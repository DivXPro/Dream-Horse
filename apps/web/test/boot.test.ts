// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '@dreamloom/server/src/server.js'
import { createLocalObjectStorage } from '@dreamloom/server/src/storage/local.js'
import { bootApp } from '../src/boot.js'

/** Boots an explicitly registered, empty script without applying any fixture data. */

let app: FastifyInstance
let dataDir: string
let origin: string
let workspaceId = ''

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'dreamloom-boot-test-'))
  app = await buildServer({
    dbPath: join(dataDir, 'app.db'),
    assetStorage: createLocalObjectStorage(join(dataDir, 'assets')),
  })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const address = app.server.address()
  if (address === null || typeof address === 'string') throw new Error('no address')
  origin = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  await app.close()
  rmSync(dataDir, { recursive: true, force: true })
})

/** bootApp uses relative `/api` URLs; node fetch needs them absolutized. */
const apiFetch: typeof fetch = (input, init) =>
  fetch(new URL(String(input), origin), init as RequestInit)

/** Simulates the crash window: doc writes pass, entity writes fail. */
const entityKillingFetch: typeof fetch = (input, init) => {
  const url = String(input)
  const method = (init?.method ?? 'GET').toUpperCase()
  const isEntityWrite =
    method !== 'GET' && (url.includes('/characters') || url.includes('/locations'))
  if (isEntityWrite) return Promise.resolve(new Response('boom', { status: 500 }))
  return apiFetch(input, init)
}

async function serverCharacters(): Promise<{ characters: { name: string }[] }> {
  const res = await fetch(`${origin}/api/workspaces/${workspaceId}/characters`)
  return (await res.json()) as { characters: { name: string }[] }
}

beforeAll(async () => {
  const created = await apiFetch('/api/workspaces', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Boot 测试剧本' }),
  })
  expect(created.status).toBe(201)
  const body = (await created.json()) as { id: string }
  workspaceId = body.id
})

test('新建工作区启动后为空白剧本，不播种默认示例内容', async () => {
  const boot = await bootApp(workspaceId, entityKillingFetch)
  expect(boot.workspaceId).toBe(workspaceId)
  expect(boot.session.getEpisodeIds()).toHaveLength(1)
  expect(boot.entityStore.getCharacters()).toHaveLength(0)
  expect(boot.entityStore.getLocations()).toHaveLength(0)
  expect((await serverCharacters()).characters).toHaveLength(0)

  const restored = await bootApp(workspaceId, apiFetch)
  expect(restored.workspaceId).toBe(workspaceId)
  expect(restored.entityStore.getCharacters()).toHaveLength(0)
})
