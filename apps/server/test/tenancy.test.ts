import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'

let app: FastifyInstance
let tmp: string
let workspaceId: string
beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'dreamloom-tenancy-'))
  app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(join(tmp, 'assets')) })
  const created = await app.inject({ method: 'POST', url: '/api/workspaces', payload: { name: '显式 ID 剧本' } })
  workspaceId = created.json<{ id: string }>().id
})
afterAll(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true })
})

test('未注册的工作区一律 404 WORKSPACE_NOT_FOUND(读/写路由同等)', async () => {
  const read = await app.inject({ method: 'GET', url: '/api/workspaces/workspace_nope/characters' })
  expect(read.statusCode).toBe(404)
  expect(read.json().error.code).toBe('WORKSPACE_NOT_FOUND')

  const write = await app.inject({ method: 'POST', url: '/api/workspaces/workspace_nope/agent/sessions' })
  expect(write.statusCode).toBe(404)
  expect(write.json().error.code).toBe('WORKSPACE_NOT_FOUND')
})

test('工作区必须显式创建;无 workspaceId 的路由不受影响', async () => {
  const list = await app.inject({ method: 'GET', url: '/api/workspaces' })
  expect(list.json<{ workspaces: { id: string }[] }>().workspaces).toHaveLength(1)
  const res = await app.inject({ method: 'GET', url: `/api/workspaces/${workspaceId}/characters` })
  expect(res.statusCode).toBe(200)

  const health = await app.inject({ method: 'GET', url: '/api/health' })
  expect(health.statusCode).toBe(200)
})
