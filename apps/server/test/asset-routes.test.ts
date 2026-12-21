import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { assets } from '../src/db/schema.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

// 1x1 transparent PNG (generated in setup, never committed as a binary).
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')
const tinyPngPath = join(fixturesDir, 'tiny.png')

let app: FastifyInstance
let assetsDir: string
let storage: ReturnType<typeof createLocalObjectStorage>
let tinyPng: Buffer

beforeAll(async () => {
  tinyPng = Buffer.from(TINY_PNG_BASE64, 'base64')
  mkdirSync(fixturesDir, { recursive: true })
  writeFileSync(tinyPngPath, tinyPng)
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-test-assets-'))
  storage = createLocalObjectStorage(assetsDir)
  app = await buildServer({ dbPath: ':memory:', assetStorage: storage })
  await registerTestDramas(app, ['w1', 'w-del', 'w-iso', 'w-other'])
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

async function upload(dramaId: string, type: string) {
  const { body, contentType } = multipartPayload('tiny.png', 'image/png', tinyPng)
  return app.inject({
    method: 'POST',
    url: `/api/dramas/${dramaId}/assets?type=${type}`,
    headers: { 'content-type': contentType },
    payload: body,
  })
}

test('POST upload returns assetId, mines 1x1 dimensions, stores row and file', async () => {
  const res = await upload('w1', 'character_avatar')
  expect(res.statusCode).toBe(201)
  const { assetId } = res.json()
  expect(typeof assetId).toBe('string')

  const rows = await app.db.select().from(assets).where(eq(assets.id, assetId))
  expect(rows).toHaveLength(1)
  const row = rows[0]!
  expect(row).toMatchObject({
    dramaId: 'w1',
    type: 'character_avatar',
    mimeType: 'image/png',
    width: 1,
    height: 1,
  })
  // Storage key is the asset id; local backend writes to <dir>/<id>.
  const storedPath = join(assetsDir, assetId)
  expect(existsSync(storedPath)).toBe(true)
  expect(readFileSync(storedPath).equals(tinyPng)).toBe(true)
})

test('GET returns the uploaded bytes with the stored content-type', async () => {
  const { assetId } = (await upload('w1', 'set_image')).json()
  const res = await app.inject({
    method: 'GET',
    url: `/api/dramas/w1/assets/${assetId}`,
  })
  expect(res.statusCode).toBe(200)
  expect(res.headers['content-type']).toBe('image/png')
  expect(res.rawPayload.equals(tinyPng)).toBe(true)
})

test('风格参考图在剧目内重复上传共用素材，不在剧目间共享', async () => {
  const image = readFileSync(new URL('../../web/public/production/styles/retro.webp', import.meta.url))
  const { body, contentType } = multipartPayload('retro.webp', 'image/webp', image)
  const uploadStyle = (dramaId: string) => app.inject({
    method: 'POST',
    url: `/api/dramas/${dramaId}/assets?type=production_style_reference`,
    headers: { 'content-type': contentType },
    payload: body,
  })
  const [first, repeated, other] = await Promise.all([uploadStyle('w1'), uploadStyle('w1'), uploadStyle('w-other')])
  expect(first.statusCode).toBe(201)
  expect(repeated.json()).toEqual(first.json())
  expect(other.statusCode).toBe(201)
  expect(other.json().assetId).not.toBe(first.json().assetId)
  const assetUrl = `/api/dramas/w1/assets/${first.json().assetId}`
  const fetched = await app.inject({ method: 'GET', url: assetUrl })
  expect(fetched.headers['content-type']).toBe('image/webp')
  expect(fetched.rawPayload.equals(image)).toBe(true)
  expect((await app.inject({ method: 'GET', url: `/api/dramas/w-other/assets/${first.json().assetId}` })).statusCode).toBe(404)
})

test('production videos are playable assets with byte range support and drama isolation', async () => {
  const video = Buffer.from('test-video-data')
  const { body, contentType } = multipartPayload('take.webm', 'video/webm', video)
  const uploaded = await app.inject({
    method: 'POST',
    url: '/api/dramas/w1/assets?type=production_video',
    headers: { 'content-type': contentType },
    payload: body,
  })
  expect(uploaded.statusCode).toBe(201)
  const { assetId } = uploaded.json()
  const url = `/api/dramas/w1/assets/${assetId}`
  const result = await app.inject({ method: 'GET', url, headers: { range: 'bytes=5-9' } })
  expect(result.statusCode).toBe(206)
  expect(result.headers['content-type']).toBe('video/webm')
  expect(result.headers['content-range']).toBe('bytes 5-9/15')
  expect(result.rawPayload).toEqual(video.subarray(5, 10))
  expect((await app.inject({ method: 'GET', url: `/api/dramas/w-other/assets/${assetId}` })).statusCode).toBe(404)
  expect((await app.inject({ method: 'DELETE', url })).statusCode).toBe(409)
  expect((await upload('w1', 'production_video')).statusCode).toBe(400)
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
    url: '/api/dramas/w1/assets?type=character_avatar',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.from(`--${boundary}--\r\n`),
  })
  expect(res.statusCode).toBe(400)
  expect(res.json().error.code).toBe('MISSING_FILE')
})

