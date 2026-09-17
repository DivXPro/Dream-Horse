import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { DEFAULT_PRESIGN_TTL_SECONDS } from '../src/storage/index.js'
import type { ObjectStorage } from '../src/storage/types.js'
import { registerTestWorkspaces } from './fixtures/register-workspaces.js'

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

/** ObjectStorage that "signs" every key to a fixed CDN base, recording TTLs. */
function fakePresigningStorage(base: string): {
  storage: ObjectStorage
  requestedTtls: number[]
} {
  const requestedTtls: number[] = []
  return {
    storage: {
      async put() {},
      async get() {
        return null
      },
      async delete() {},
      async presignedGetUrl(key, expiresInSeconds) {
        requestedTtls.push(expiresInSeconds)
        return `${base}/${key}`
      },
    },
    requestedTtls,
  }
}

function multipartPayload(data: Buffer) {
  const boundary = '----dreamloom-redirect-test-boundary'
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="tiny.png"\r\n` +
        `Content-Type: image/png\r\n\r\n`,
    ),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return { body, contentType: `multipart/form-data; boundary=${boundary}` }
}

async function upload(app: FastifyInstance, workspaceId: string) {
  const { body, contentType } = multipartPayload(TINY_PNG)
  return app.inject({
    method: 'POST',
    url: `/api/workspaces/${workspaceId}/assets?type=character_avatar`,
    headers: { 'content-type': contentType },
    payload: body,
  })
}

describe('GET /assets redirects to a presigned URL when the backend signs', () => {
  let app: FastifyInstance
  let requestedTtls: number[]

  beforeAll(async () => {
    const fake = fakePresigningStorage('https://cdn.example')
    requestedTtls = fake.requestedTtls
    app = await buildServer({ dbPath: ':memory:', assetStorage: fake.storage })
    await registerTestWorkspaces(app, ['w-redir', 'w-other'])
  })
  afterAll(async () => {
    await app.close()
  })

  test('returns 302 to the signed URL with the default TTL', async () => {
    const { assetId } = (await upload(app, 'w-redir')).json()
    const res = await app.inject({ method: 'GET', url: `/api/workspaces/w-redir/assets/${assetId}` })
    expect(res.statusCode).toBe(302)
    expect(res.headers.location).toBe(`https://cdn.example/${assetId}`)
    expect(requestedTtls[requestedTtls.length - 1]).toBe(DEFAULT_PRESIGN_TTL_SECONDS)
  })

  test('cross-workspace GET still 404s before any redirect', async () => {
    const { assetId } = (await upload(app, 'w-redir')).json()
    const res = await app.inject({ method: 'GET', url: `/api/workspaces/w-other/assets/${assetId}` })
    expect(res.statusCode).toBe(404)
  })
})

describe('presign TTL is configurable', () => {
  let app: FastifyInstance
  let requestedTtls: number[]

  beforeAll(async () => {
    const fake = fakePresigningStorage('https://cdn.example')
    requestedTtls = fake.requestedTtls
    app = await buildServer({ dbPath: ':memory:', assetStorage: fake.storage, presignTtlSeconds: 60 })
    await registerTestWorkspaces(app, ['w-redir', 'w-other'])
  })
  afterAll(async () => {
    await app.close()
  })

  test('uses the configured lifetime', async () => {
    const { assetId } = (await upload(app, 'w-redir')).json()
    const res = await app.inject({ method: 'GET', url: `/api/workspaces/w-redir/assets/${assetId}` })
    expect(res.statusCode).toBe(302)
    expect(requestedTtls[requestedTtls.length - 1]).toBe(60)
  })
})
