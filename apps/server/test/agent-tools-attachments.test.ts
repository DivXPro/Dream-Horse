import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import type { Tool } from 'ai'
import type { FastifyInstance } from 'fastify'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { OcrManager } from '@dreamloom/agent-runtime/agent/attachments/ocr/manager'
import { attachmentTools } from '@dreamloom/agent-runtime/agent/tools/attachments'
import { buildAgentTools } from '@dreamloom/agent-runtime/agent/tools/registry'
import type { AgentToolContext } from '@dreamloom/agent-runtime/agent/tools/registry'
import { createInjectAgentApi } from '../src/agent/tools/api.js'
import { dramaMembers } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { pdfPages, pdfWithText } from './fixtures/pdf.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

/** 不参与 OCR 的用例只需要满足类型的最小 manager 替身。 */
function fakeOcr() {
  return { engines: async () => [] } as never
}

const DRAMA_ID = 'w1'
let app: FastifyInstance
let tempDir: string

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'agent-attachment-tools-'))
  app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(tempDir) })
  await registerTestDramas(app, [DRAMA_ID])
})

afterAll(async () => {
  await app.close()
  rmSync(tempDir, { recursive: true, force: true })
})

async function uploadedFixture(name: string, mimeType: string, data: Buffer) {
  const session = await new AgentSessionsStore(app.db).create(DRAMA_ID, LOCAL_USER_ID)
  const row = await app.agentAttachments.upload(
    { dramaId: DRAMA_ID, userId: LOCAL_USER_ID, sessionId: session.id },
    { originalName: name, mimeType, data },
  )
  return { agentApi: createInjectAgentApi(app, DRAMA_ID), sessionId: session.id, row }
}

const toolOptions = { toolCallId: 't', messages: [], context: {} }

function executable(tools: Record<string, Tool>, name: string) {
  const found = tools[name]
  if (!found?.execute) throw new Error(`tool ${name} has no execute`)
  return found.execute
}

test('lists metadata and reads Unicode text by code-point range', async () => {
  const { agentApi, sessionId, row } = await uploadedFixture('剧本笔记;.txt', 'application/octet-stream', Buffer.from('甲🙂乙'))
  const tools = attachmentTools({ agentApi, sessionId, ocr: fakeOcr() })
  const listed = await executable(tools, 'list_session_attachments')({}, toolOptions)
  expect(listed.attachments[0]).toMatchObject({ originalName: '剧本笔记;.txt', sizeBytes: 10 })
  const result = await executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 1, length: 1 }, toolOptions)
  expect(result).toMatchObject({ content: '🙂', totalChars: 3, hasMore: true })
})

test('rejects cross-user attachment reads through the delegated principal', async () => {
  const { sessionId, row } = await uploadedFixture('private.txt', 'text/plain', Buffer.from('hello'))
  await app.db.insert(dramaMembers).values({
    dramaId: DRAMA_ID, userId: 'other-editor', role: 'editor', createdAt: 1,
  })
  const agentApi = createInjectAgentApi(app, DRAMA_ID, {
    principal: { userId: 'other-editor', actorType: 'user', scopes: ['drama:read'] },
  })
  const tools = attachmentTools({ agentApi, sessionId, ocr: fakeOcr() })
  await expect(executable(tools, 'list_session_attachments')({}, toolOptions)).rejects.toThrow(/404/)
  await expect(executable(tools, 'read_attachment')({ attachmentId: row.id }, toolOptions)).rejects.toThrow(/404/)
})

test('reads PDF text by Unicode range without native model file support', async () => {
  const { agentApi, sessionId, row } = await uploadedFixture('doc.pdf', 'application/pdf', pdfWithText('Titanic by James Cameron'))
  const tools = attachmentTools({ agentApi, sessionId, ocr: fakeOcr() })
  const result = await executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 0, length: 7 }, toolOptions)
  expect(result).toMatchObject({ content: 'Titanic', hasMore: true })
  expect(result.totalChars).toBeGreaterThan(7)
})

test('binary attachment returns an explicit unsupported result', async () => {
  const { agentApi, sessionId, row } = await uploadedFixture('archive.zip', 'application/zip', Buffer.from([0x50, 0x4b, 0, 0]))
  const tools = attachmentTools({ agentApi, sessionId, ocr: fakeOcr() })
  await expect(
    executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 0, length: 20 }, toolOptions),
  ).resolves.toMatchObject({ code: 'ATTACHMENT_TEXT_UNSUPPORTED' })
})

test('list metadata exposes display fields only — never storageKey', async () => {
  const { agentApi, sessionId, row } = await uploadedFixture('note.txt', 'text/plain', Buffer.from('hello'))
  const tools = attachmentTools({ agentApi, sessionId, ocr: fakeOcr() })
  const listed = await executable(tools, 'list_session_attachments')({}, toolOptions)
  expect(listed.attachments).toHaveLength(1)
  expect(listed.attachments[0]).toEqual({
    id: row.id,
    originalName: 'note.txt',
    mimeType: 'text/plain',
    sizeBytes: 5,
    createdAt: row.createdAt,
  })
})

test('registry exposes attachment tools only when attachmentContext is provided', async () => {
  const { agentApi, sessionId } = await uploadedFixture('note.txt', 'text/plain', Buffer.from('hi'))
  const base = {
    agentApi,
    listAssets: async () => [],
    locale: 'zh-CN',
  } satisfies AgentToolContext
  expect(buildAgentTools(base)).not.toHaveProperty('list_session_attachments')
  expect(buildAgentTools(base)).not.toHaveProperty('read_attachment')
  const tools = buildAgentTools({ ...base, attachmentContext: { sessionId, ocr: fakeOcr() } })
  expect(tools).toHaveProperty('list_session_attachments')
  expect(tools).toHaveProperty('read_attachment')
})

