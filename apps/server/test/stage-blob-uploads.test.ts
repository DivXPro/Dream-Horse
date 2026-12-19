import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import { buildServer } from '../src/server.js'
import { dramaMembers, scene3dBlobs } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

let dir: string
let app: FastifyInstance
const storage = () => app.storage

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'dreamloom-blob-uploads-'))
  app = await buildServer({
    dbPath: join(dir, 'app.db'),
    principalProvider: {
      async resolve(request) {
        return {
          userId: String(request.headers['x-test-user'] ?? LOCAL_USER_ID),
          actorType: 'user',
          scopes: [],
        }
      },
    },
    assetStorage: createLocalObjectStorage(join(dir, 'assets')),
  })
  await registerTestDramas(app, ['w1', 'w2'])
})

afterAll(async () => {
  try {
    await app?.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

const root = (dramaId: string) => `/api/dramas/${dramaId}/stage-library`

function sha256(data: Buffer) {
  return createHash('sha256').update(data).digest('hex')
}

async function begin(
  dramaId: string,
  data: Buffer,
  options: { chunkSize?: number; user?: string; mimeType?: string; sha?: string } = {},
) {
  return app.inject({
    method: 'POST',
    url: `${root(dramaId)}/uploads`,
    headers: { 'x-test-user': options.user ?? LOCAL_USER_ID },
    payload: {
      sizeBytes: data.byteLength,
      sha256: options.sha ?? sha256(data),
      mimeType: options.mimeType ?? 'model/gltf-binary',
      ...(options.chunkSize !== undefined ? { chunkSize: options.chunkSize } : {}),
    },
  })
}

async function putChunk(
  dramaId: string,
  uploadId: string,
  index: number,
  data: Buffer,
  options: { user?: string; sha?: string } = {},
) {
  return app.inject({
    method: 'PUT',
    url: `${root(dramaId)}/uploads/${uploadId}/chunks/${index}`,
    headers: {
      'content-type': 'application/octet-stream',
      'x-test-user': options.user ?? LOCAL_USER_ID,
      ...(options.sha ? { 'x-chunk-sha256': options.sha } : {}),
    },
    payload: data,
  })
}

async function uploadChunks(dramaId: string, uploadId: string, data: Buffer, chunkSize: number) {
  for (let index = 0; index * chunkSize < data.byteLength; index++) {
    const chunk = data.subarray(index * chunkSize, Math.min(data.byteLength, (index + 1) * chunkSize))
    const response = await putChunk(dramaId, uploadId, index, chunk, { sha: sha256(chunk) })
    expect(response.statusCode, response.body).toBe(200)
  }
}

test('retries missing and corrupted chunks, verifies the whole digest and dedupes completed blobs', async () => {
  const data = randomBytes(1024 * 1024 + 137)
  const chunkSize = 512 * 1024
  const started = await begin('w1', data, { chunkSize })
  expect(started.statusCode, started.body).toBe(201)
  const { uploadId, chunkCount } = started.json()
  expect(chunkCount).toBe(3)

  const incomplete = await app.inject({
    method: 'POST',
    url: `${root('w1')}/uploads/${uploadId}/complete`,
  })
  expect(incomplete.statusCode).toBe(409)
  expect(incomplete.json().error).toMatchObject({ code: 'UPLOAD_INCOMPLETE', missing: [0, 1, 2] })

  const first = data.subarray(0, chunkSize)
  expect((await putChunk('w1', uploadId, 0, first, { sha: '0'.repeat(64) })).statusCode).toBe(422)
  expect((await putChunk('w1', uploadId, 0, first.subarray(0, 10))).statusCode).toBe(422)
  expect((await putChunk('w1', uploadId, 9, first)).statusCode).toBe(422)
  await uploadChunks('w1', uploadId, data, chunkSize)

  const completed = await app.inject({
    method: 'POST',
    url: `${root('w1')}/uploads/${uploadId}/complete`,
  })
  expect(completed.statusCode, completed.body).toBe(200)
  const { blobId } = completed.json()
  expect(blobId).toBe(sha256(data))
  expect((await storage().get(`stage/uploads/${uploadId}/chunk-0`))).toBeNull()

  const replay = await app.inject({
    method: 'POST',
    url: `${root('w1')}/uploads/${uploadId}/complete`,
  })
  expect(replay.json()).toEqual({ blobId, completed: true })
  const status = await app.inject({ method: 'GET', url: `${root('w1')}/uploads/${uploadId}` })
  expect(status.json()).toMatchObject({ completed: true, blobId })

  const entryId = 'entry-chunked'
  const referenced = await app.inject({
    method: 'PUT',
    url: `${root('w1')}/entries/${entryId}`,
    payload: {
      entry: { id: entryId, kind: 'model', name: 'Chunked', blobId },
      blobRefs: [{ blobId, role: 'model' }],
    },
  })
  expect(referenced.statusCode, referenced.body).toBe(204)
  const read = await app.inject({ method: 'GET', url: `${root('w1')}/blobs/${blobId}` })
  expect(read.statusCode).toBe(200)
  expect(sha256(read.rawPayload)).toBe(blobId)
  const rows = await app.db.select().from(scene3dBlobs).where(eq(scene3dBlobs.id, blobId))
  expect(rows).toHaveLength(1)
  expect(rows[0]!.sizeBytes).toBe(data.byteLength)

  const second = await begin('w1', data, { chunkSize })
  await uploadChunks('w1', second.json().uploadId, data, chunkSize)
  const duplicate = await app.inject({
    method: 'POST',
    url: `${root('w1')}/uploads/${second.json().uploadId}/complete`,
  })
  expect(duplicate.json().blobId).toBe(blobId)
  expect(await app.db.select().from(scene3dBlobs).where(eq(scene3dBlobs.id, blobId))).toHaveLength(1)
})

test.each([5, 20, 50])('accepts a valid %i MiB chunked upload with default chunk sizing', async (mib) => {
  const data = randomBytes(mib * 1024 * 1024)
  const started = await begin('w1', data)
  expect(started.statusCode, started.body).toBe(201)
  const { uploadId, chunkSize, chunkCount } = started.json()
  expect(chunkSize).toBe(4 * 1024 * 1024)
  expect(chunkCount).toBe(Math.ceil(data.byteLength / chunkSize))
  await uploadChunks('w1', uploadId, data, chunkSize)
  const completed = await app.inject({
    method: 'POST',
    url: `${root('w1')}/uploads/${uploadId}/complete`,
  })
  expect(completed.statusCode, completed.body).toBe(200)
  const blobId = completed.json().blobId
  expect(blobId).toBe(sha256(data))
  expect(sha256((await storage().get(`stage/${blobId}`))!)).toBe(blobId)
})

test('rejects a corrupted final digest and allows cancellation cleanup', async () => {
  const data = randomBytes(600 * 1024)
  const started = await begin('w1', data, { chunkSize: 256 * 1024, sha: 'a'.repeat(64) })
  const { uploadId } = started.json()
  await uploadChunks('w1', uploadId, data, 256 * 1024)
  const completed = await app.inject({
    method: 'POST',
    url: `${root('w1')}/uploads/${uploadId}/complete`,
  })
  expect(completed.statusCode).toBe(422)
  expect(completed.json().error.code).toBe('UPLOAD_CHECKSUM_MISMATCH')
  expect(await storage().get(`stage/uploads/${uploadId}/manifest.json`)).not.toBeNull()
  const cancelled = await app.inject({
    method: 'DELETE',
    url: `${root('w1')}/uploads/${uploadId}`,
  })
  expect(cancelled.statusCode).toBe(204)
  expect(await storage().get(`stage/uploads/${uploadId}/manifest.json`)).toBeNull()
  for (let index = 0; index < 3; index++) {
    expect(await storage().get(`stage/uploads/${uploadId}/chunk-${index}`)).toBeNull()
  }
})

test('isolates uploads by drama, user and edit role', async () => {
  const data = randomBytes(300 * 1024)
  const started = await begin('w1', data, { chunkSize: 256 * 1024 })
  const { uploadId } = started.json()
  const chunk = data.subarray(0, 256 * 1024)
  expect((await putChunk('w1', uploadId, 0, chunk)).statusCode).toBe(200)

  expect((await app.inject({ method: 'GET', url: `${root('w2')}/uploads/${uploadId}` })).statusCode).toBe(404)
  expect((await putChunk('w2', uploadId, 1, data.subarray(256 * 1024))).statusCode).toBe(404)
  expect((await app.inject({ method: 'POST', url: `${root('w2')}/uploads/${uploadId}/complete` })).statusCode).toBe(404)

  await app.db.insert(dramaMembers).values([
    { dramaId: 'w1', userId: 'editor', role: 'editor', createdAt: Date.now() },
    { dramaId: 'w1', userId: 'viewer', role: 'viewer', createdAt: Date.now() },
  ])
  expect((await app.inject({
    method: 'GET',
    url: `${root('w1')}/uploads/${uploadId}`,
    headers: { 'x-test-user': 'editor' },
  })).statusCode).toBe(404)
  expect((await begin('w1', data, { chunkSize: 256 * 1024, user: 'viewer' })).statusCode).toBe(403)
  expect((await app.inject({
    method: 'DELETE',
    url: `${root('w1')}/uploads/${uploadId}`,
    headers: { 'x-test-user': 'editor' },
  })).statusCode).toBe(404)
})

test('resumes a persisted upload manifest after a server restart', async () => {
  const data = randomBytes(700 * 1024)
  const chunkSize = 256 * 1024
  const started = await begin('w1', data, { chunkSize })
  const { uploadId } = started.json()
  const first = data.subarray(0, chunkSize)
  expect((await putChunk('w1', uploadId, 0, first, { sha: sha256(first) })).statusCode).toBe(200)

  const reopened = await buildServer({
    dbPath: join(dir, 'app.db'),
    principalProvider: {
      async resolve() {
        return { userId: LOCAL_USER_ID, actorType: 'user', scopes: [] }
      },
    },
    assetStorage: createLocalObjectStorage(join(dir, 'assets')),
  })
  try {
    const status = await reopened.inject({ method: 'GET', url: `${root('w1')}/uploads/${uploadId}` })
    expect(status.statusCode).toBe(200)
    expect(status.json()).toMatchObject({ completed: false, chunkCount: 3 })
    for (let index = 1; index < 3; index++) {
      const chunk = data.subarray(index * chunkSize, Math.min(data.byteLength, (index + 1) * chunkSize))
      const uploaded = await reopened.inject({
        method: 'PUT',
        url: `${root('w1')}/uploads/${uploadId}/chunks/${index}`,
        headers: { 'content-type': 'application/octet-stream', 'x-chunk-sha256': sha256(chunk) },
        payload: chunk,
      })
      expect(uploaded.statusCode, uploaded.body).toBe(200)
    }
    const done = await reopened.inject({ method: 'POST', url: `${root('w1')}/uploads/${uploadId}/complete` })
    expect(done.statusCode, done.body).toBe(200)
    expect(done.json().blobId).toBe(sha256(data))
  } finally {
    await reopened.close()
  }
})
