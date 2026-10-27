import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import type { UIMessage } from 'ai'
import { createDb } from '../src/db/index.js'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { AgentAttachmentService } from '../src/agent/attachments/service.js'
import { attachmentPath } from '../src/agent/attachments/references.js'
import { resolveAgentAttachmentMessages } from '../src/agent/attachments/message-conversion.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { createLocalObjectStorage } from '../src/storage/local.js'

const migrationsFolder = new URL('../drizzle', import.meta.url).pathname

// 64-byte inline ceiling: small text inlines, a 65-byte file stays a reference.
const limits = { maxBytes: 4096, maxPerMessage: 2, maxSessionBytes: 8192, textInlineMaxBytes: 64 }

// 1x1 PNG — must stay decodable by image-size for the signature check.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function uploadedFixture(filename: string, mimeType: string, data: Buffer) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-attachment-messages-'))
  tempDirs.push(dir)
  const db = createDb(':memory:', migrationsFolder)
  const storage = createLocalObjectStorage(dir)
  const sessions = new AgentSessionsStore(db)
  const session = await sessions.create('w1', LOCAL_USER_ID)
  const service = new AgentAttachmentService({ db, storage, presignTtlSeconds: 60, limits })
  const scope = { workspaceId: 'w1', userId: LOCAL_USER_ID, sessionId: session.id }
  const row = await service.upload(scope, { originalName: filename, mimeType, data })
  // Persisted chat messages carry the absolute download URL, never the bytes.
  const url = `https://app.test${attachmentPath({ workspaceId: 'w1', sessionId: session.id }, row.id)}`
  const messages: UIMessage[] = [
    { id: 'm1', role: 'user', parts: [{ type: 'file', url, mediaType: mimeType, filename }] },
  ]
  return { service, scope, row, messages }
}

test('resolves small text without putting bytes into the persisted reference', async () => {
  const { service, scope, row, messages } = await uploadedFixture('note.txt', 'text/plain', Buffer.from('你好'))
  const resolved = await resolveAgentAttachmentMessages(messages, { service, scope, maxPerMessage: 10, nativeFileMediaTypes: [] })
  expect(resolved[0]?.parts).toContainEqual({ type: 'text', text: expect.stringContaining('你好') })
  expect(messages[0]?.parts[0]).toMatchObject({ type: 'file', url: expect.not.stringContaining('base64') })
  expect(row.sizeBytes).toBe(6)
})

test('uses a data URL only for declared native types and rejects external URLs', async () => {
  const native = await uploadedFixture('pixel.png', 'image/png', TINY_PNG)
  const resolved = await resolveAgentAttachmentMessages(native.messages, { service: native.service, scope: native.scope, maxPerMessage: 10, nativeFileMediaTypes: ['image/png'] })
  expect(resolved[0]?.parts[0]).toMatchObject({ type: 'file', url: expect.stringMatching(/^data:image\/png;base64,/) })
  const external: UIMessage[] = [{ id: 'm', role: 'user', parts: [{ type: 'file', url: 'https://example.com/a.png', mediaType: 'image/png' }] }]
  await expect(resolveAgentAttachmentMessages(external, { service: native.service, scope: native.scope, maxPerMessage: 10, nativeFileMediaTypes: ['image/png'] })).rejects.toMatchObject({ code: 'INVALID_ATTACHMENT_URL' })
})

test('describes large text and unknown binary without inlining their bytes', async () => {
  const large = await uploadedFixture('large.txt', 'text/plain', Buffer.alloc(65, 97))
  const largeResult = await resolveAgentAttachmentMessages(large.messages, { service: large.service, scope: large.scope, maxPerMessage: 10, nativeFileMediaTypes: [] })
  expect(largeResult[0]?.parts[0]).toMatchObject({ type: 'text', text: expect.stringContaining(large.row.id) })
  expect(largeResult[0]?.parts[0]).not.toMatchObject({ type: 'file' })
  const zip = await uploadedFixture('archive.zip', 'application/zip', Buffer.from([0x50, 0x4b, 3, 4]))
  const zipResult = await resolveAgentAttachmentMessages(zip.messages, { service: zip.service, scope: zip.scope, maxPerMessage: 10, nativeFileMediaTypes: [] })
  expect(zipResult[0]?.parts[0]).toMatchObject({ type: 'text', text: expect.stringContaining('application/zip') })
})

test('rejects unsupported native media, invalid signatures and excess file parts', async () => {
  const valid = await uploadedFixture('pixel.png', 'image/png', TINY_PNG)
  await expect(resolveAgentAttachmentMessages(valid.messages, { service: valid.service, scope: valid.scope, maxPerMessage: 10, nativeFileMediaTypes: [] })).rejects.toMatchObject({ code: 'ATTACHMENT_UNSUPPORTED' })
  const invalid = await uploadedFixture('fake.png', 'image/png', Buffer.from('not png'))
  await expect(resolveAgentAttachmentMessages(invalid.messages, { service: invalid.service, scope: invalid.scope, maxPerMessage: 10, nativeFileMediaTypes: ['image/png'] })).rejects.toMatchObject({ code: 'ATTACHMENT_INVALID_CONTENT' })
  const file = valid.messages[0]!.parts[0]!
  await expect(resolveAgentAttachmentMessages([{ ...valid.messages[0]!, parts: [file, file] }], { service: valid.service, scope: valid.scope, maxPerMessage: 1, nativeFileMediaTypes: ['image/png'] })).rejects.toMatchObject({ code: 'ATTACHMENT_LIMIT_EXCEEDED' })
})