test('keeps a text-layer PDF readable without resolving OCR engines', async () => {
  const { agentApi, sessionId, row } = await uploadedFixture('text.pdf', 'application/pdf', pdfWithText('Titanic by James Cameron again'))
  const engines = vi.fn(async () => { throw Object.assign(new Error('no engine'), { name: 'OcrEngineUnavailableError' }) })
  const tools = attachmentTools({ agentApi, sessionId, ocr: { engines } as never })
  const result = await executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 0, length: 7 }, toolOptions)
  expect(result).toMatchObject({ content: 'Titanic' })
  expect(engines).not.toHaveBeenCalled()
})

test('reports a corrupt PDF as unsupported without resolving OCR engines', async () => {
  const { agentApi, sessionId, row } = await uploadedFixture('broken.pdf', 'application/pdf', Buffer.from('definitely not a pdf'))
  const engines = vi.fn(async () => { throw Object.assign(new Error('no engine'), { name: 'OcrEngineUnavailableError' }) })
  const tools = attachmentTools({ agentApi, sessionId, ocr: { engines } as never })
  const result = await executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 0, length: 10 }, toolOptions)
  expect(result).toMatchObject({ code: 'ATTACHMENT_TEXT_UNSUPPORTED' })
  expect(engines).not.toHaveBeenCalled()
})

test('reads a text-layer PDF end to end with a real manager that has no engine', async () => {
  const { agentApi, sessionId, row } = await uploadedFixture('real.pdf', 'application/pdf', pdfWithText('DreamHorse real manager text'))
  const ocr = new OcrManager({
    platform: process.platform,
    arch: process.arch,
    autoInstall: false,
    cacheDir: join(tmpdir(), 'ocr-manager-unused'),
    pathValue: '/nonexistent',
    discoveryCandidates: [],
  })
  const tools = attachmentTools({ agentApi, sessionId, ocr })
  const result = await executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 0, length: 100 }, toolOptions)
  expect(result).toMatchObject({ failedPages: [] })
  expect(String(result.content)).toContain('DreamHorse real manager text')
})

test('maps a missing OCR engine to a distinct error code', async () => {
  const { agentApi, sessionId, row } = await uploadedFixture('scan.pdf', 'application/pdf', pdfPages(['']))
  const ocr = { engines: async () => { throw Object.assign(new Error('no engine'), { name: 'OcrEngineUnavailableError' }) } } as never
  const tools = attachmentTools({ agentApi, sessionId, ocr })
  const result = await executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 0, length: 100 }, toolOptions)
  expect(result).toMatchObject({ code: 'OCR_ENGINE_UNAVAILABLE' })
  expect(String(result.message)).toContain('OCR')
})

test('maps an engine that lacks the requested language to OCR_LANGUAGE_MISSING', async () => {
  const { agentApi, sessionId, row } = await uploadedFixture('scan.pdf', 'application/pdf', pdfPages(['']))
  const ocr = { engines: async () => { throw Object.assign(new Error('chi_sim missing'), { name: 'OcrLanguageMissingError' }) } } as never
  const tools = attachmentTools({ agentApi, sessionId, ocr })
  const result = await executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 0, length: 100 }, toolOptions)
  expect(result).toMatchObject({ code: 'OCR_LANGUAGE_MISSING' })
})

test('maps download failures to OCR_DOWNLOAD_FAILED', async () => {
  const { agentApi, sessionId, row } = await uploadedFixture('scan.pdf', 'application/pdf', pdfPages(['']))
  const ocr = { engines: async () => { throw Object.assign(new Error('offline'), { name: 'OcrDownloadError' }) } } as never
  const tools = attachmentTools({ agentApi, sessionId, ocr })
  const result = await executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 0, length: 100 }, toolOptions)
  expect(result).toMatchObject({ code: 'OCR_DOWNLOAD_FAILED' })
})

test('returns failedPages alongside extracted PDF text', async () => {
  const { agentApi, sessionId, row } = await uploadedFixture('scan.pdf', 'application/pdf', pdfPages(['', '']))
  const engine = { id: 'vision', async recognize(pages: { pageNumber: number }[]) { return pages.map((p) => (p.pageNumber === 1 ? 'SCENE' : null)) } }
  const ocr = { engines: async () => [engine] } as never
  const tools = attachmentTools({ agentApi, sessionId, ocr })
  const result = await executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 0, length: 100 }, toolOptions)
  expect(result).toMatchObject({ content: 'SCENE', failedPages: [2] })
})

test('keeps non-PDF binary attachments on the unsupported path without touching OCR', async () => {
  const { agentApi, sessionId, row } = await uploadedFixture('notes.bin', 'application/octet-stream', Buffer.from([0, 1, 2]))
  const engines = vi.fn()
  const tools = attachmentTools({ agentApi, sessionId, ocr: { engines } as never })
  const result = await executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 0, length: 10 }, toolOptions)
  expect(result).toMatchObject({ code: 'ATTACHMENT_TEXT_UNSUPPORTED' })
  expect(engines).not.toHaveBeenCalled()
})

test('reports a corrupt PDF as unsupported instead of crashing', async () => {
  const { agentApi, sessionId, row } = await uploadedFixture('broken.pdf', 'application/pdf', Buffer.from('not a pdf'))
  const tools = attachmentTools({ agentApi, sessionId, ocr: fakeOcr() })
  const result = await executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 0, length: 10 }, toolOptions)
  expect(result).toMatchObject({ code: 'ATTACHMENT_TEXT_UNSUPPORTED' })
})
