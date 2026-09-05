import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'

let app: FastifyInstance
let assetsDir: string
let storage: ReturnType<typeof createLocalObjectStorage>
beforeAll(async () => {
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-test-assets-'))
  storage = createLocalObjectStorage(assetsDir)
  app = await buildServer({ dbPath: ':memory:', assetStorage: storage })
})
afterAll(async () => {
  await app.close()
  rmSync(assetsDir, { recursive: true, force: true })
})

test('GET /api/health returns ok', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/health' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ ok: true })
})

test('buildServer is idempotent against the same db file (migrations re-run safely)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dreamloom-test-db-'))
  try {
    const dbPath = join(dir, 'app.db')
    const first = await buildServer({ dbPath, assetStorage: storage })
    await first.close()
    const second = await buildServer({ dbPath, assetStorage: storage })
    const res = await second.inject({ method: 'GET', url: '/api/health' })
    expect(res.statusCode).toBe(200)
    await second.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
