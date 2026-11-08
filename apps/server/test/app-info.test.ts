import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import type { ObjectStorage } from '../src/storage/types.js'

const nullStorage: ObjectStorage = {
  async put() {},
  async get() {
    return null
  },
  async delete() {},
  async presignedGetUrl() {
    return null
  },
}

describe('GET /api/app-info', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildServer({
      dbPath: ':memory:',
      assetStorage: nullStorage,
      appVersion: '1.2.3',
      appRuntime: 'desktop',
    })
  })
  afterAll(async () => {
    await app.close()
  })

  test('reports the injected version and runtime', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/app-info' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ version: '1.2.3', runtime: 'desktop' })
  })

  test('defaults to 0.0.0 and web when nothing is injected', async () => {
    const plain = await buildServer({ dbPath: ':memory:', assetStorage: nullStorage })
    try {
      const response = await plain.inject({ method: 'GET', url: '/api/app-info' })
      expect(response.json()).toEqual({ version: '0.0.0', runtime: 'web' })
    } finally {
      await plain.close()
    }
  })
})
