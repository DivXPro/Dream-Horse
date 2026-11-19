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
import { pdfWithText } from './fixtures/pdf.js'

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
  const scope = { dramaId: 'w1', userId: LOCAL_USER_ID, sessionId: session.id }
  const row = await service.upload(scope, { originalName: filename, mimeType, data })
  // Persisted chat messages carry the absolute download URL, never the bytes.
  const url = `https://app.test${attachmentPath({ dramaId: 'w1', sessionId: session.id }, row.id)}`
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

test('keeps unsupported images available as metadata and rejects invalid signatures or excess file parts', async () => {
  const valid = await uploadedFixture('pixel.png', 'image/png', TINY_PNG)
  const result = await resolveAgentAttachmentMessages(valid.messages, { service: valid.service, scope: valid.scope, maxPerMessage: 10, nativeFileMediaTypes: [] })
  expect(result[0]?.parts[0]).toMatchObject({
    type: 'text',
    text: expect.stringContaining(valid.row.id),
  })
  expect(result[0]?.parts[0]).toMatchObject({
    type: 'text',
    text: expect.stringContaining('read_image_attachment'),
  })
  const invalid = await uploadedFixture('fake.png', 'image/png', Buffer.from('not png'))
  await expect(resolveAgentAttachmentMessages(invalid.messages, { service: invalid.service, scope: invalid.scope, maxPerMessage: 10, nativeFileMediaTypes: ['image/png'] })).rejects.toMatchObject({ code: 'ATTACHMENT_INVALID_CONTENT' })
  const file = valid.messages[0]!.parts[0]!
  await expect(resolveAgentAttachmentMessages([{ ...valid.messages[0]!, parts: [file, file] }], { service: valid.service, scope: valid.scope, maxPerMessage: 1, nativeFileMediaTypes: ['image/png'] })).rejects.toMatchObject({ code: 'ATTACHMENT_LIMIT_EXCEEDED' })
})


test('enforces attachment rules on non-user roles and rejects cross-session URLs', async () => {
  const { service, scope, messages } = await uploadedFixture('note.txt', 'text/plain', Buffer.from('你好'))
  // A valid session attachment quoted on an assistant message is resolved too…
  const quoted: UIMessage[] = [{ id: 'a1', role: 'assistant', parts: messages[0]!.parts }]
  const quotedResult = await resolveAgentAttachmentMessages(quoted, { service, scope, maxPerMessage: 10, nativeFileMediaTypes: [] })
  expect(quotedResult[0]?.parts).toContainEqual({ type: 'text', text: expect.stringContaining('你好') })
  // …while an external URL on an assistant message is rejected, not passed through.
  const external: UIMessage[] = [{ id: 'a2', role: 'assistant', parts: [{ type: 'file', url: 'https://example.com/a.png', mediaType: 'image/png' }] }]
  await expect(resolveAgentAttachmentMessages(external, { service, scope, maxPerMessage: 10, nativeFileMediaTypes: ['image/png'] })).rejects.toMatchObject({ code: 'INVALID_ATTACHMENT_URL' })
  // A URL naming another session never resolves cross-session.
  const ownUrl = (messages[0]!.parts[0] as { url: string }).url
  const foreignUrl = ownUrl.replace(`/agent/sessions/${scope.sessionId}/`, '/agent/sessions/pisession_other/')
  const foreign: UIMessage[] = [{ id: 'a3', role: 'user', parts: [{ type: 'file', url: foreignUrl, mediaType: 'text/plain' }] }]
  await expect(resolveAgentAttachmentMessages(foreign, { service, scope, maxPerMessage: 10, nativeFileMediaTypes: [] })).rejects.toMatchObject({ code: 'INVALID_ATTACHMENT_URL' })
})

test('native conversion uses the database MIME and verifies PDF signatures', async () => {
  const png = await uploadedFixture('pixel.png', 'image/png', TINY_PNG)
  const mismatched: UIMessage[] = [{ id: 'm1', role: 'user', parts: [{ type: 'file', url: (png.messages[0]!.parts[0] as { url: string }).url, mediaType: 'image/gif', filename: 'pixel.png' }] }]
  const resolved = await resolveAgentAttachmentMessages(mismatched, { service: png.service, scope: png.scope, maxPerMessage: 10, nativeFileMediaTypes: ['image/png'] })
  expect(resolved[0]?.parts[0]).toMatchObject({ type: 'file', mediaType: 'image/png', url: expect.stringMatching(/^data:image\/png;base64,/) })

  const pdf = await uploadedFixture('doc.pdf', 'application/pdf', Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'))
  const pdfResult = await resolveAgentAttachmentMessages(pdf.messages, { service: pdf.service, scope: pdf.scope, maxPerMessage: 10, nativeFileMediaTypes: ['application/pdf'] })
  expect(pdfResult[0]?.parts[0]).toMatchObject({ type: 'file', mediaType: 'application/pdf', url: expect.stringMatching(/^data:application\/pdf;base64,/) })

  const badPdf = await uploadedFixture('fake.pdf', 'application/pdf', Buffer.from('not a pdf'))
  await expect(resolveAgentAttachmentMessages(badPdf.messages, { service: badPdf.service, scope: badPdf.scope, maxPerMessage: 10, nativeFileMediaTypes: ['application/pdf'] })).rejects.toMatchObject({ code: 'ATTACHMENT_INVALID_CONTENT' })
})

test('keeps PDFs readable through attachment tools when the model has no native PDF support', async () => {
  const pdf = await uploadedFixture('doc.pdf', 'application/pdf', pdfWithText('Titanic'))
  const resolved = await resolveAgentAttachmentMessages(pdf.messages, { service: pdf.service, scope: pdf.scope, maxPerMessage: 10, nativeFileMediaTypes: [] })
  expect(resolved[0]?.parts[0]).toMatchObject({ type: 'text', text: expect.stringContaining(pdf.row.id) })
  expect(resolved[0]?.parts[0]).toMatchObject({ type: 'text', text: expect.stringContaining('read_attachment') })
})

test('fails closed for declared native types without a signature checker', async () => {
  const audio = await uploadedFixture('clip.mp3', 'audio/mpeg', Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x00'))
  await expect(resolveAgentAttachmentMessages(audio.messages, { service: audio.service, scope: audio.scope, maxPerMessage: 10, nativeFileMediaTypes: ['audio/mpeg'] })).rejects.toMatchObject({ code: 'ATTACHMENT_INVALID_CONTENT' })
})
