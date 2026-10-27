import { afterEach, expect, test, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDb } from '../src/db/index.js'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { AgentAttachmentService } from '../src/agent/attachments/service.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { createLocalObjectStorage } from '../src/storage/local.js'

const migrationsFolder = new URL('../drizzle', import.meta.url).pathname

const limits = { maxBytes: 1024, maxPerMessage: 2, maxSessionBytes: 2048, textInlineMaxBytes: 64 }

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'agent-attachments-'))
  tempDirs.push(dir)
  const db = createDb(':memory:', migrationsFolder)
  const storage = createLocalObjectStorage(dir)
  const sessions = new AgentSessionsStore(db)
  const session = await sessions.create('w1', LOCAL_USER_ID)
  return { db, storage, sessions, session }
}

test('upload persists bytes and metadata without exposing a caller-selected path', async () => {
  const { db, storage, session } = await fixture()
  const service = new AgentAttachmentService({ db, storage, presignTtlSeconds: 60, limits })
  const scope = { workspaceId: 'w1', userId: LOCAL_USER_ID, sessionId: session.id }
  const row = await service.upload(scope, { originalName: '../note.txt', mimeType: 'text/plain', data: Buffer.from('hello') })
  expect(row.storageKey).toBe(`agent-attachments/w1/${session.id}/${row.id}`)
  expect(await storage.get(row.storageKey)).toEqual(Buffer.from('hello'))
  expect((await service.read(scope, row.id)).data.toString()).toBe('hello')
  await expect(service.getMetadata({ ...scope, sessionId: 'other' }, row.id)).rejects.toMatchObject({ code: 'ATTACHMENT_NOT_FOUND' })
})

test('delete refuses a persisted message reference and deletes an unreferenced upload', async () => {
  const { db, storage, session, sessions } = await fixture()
  const service = new AgentAttachmentService({ db, storage, presignTtlSeconds: 60, limits })
  const scope = { workspaceId: 'w1', userId: LOCAL_USER_ID, sessionId: session.id }
  const row = await service.upload(scope, { originalName: 'note.txt', mimeType: 'text/plain', data: Buffer.from('hello') })
  const url = `https://evil.invalid/api/workspaces/w1/agent/sessions/${session.id}/attachments/${row.id}/content`
  await sessions.putMessages('w1', LOCAL_USER_ID, session.id, [{ id: 'm1', role: 'user', parts: [{ type: 'file', url, mediaType: 'text/plain', filename: 'note.txt' }] }])
  await expect(service.delete(scope, row.id)).rejects.toMatchObject({ code: 'ATTACHMENT_IN_USE' })
  await sessions.putMessages('w1', LOCAL_USER_ID, session.id, [])
  await service.delete(scope, row.id)
  expect(await storage.get(row.storageKey)).toBeNull()
})

test('quota, insert compensation and session cleanup preserve lifecycle invariants', async () => {
  const { db, storage, session, sessions } = await fixture()
  const service = new AgentAttachmentService({ db, storage, presignTtlSeconds: 60, limits })
  const scope = { workspaceId: 'w1', userId: LOCAL_USER_ID, sessionId: session.id }
  await expect(service.upload(scope, { originalName: 'big.txt', mimeType: 'text/plain', data: Buffer.alloc(1025) })).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' })
  await service.upload(scope, { originalName: 'a.txt', mimeType: 'text/plain', data: Buffer.alloc(1024) })
  await service.upload(scope, { originalName: 'b.txt', mimeType: 'text/plain', data: Buffer.alloc(1024) })
  await expect(service.upload(scope, { originalName: 'c.txt', mimeType: 'text/plain', data: Buffer.from('x') })).rejects.toMatchObject({ code: 'ATTACHMENT_QUOTA_EXCEEDED' })

  const lifecycle = await fixture()
  const lifecycleService = new AgentAttachmentService({ db: lifecycle.db, storage: lifecycle.storage, presignTtlSeconds: 60, limits })
  const lifecycleScope = { workspaceId: 'w1', userId: LOCAL_USER_ID, sessionId: lifecycle.session.id }
  const put = vi.spyOn(lifecycle.storage, 'put')
  vi.spyOn(lifecycleService['repo'], 'insert').mockRejectedValueOnce(new Error('db failed'))
  await expect(lifecycleService.upload(lifecycleScope, { originalName: 'c.txt', mimeType: 'text/plain', data: Buffer.from('x') })).rejects.toThrow('db failed')
  expect(await lifecycle.storage.get(put.mock.calls.at(-1)![0])).toBeNull()

  const row = await lifecycleService.upload(lifecycleScope, { originalName: 'd.txt', mimeType: 'text/plain', data: Buffer.from('x') })
  await lifecycleService.deleteForSession(lifecycleScope)
  expect(await lifecycle.storage.get(row.storageKey)).toBeNull()
  expect(await lifecycle.sessions.getMessages('w1', LOCAL_USER_ID, lifecycle.session.id)).toBeNull()
})
