import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'

let app: FastifyInstance
let tmp: string
let dramaId: string
beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'dreamloom-tenancy-'))
  app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(join(tmp, 'assets')) })
  const created = await app.inject({ method: 'POST', url: '/api/dramas', payload: { name: '显式 ID 剧本' } })
  dramaId = created.json<{ id: string }>().id
})
afterAll(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true })
})

test('未注册的工作区一律 404 DRAMA_NOT_FOUND(读/写路由同等)', async () => {
  const read = await app.inject({ method: 'GET', url: '/api/dramas/drama_nope/characters' })
  expect(read.statusCode).toBe(404)
  expect(read.json().error.code).toBe('DRAMA_NOT_FOUND')

  const write = await app.inject({ method: 'POST', url: '/api/dramas/drama_nope/agent/sessions' })
  expect(write.statusCode).toBe(404)
  expect(write.json().error.code).toBe('DRAMA_NOT_FOUND')
})

test('工作区必须显式创建;无 dramaId 的路由不受影响', async () => {
  const list = await app.inject({ method: 'GET', url: '/api/dramas' })
  expect(list.json<{ dramas: { id: string }[] }>().dramas).toHaveLength(1)
  const res = await app.inject({ method: 'GET', url: `/api/dramas/${dramaId}/characters` })
  expect(res.statusCode).toBe(200)

  const health = await app.inject({ method: 'GET', url: '/api/health' })
  expect(health.statusCode).toBe(200)
})
