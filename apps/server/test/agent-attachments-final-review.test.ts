import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { AgentAttachmentService } from '../src/agent/attachments/service.js'
import type { AttachmentScope } from '../src/agent/attachments/types.js'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { createDb } from '../src/db/index.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import type { ObjectStorage } from '../src/storage/types.js'

const migrationsFolder = new URL('../drizzle', import.meta.url).pathname
const tempDirs: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function fixture(limits = { maxBytes: 32, maxPerMessage: 2, maxSessionBytes: 32, textInlineMaxBytes: 64 }) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-attachments-final-'))
  tempDirs.push(dir)
  const db = createDb(':memory:', migrationsFolder)
  const storage = createLocalObjectStorage(dir)
  const sessions = new AgentSessionsStore(db)
  const session = await sessions.create('w1', LOCAL_USER_ID)
  const scope = { workspaceId: 'w1', userId: LOCAL_USER_ID, sessionId: session.id }
  const service = new AgentAttachmentService({ db, storage, limits })
  return { db, storage, sessions, session, scope, service }
}

function signingStorage(data: Buffer | null): ObjectStorage {
  return {
    put: vi.fn(async () => undefined),
    get: vi.fn(async () => data),
    delete: vi.fn(async () => undefined),
    presignedGetUrl: vi.fn(async () => 'https://objects.invalid/presigned'),
  }
}

test('concurrent uploads through separate service instances reserve session quota atomically', async () => {
  const { db, storage, service, scope } = await fixture({ maxBytes: 8, maxPerMessage: 2, maxSessionBytes: 10, textInlineMaxBytes: 64 })
  const otherInstance = new AgentAttachmentService({ db, storage, limits: service.limits })
  const input = { originalName: 'six.bin', mimeType: 'application/octet-stream', data: Buffer.alloc(6, 7) }
  const results = await Promise.allSettled([service.upload(scope, input), otherInstance.upload(scope, input)])
  expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect(results.find((result) => result.status === 'rejected')).toMatchObject({
    reason: { code: 'ATTACHMENT_QUOTA_EXCEEDED' },
  })
  const rows = await service.list(scope)
  expect(rows).toHaveLength(1)
  expect(rows[0]!.sizeBytes).toBe(6)
})

test('failed uploads and metadata deletion release their reserved bytes', async () => {
  const { service, scope, storage } = await fixture({ maxBytes: 4, maxPerMessage: 2, maxSessionBytes: 4, textInlineMaxBytes: 64 })
  vi.spyOn(storage, 'put').mockRejectedValueOnce(new Error('write failed'))
  const input = { originalName: 'four.bin', mimeType: 'application/octet-stream', data: Buffer.alloc(4) }
  await expect(service.upload(scope, input)).rejects.toThrow('write failed')
  const row = await service.upload(scope, input)
  await expect(service.upload(scope, input)).rejects.toMatchObject({ code: 'ATTACHMENT_QUOTA_EXCEEDED' })
  await service.delete(scope, row.id)
  await expect(service.upload(scope, input)).resolves.toMatchObject({ sizeBytes: 4 })
})

test('list rejects missing sessions and every foreign scope coordinate', async () => {
  const { service, scope, sessions } = await fixture()
  const other = await sessions.create('w2', LOCAL_USER_ID)
  const invalidScopes: AttachmentScope[] = [
    { ...scope, sessionId: 'missing' },
    { ...scope, sessionId: other.id },
    { ...scope, workspaceId: 'other-workspace' },
    { ...scope, userId: 'other-user' },
  ]
  for (const invalid of invalidScopes) {
    await expect(service.list(invalid)).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND', statusCode: 404 })
  }
})

test('single deletion succeeds after metadata removal when object deletion fails and logs safe context', async () => {
  const { service, scope, storage } = await fixture()
  const row = await service.upload(scope, { originalName: 'note.txt', mimeType: 'text/plain', data: Buffer.from('hello') })
  vi.spyOn(storage, 'delete').mockRejectedValueOnce(new Error('storage unavailable'))
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

  await expect(service.delete(scope, row.id)).resolves.toBeUndefined()
  await expect(service.getMetadata(scope, row.id)).rejects.toMatchObject({ code: 'ATTACHMENT_NOT_FOUND' })
  expect(error).toHaveBeenCalledWith('[agent-attachments] storage cleanup failed', expect.objectContaining({
    operation: 'attachment.delete',
    storageKey: row.storageKey,
    scope,
  }))
  expect(JSON.stringify(error.mock.calls)).not.toContain('hello')
})

test('upload compensation and session cleanup log storage failures with safe context', async () => {
  const { service, scope, storage } = await fixture()
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(service['repo'], 'insert').mockRejectedValueOnce(new Error('db failed'))
  vi.spyOn(storage, 'delete').mockRejectedValue(new Error('storage unavailable'))
  await expect(service.upload(scope, { originalName: 'a.txt', mimeType: 'text/plain', data: Buffer.from('a') })).rejects.toThrow('db failed')
  expect(error).toHaveBeenCalledWith('[agent-attachments] storage cleanup failed', expect.objectContaining({
    operation: 'attachment.upload.compensate',
    storageKey: expect.stringContaining(`agent-attachments/w1/${scope.sessionId}/`),
    scope,
  }))

  const row = await service.upload(scope, { originalName: 'b.txt', mimeType: 'text/plain', data: Buffer.from('b') })
  await expect(service.deleteForSession(scope)).resolves.toBeUndefined()
  expect(error).toHaveBeenCalledWith('[agent-attachments] storage cleanup failed', expect.objectContaining({
    operation: 'session.delete',
    storageKey: row.storageKey,
    scope,
  }))
})

test('signing backends still download through the service and arbitrary binary bytes survive', async () => {
  const { db, scope } = await fixture()
  const bytes = Buffer.from([0, 255, 1, 128, 65, 0, 254])
  const storage = signingStorage(bytes)
  const service = new AgentAttachmentService({ db, storage })
  const row = await service.upload(scope, { originalName: "qu'ote.bin", mimeType: 'application/octet-stream', data: bytes })
  const downloaded = await service.download(scope, row.id)
  expect(downloaded).toEqual({ kind: 'content', data: bytes, mimeType: 'application/octet-stream', filename: "qu'ote.bin" })
  expect(storage.presignedGetUrl).not.toHaveBeenCalled()
  expect((await service.read(scope, row.id)).data).toEqual(bytes)
})

test('a signing backend with a missing object reports ATTACHMENT_CONTENT_MISSING', async () => {
  const { db, scope } = await fixture()
  const storage = signingStorage(null)
  const service = new AgentAttachmentService({ db, storage })
  const row = await service.upload(scope, { originalName: 'gone.bin', mimeType: 'application/octet-stream', data: Buffer.from('x') })
  await expect(service.download(scope, row.id)).rejects.toMatchObject({ code: 'ATTACHMENT_CONTENT_MISSING', statusCode: 404 })
})
