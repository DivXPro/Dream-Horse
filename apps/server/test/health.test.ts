import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'

let app: FastifyInstance
let assetsDir: string
beforeAll(async () => {
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-test-assets-'))
  app = await buildServer({ dbPath: ':memory:', assetsDir })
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
    const first = await buildServer({ dbPath, assetsDir })
    await first.close()
    const second = await buildServer({ dbPath, assetsDir })
    const res = await second.inject({ method: 'GET', url: '/api/health' })
    expect(res.statusCode).toBe(200)
    await second.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
