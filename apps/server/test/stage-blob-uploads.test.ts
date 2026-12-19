import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
  const url = `${root('w1')}/uploads/${uploadId}?verifyChunks=1`
  const verified = await app.inject({ method: 'GET', url })
  expect(verified.headers['cache-control']).toBe('no-store')
  expect(verified.json()).toMatchObject({
    sha256: sha256(data), mimeType: 'model/gltf-binary', chunks: [sha256(chunk), null],
  })
  expect((await app.inject({ method: 'GET', url: `${root('w2')}/uploads/${uploadId}?verifyChunks=1` })).statusCode).toBe(404)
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
  expect((await app.inject({ method: 'GET', url, headers: { 'x-test-user': 'editor' } })).statusCode).toBe(404)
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

async function startResumeServer(
  workDir: string,
  dbPath: string,
  assets: string,
  clockOffsetMs: number,
) {
  const entry = join(workDir, 'resume-server.mjs')
  writeFileSync(entry, `
import { buildServer } from ${JSON.stringify(new URL('../src/server.ts', import.meta.url).href)}
import { createLocalObjectStorage } from ${JSON.stringify(new URL('../src/storage/local.ts', import.meta.url).href)}

const offset = Number(process.env.DREAMLOOM_RESUME_CLOCK_OFFSET_MS ?? '0')
const realNow = Date.now.bind(Date)
Date.now = () => realNow() + offset
const app = await buildServer({
  dbPath: ${JSON.stringify(dbPath)},
  assetStorage: createLocalObjectStorage(${JSON.stringify(assets)}),
})
const origin = await app.listen({ host: '127.0.0.1', port: 0 })
process.stdout.write('READY ' + origin + '\\n')
const stop = async () => {
  await app.close()
  process.exit(0)
}
process.on('SIGTERM', () => void stop())
process.on('SIGINT', () => void stop())
`)
  const child = spawn(process.execPath, ['--import', 'tsx', entry], {
    cwd: process.cwd(),
    env: { ...process.env, DREAMLOOM_RESUME_CLOCK_OFFSET_MS: String(clockOffsetMs) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return new Promise<{ child: ChildProcess; origin: string }>((resolve, reject) => {
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      reject(new Error(`resume server did not start: ${stderr}`))
    }, 30_000)
    child.stdout!.on('data', (chunk: Buffer) => {
      stdout += chunk.toString()
      const match = /^READY (http:\/\/\S+)$/m.exec(stdout)
      if (!match) return
      clearTimeout(timer)
      resolve({ child, origin: match[1]! })
    })
    child.stderr!.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`resume server exited with code ${code}: ${stderr}`))
    })
  })
}

async function stopResumeServer(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = once(child, 'exit')
  child.kill('SIGTERM')
  await Promise.race([
    exited,
    new Promise<void>((resolve) => setTimeout(resolve, 5_000)),
  ])
  if (child.exitCode === null) child.kill('SIGKILL')
}

test('resumes an interrupted upload in a new process after a long idle period by sending only missing chunks', async () => {
  const work = mkdtempSync(join(tmpdir(), 'dreamloom-blob-resume-'))
  const dbPath = join(work, 'app.db')
  const assets = join(work, 'assets')
  const data = randomBytes(700 * 1024)
  const chunkSize = 256 * 1024
  const digest = sha256(data)
  let first: FastifyInstance | undefined
  let child: ChildProcess | undefined
  try {
    first = await buildServer({ dbPath, assetStorage: createLocalObjectStorage(assets) })
    await registerTestDramas(first, ['w1'])
    const origin = await first.listen({ host: '127.0.0.1', port: 0 })
    const initialRoot = `${origin}/api/dramas/w1/stage-library`
    const started = await fetch(`${initialRoot}/uploads`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sizeBytes: data.byteLength,
        sha256: digest,
        mimeType: 'model/gltf-binary',
        chunkSize,
      }),
    })
    expect(started.status).toBe(201)
    const { uploadId, chunkCount } = await started.json() as { uploadId: string; chunkCount: number }
    expect(chunkCount).toBe(3)
    const firstChunk = data.subarray(0, chunkSize)
    const uploaded = await fetch(`${initialRoot}/uploads/${uploadId}/chunks/0`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        'x-chunk-sha256': sha256(firstChunk),
      },
      body: firstChunk,
    })
    expect(uploaded.status).toBe(200)
    await first.close()
    first = undefined

    const resumed = await startResumeServer(work, dbPath, assets, 45 * 60_000)
    child = resumed.child
    const root = `${resumed.origin}/api/dramas/w1/stage-library`
    const status = await fetch(`${root}/uploads/${uploadId}`)
    expect(status.status).toBe(200)
    expect(await status.json()).toMatchObject({
      uploadId,
      completed: false,
      chunkCount: 3,
      chunkSize,
      expiresAt: expect.any(Number),
    })
    const incomplete = await fetch(`${root}/uploads/${uploadId}/complete`, { method: 'POST' })
    expect(incomplete.status).toBe(409)
    expect(await incomplete.json()).toMatchObject({
      error: { code: 'UPLOAD_INCOMPLETE', missing: [1, 2] },
    })
    for (let index = 1; index < 3; index++) {
      const chunk = data.subarray(index * chunkSize, Math.min(data.byteLength, (index + 1) * chunkSize))
      const response = await fetch(`${root}/uploads/${uploadId}/chunks/${index}`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/octet-stream',
          'x-chunk-sha256': sha256(chunk),
        },
        body: chunk,
      })
      expect(response.status).toBe(200)
    }
    const completed = await fetch(`${root}/uploads/${uploadId}/complete`, { method: 'POST' })
    expect(completed.status).toBe(200)
    expect(await completed.json()).toEqual({ blobId: digest, completed: true })
    const stored = await createLocalObjectStorage(assets).get(`stage/${digest}`)
    expect(stored).not.toBeNull()
    expect(sha256(stored!)).toBe(digest)
  } finally {
    if (first) await first.close().catch(() => {})
    if (child) await stopResumeServer(child)
    rmSync(work, { recursive: true, force: true })
  }
})