test('GET of an unknown asset id returns 404', async () => {
  const res = await app.inject({
    method: 'GET',
    url: '/api/dramas/w1/assets/asset_nope',
  })
  expect(res.statusCode).toBe(404)
  expect(res.json().error.code).toBe('NOT_FOUND')
})

test('assets are isolated per drama (cross-drama GET returns 404)', async () => {
  const { assetId } = (await upload('w-iso', 'character_avatar')).json()
  const own = await app.inject({
    method: 'GET',
    url: `/api/dramas/w-iso/assets/${assetId}`,
  })
  expect(own.statusCode).toBe(200)
  const other = await app.inject({
    method: 'GET',
    url: `/api/dramas/w-other/assets/${assetId}`,
  })
  expect(other.statusCode).toBe(404)
  expect(other.json().error.code).toBe('NOT_FOUND')
})

test('POST over the multipart limit returns 413 with the standard error envelope', async () => {
  // Tiny test-local limit keeps the oversize payload cheap (4 KiB cap, 8 KiB body).
  const limitedDir = mkdtempSync(join(tmpdir(), 'dreamloom-test-assets-limited-'))
  const limited = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(limitedDir),
    maxUploadBytes: 4 * 1024,
  })
  await registerTestDramas(limited, ['w1'])
  try {
    const oversize = Buffer.alloc(8 * 1024, 0xab)
    const { body, contentType } = multipartPayload('big.bin', 'application/octet-stream', oversize)
    const res = await limited.inject({
      method: 'POST',
      url: '/api/dramas/w1/assets?type=character_avatar',
      headers: { 'content-type': contentType },
      payload: body,
    })
    expect(res.statusCode).toBe(413)
    expect(res.json().error.code).toBe('FILE_TOO_LARGE')
  } finally {
    await limited.close()
    rmSync(limitedDir, { recursive: true, force: true })
  }
})

test('POST rejects reference audio larger than 15 MB before storing it', async () => {
  const oversize = Buffer.alloc(15 * 1024 * 1024 + 1, 0xab)
  const { body, contentType } = multipartPayload('voice.mp3', 'audio/mpeg', oversize)
  const res = await app.inject({
    method: 'POST',
    url: '/api/dramas/w1/assets?type=reference_audio',
    headers: { 'content-type': contentType },
    payload: body,
  })
  expect(res.statusCode).toBe(413)
  expect(res.json().error.code).toBe('FILE_TOO_LARGE')
})

test('POST accepts storyboard_shot type', async () => {
  const res = await upload('w1', 'storyboard_shot')
  expect(res.statusCode).toBe(201)
  const { assetId } = res.json()
  expect(typeof assetId).toBe('string')
})

test('POST accepts prop_image type (201, row keeps the type)', async () => {
  const res = await upload('w1', 'prop_image')
  expect(res.statusCode).toBe(201)
  const { assetId } = res.json()
  expect(typeof assetId).toBe('string')
  const rows = await app.db.select().from(assets).where(eq(assets.id, assetId))
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ dramaId: 'w1', type: 'prop_image', mimeType: 'image/png' })
})

