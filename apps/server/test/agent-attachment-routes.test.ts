import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const WS = 'drama_attachments'
let app: FastifyInstance
let tmp: string
let storage: ReturnType<typeof createLocalObjectStorage>

function attachmentBase(sessionId: string) {
  return `/api/dramas/${WS}/agent/sessions/${sessionId}/attachments`
}

function multipartBody(filename: string, contentType: string, data: Buffer) {
  const boundary = '----dreamloom-attachment-boundary'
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

async function createSession(instance: FastifyInstance = app) {
  const res = await instance.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
  expect(res.statusCode).toBe(200)
  return res.json().session as { id: string }
}

async function uploadFixture(filename: string, instance: FastifyInstance = app) {
  const session = await createSession(instance)
  const { body, contentType } = multipartBody(filename, 'text/plain', Buffer.from('fixture-bytes'))
  const uploaded = await instance.inject({
    method: 'POST',
    url: attachmentBase(session.id),
    headers: { 'content-type': contentType },
    payload: body,
  })
  expect(uploaded.statusCode).toBe(201)
  return { session, attachment: uploaded.json().attachment as { id: string } }
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'agent-attachment-routes-'))
  storage = createLocalObjectStorage(join(tmp, 'assets'))
  app = await buildServer({ dbPath: ':memory:', assetStorage: storage })
  await registerTestDramas(app, [WS])
})

afterAll(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true })
})

test('uploads, lists, downloads and deletes a session attachment', async () => {
  const session = await createSession()
  const { body, contentType } = multipartBody('note.txt', 'text/plain', Buffer.from('hello'))
  const uploaded = await app.inject({
    method: 'POST',
    url: attachmentBase(session.id),
    headers: { 'content-type': contentType },
    payload: body,
  })
  expect(uploaded.statusCode).toBe(201)
  const { attachment } = uploaded.json()
  expect(attachment).toMatchObject({ originalName: 'note.txt', mimeType: 'text/plain', sizeBytes: 5 })
  expect(attachment.storageKey).toBeUndefined()
  expect(new URL(attachment.downloadUrl).pathname).toBe(`${attachmentBase(session.id)}/${attachment.id}/content`)

  const list = await app.inject({ method: 'GET', url: attachmentBase(session.id) })
  expect(list.statusCode).toBe(200)
  expect(list.json().attachments).toHaveLength(1)

  const downloaded = await app.inject({ method: 'GET', url: new URL(attachment.downloadUrl).pathname })
  expect(downloaded.statusCode).toBe(200)
  expect(downloaded.headers['content-type']).toBe('text/plain')
  expect(downloaded.headers['x-content-type-options']).toBe('nosniff')
  expect(downloaded.headers['content-disposition']).toContain('attachment')
  expect(downloaded.rawPayload.toString()).toBe('hello')

  const deleted = await app.inject({ method: 'DELETE', url: `${attachmentBase(session.id)}/${attachment.id}` })
  expect(deleted.statusCode).toBe(204)
  expect((await app.inject({ method: 'GET', url: attachmentBase(session.id) })).json().attachments).toHaveLength(0)
})

test('archiving a session keeps its attachment bytes', async () => {
  const { session, attachment } = await uploadFixture('archive.txt')
  const archived = await app.inject({
    method: 'PATCH',
    url: `/api/dramas/${WS}/agent/sessions/${session.id}`,
    payload: { archived: true },
  })
  expect(archived.statusCode).toBe(200)
  expect(await storage.get(`agent-attachments/${WS}/${session.id}/${attachment.id}`)).not.toBeNull()
})

test('isolates sessions and enforces file and session byte limits', async () => {
  const { session, attachment } = await uploadFixture('private.txt')
  const other = await createSession()
  const foreignUrl = `${attachmentBase(other.id)}/${attachment.id}/content`
  expect((await app.inject({ method: 'GET', url: foreignUrl })).statusCode).toBe(404)
  expect((await app.inject({ method: 'DELETE', url: `${attachmentBase(other.id)}/${attachment.id}` })).statusCode).toBe(404)
  // Own session still reaches its bytes.
  expect((await app.inject({ method: 'GET', url: `${attachmentBase(session.id)}/${attachment.id}/content` })).statusCode).toBe(200)

  const limitedDir = mkdtempSync(join(tmpdir(), 'agent-attachment-limits-'))
  const limited = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(limitedDir),
    agentAttachmentLimits: { maxBytes: 4, maxPerMessage: 2, maxSessionBytes: 6, textInlineMaxBytes: 4 },
  })
  await registerTestDramas(limited, [WS])
  try {
    const limitedSession = await createSession(limited)
    const oversize = multipartBody('big.txt', 'text/plain', Buffer.alloc(5))
    expect((await limited.inject({ method: 'POST', url: attachmentBase(limitedSession.id), headers: { 'content-type': oversize.contentType }, payload: oversize.body })).statusCode).toBe(413)
    const small = multipartBody('small.txt', 'text/plain', Buffer.alloc(4))
    expect((await limited.inject({ method: 'POST', url: attachmentBase(limitedSession.id), headers: { 'content-type': small.contentType }, payload: small.body })).statusCode).toBe(201)
    const quota = await limited.inject({ method: 'POST', url: attachmentBase(limitedSession.id), headers: { 'content-type': small.contentType }, payload: small.body })
    expect(quota.statusCode).toBe(413)
    expect(quota.json().error.code).toBe('ATTACHMENT_QUOTA_EXCEEDED')
  } finally {
    await limited.close()
    rmSync(limitedDir, { recursive: true, force: true })
  }
})
