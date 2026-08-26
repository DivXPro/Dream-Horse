import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { assets } from '../src/db/schema.js'

// 1x1 transparent PNG (generated in setup, never committed as a binary).
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')
const tinyPngPath = join(fixturesDir, 'tiny.png')

let app: FastifyInstance
let assetsDir: string
let tinyPng: Buffer

beforeAll(async () => {
  tinyPng = Buffer.from(TINY_PNG_BASE64, 'base64')
  mkdirSync(fixturesDir, { recursive: true })
  writeFileSync(tinyPngPath, tinyPng)
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-test-assets-'))
  app = await buildServer({ dbPath: ':memory:', assetsDir })
})

afterAll(async () => {
  await app.close()
  rmSync(assetsDir, { recursive: true, force: true })
  rmSync(tinyPngPath, { force: true })
})

function multipartPayload(filename: string, contentType: string, data: Buffer) {
  const boundary = '----dreamloom-test-boundary'
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
        `Content-Type: ${contentType}\r\n\r\n`,
    ),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return { body, contentType: `multipart/form-data; boundary=${boundary}` }
}

async function upload(workspaceId: string, type: string) {
  const { body, contentType } = multipartPayload('tiny.png', 'image/png', tinyPng)
  return app.inject({
    method: 'POST',
    url: `/api/workspaces/${workspaceId}/assets?type=${type}`,
    headers: { 'content-type': contentType },
    payload: body,
  })
}

test('POST upload returns assetId, mines 1x1 dimensions, stores row and file', async () => {
  const res = await upload('w1', 'character_avatar')
  expect(res.statusCode).toBe(200)
  const { assetId } = res.json()
  expect(typeof assetId).toBe('string')

  const rows = await app.db.select().from(assets).where(eq(assets.id, assetId))
  expect(rows).toHaveLength(1)
  const row = rows[0]!
  expect(row).toMatchObject({
    workspaceId: 'w1',
    type: 'character_avatar',
    mimeType: 'image/png',
    width: 1,
    height: 1,
  })
  expect(existsSync(row.storagePath)).toBe(true)
  expect(readFileSync(row.storagePath).equals(tinyPng)).toBe(true)
})

test('GET returns the uploaded bytes with the stored content-type', async () => {
  const { assetId } = (await upload('w1', 'location_image')).json()
  const res = await app.inject({
    method: 'GET',
    url: `/api/workspaces/w1/assets/${assetId}`,
  })
  expect(res.statusCode).toBe(200)
  expect(res.headers['content-type']).toBe('image/png')
  expect(res.rawPayload.equals(tinyPng)).toBe(true)
})

test('POST with invalid type query returns 400', async () => {
  const res = await upload('w1', 'bogus_type')
  expect(res.statusCode).toBe(400)
  expect(res.json().error.code).toBe('INVALID_TYPE')
})

test('POST without a file returns 400', async () => {
  const boundary = '----dreamloom-test-boundary'
  const res = await app.inject({
    method: 'POST',
    url: '/api/workspaces/w1/assets?type=character_avatar',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.from(`--${boundary}--\r\n`),
  })
  expect(res.statusCode).toBe(400)
  expect(res.json().error.code).toBe('MISSING_FILE')
})

test('GET of an unknown asset id returns 404', async () => {
  const res = await app.inject({
    method: 'GET',
    url: '/api/workspaces/w1/assets/asset_nope',
  })
  expect(res.statusCode).toBe(404)
  expect(res.json().error.code).toBe('NOT_FOUND')
})

test('assets are isolated per workspace (cross-workspace GET returns 404)', async () => {
  const { assetId } = (await upload('w-iso', 'character_avatar')).json()
  const own = await app.inject({
    method: 'GET',
    url: `/api/workspaces/w-iso/assets/${assetId}`,
  })
  expect(own.statusCode).toBe(200)
  const other = await app.inject({
    method: 'GET',
    url: `/api/workspaces/w-other/assets/${assetId}`,
  })
  expect(other.statusCode).toBe(404)
  expect(other.json().error.code).toBe('NOT_FOUND')
})

test('POST over the multipart limit returns 413 with the standard error envelope', async () => {
  // Tiny test-local limit keeps the oversize payload cheap (4 KiB cap, 8 KiB body).
  const limited = await buildServer({
    dbPath: ':memory:',
    assetsDir: mkdtempSync(join(tmpdir(), 'dreamloom-test-assets-limited-')),
    maxUploadBytes: 4 * 1024,
  })
  try {
    const oversize = Buffer.alloc(8 * 1024, 0xab)
    const { body, contentType } = multipartPayload('big.bin', 'application/octet-stream', oversize)
    const res = await limited.inject({
      method: 'POST',
      url: '/api/workspaces/w1/assets?type=character_avatar',
      headers: { 'content-type': contentType },
      payload: body,
    })
    expect(res.statusCode).toBe(413)
    expect(res.json().error.code).toBe('FILE_TOO_LARGE')
  } finally {
    await limited.close()
    rmSync(limited.assetsDir, { recursive: true, force: true })
  }
})

test('POST accepts storyboard_shot type', async () => {
  const res = await upload('w1', 'storyboard_shot')
  expect(res.statusCode).toBe(200)
  const { assetId } = res.json()
  expect(typeof assetId).toBe('string')
})