test('POST accepts production_image and keeps the asset type', async () => {
  const res = await upload('w1', 'production_image')
  expect(res.statusCode).toBe(201)
  const { assetId } = res.json()
  const rows = await app.db.select().from(assets).where(eq(assets.id, assetId))
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ dramaId: 'w1', type: 'production_image', mimeType: 'image/png' })
})

// ─── DELETE /assets lifecycle ───────────────────────────────────────────────

async function assetRows(assetId: string) {
  return app.db.select().from(assets).where(eq(assets.id, assetId))
}

function characterBody(id: string, avatarAssetId: string) {
  return { id, name: '陈默', color: 'slate', avatarAssetId, createdAt: 1000 }
}

test('DELETE removes an unreferenced asset (row + object)', async () => {
  const { assetId } = (await upload('w-del', 'character_avatar')).json()
  const res = await app.inject({ method: 'DELETE', url: `/api/dramas/w-del/assets/${assetId}` })
  expect(res.statusCode).toBe(204)
  expect(await assetRows(assetId)).toHaveLength(0)
  expect(existsSync(join(assetsDir, assetId))).toBe(false)
})

test('DELETE of an unknown asset returns 404', async () => {
  const res = await app.inject({ method: 'DELETE', url: '/api/dramas/w-del/assets/asset_nope' })
  expect(res.statusCode).toBe(404)
  expect(res.json().error.code).toBe('NOT_FOUND')
})

test('DELETE of an asset still referenced by a character returns 409', async () => {
  const { assetId } = (await upload('w-del', 'character_avatar')).json()
  const put = await app.inject({
    method: 'PUT',
    url: '/api/dramas/w-del/characters/del_char',
    payload: characterBody('del_char', assetId),
  })
  expect(put.statusCode).toBe(204)
  const res = await app.inject({ method: 'DELETE', url: `/api/dramas/w-del/assets/${assetId}` })
  expect(res.statusCode).toBe(409)
  expect(res.json().error.code).toBe('ASSET_IN_USE')
})

test('deleting the referencing character reaps the asset; DELETE then 404s', async () => {
  const { assetId } = (await upload('w-del', 'character_avatar')).json()
  await app.inject({
    method: 'PUT',
    url: '/api/dramas/w-del/characters/del_char2',
    payload: characterBody('del_char2', assetId),
  })
  const delChar = await app.inject({
    method: 'DELETE',
    url: '/api/dramas/w-del/characters/del_char2',
  })
  expect(delChar.statusCode).toBe(204)
  // Orphan reaper removed row + file when the character went away.
  expect(await assetRows(assetId)).toHaveLength(0)
  expect(existsSync(join(assetsDir, assetId))).toBe(false)
  const delAsset = await app.inject({
    method: 'DELETE',
    url: `/api/dramas/w-del/assets/${assetId}`,
  })
  expect(delAsset.statusCode).toBe(404)
})

test('DELETE of a storyboard_shot is refused even when unreferenced', async () => {
  const { assetId } = (await upload('w-del', 'storyboard_shot')).json()
  const res = await app.inject({ method: 'DELETE', url: `/api/dramas/w-del/assets/${assetId}` })
  expect(res.statusCode).toBe(409)
  expect(res.json().error.code).toBe('ASSET_IN_USE')
})

test.each(['production_image', 'production_shot'])(
  'DELETE of CRDT-owned %s keeps the row and object',
  async (type) => {
    const { assetId } = (await upload('w-del', type)).json()
    const res = await app.inject({ method: 'DELETE', url: `/api/dramas/w-del/assets/${assetId}` })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('ASSET_IN_USE')
    expect(await assetRows(assetId)).toHaveLength(1)
    expect(existsSync(join(assetsDir, assetId))).toBe(true)
  },
)

test('DELETE is drama-scoped (cross-drama 404)', async () => {
  const { assetId } = (await upload('w-del', 'character_avatar')).json()
  const res = await app.inject({ method: 'DELETE', url: `/api/dramas/w-other/assets/${assetId}` })
  expect(res.statusCode).toBe(404)
  expect(await assetRows(assetId)).toHaveLength(1)
})
