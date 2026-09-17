import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { DEFAULT_WORKSPACE_ID } from '../src/tenancy.js'

let app: FastifyInstance
let tmp: string
beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'dreamloom-tenancy-'))
  app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(join(tmp, 'assets')) })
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

test('默认工作区已注册,可正常读写;无 workspaceId 的路由不受影响', async () => {
  const res = await app.inject({ method: 'GET', url: `/api/workspaces/${DEFAULT_WORKSPACE_ID}/characters` })
  expect(res.statusCode).toBe(200)

  const health = await app.inject({ method: 'GET', url: '/api/health' })
  expect(health.statusCode).toBe(200)
})
