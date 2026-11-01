import { afterEach, expect, test } from 'vitest'
import type { Tool } from 'ai'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDb } from '../src/db/index.js'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { AgentAttachmentService } from '../src/agent/attachments/service.js'
import { attachmentTools } from '../src/agent/tools/attachments.js'
import { buildAgentTools } from '../src/agent/tools/registry.js'
import type { AgentToolContext } from '../src/agent/tools/registry.js'
import type { AgentApi } from '../src/agent/tools/api.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { pdfWithText } from './fixtures/pdf.js'

const migrationsFolder = new URL('../drizzle', import.meta.url).pathname

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function uploadedFixture(name: string, mimeType: string, data: Buffer) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-attachment-tools-'))
  tempDirs.push(dir)
  const db = createDb(':memory:', migrationsFolder)
  const storage = createLocalObjectStorage(dir)
  const sessions = new AgentSessionsStore(db)
  const session = await sessions.create('w1', LOCAL_USER_ID)
  const service = new AgentAttachmentService({ db, storage, presignTtlSeconds: 60 })
  const scope = { dramaId: 'w1', userId: LOCAL_USER_ID, sessionId: session.id }
  const row = await service.upload(scope, { originalName: name, mimeType, data })
  return { service, scope, row, db, storage }
}

const toolOptions = { toolCallId: 't', messages: [], context: {} }

function executable(tools: Record<string, Tool>, name: string) {
  const found = tools[name]
  if (!found?.execute) throw new Error(`tool ${name} has no execute`)
  return found.execute
}

test('lists metadata and reads Unicode text by code-point range', async () => {
  const { service, scope, row } = await uploadedFixture('note.txt', 'text/plain', Buffer.from('甲🙂乙'))
  const tools = attachmentTools({ service, scope })
  const listed = await executable(tools, 'list_session_attachments')({}, toolOptions)
  expect(listed.attachments[0]).toMatchObject({ originalName: 'note.txt', sizeBytes: 10 })
  const result = await executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 1, length: 1 }, toolOptions)
  expect(result).toMatchObject({ content: '🙂', totalChars: 3, hasMore: true })
})

test('reads PDF text by Unicode range without native model file support', async () => {
  const { service, scope, row } = await uploadedFixture('doc.pdf', 'application/pdf', pdfWithText('Titanic by James Cameron'))
  const tools = attachmentTools({ service, scope })
  const result = await executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 0, length: 7 }, toolOptions)
  expect(result).toMatchObject({ content: 'Titanic', hasMore: true })
  expect(result.totalChars).toBeGreaterThan(7)
})

test('binary attachment returns an explicit unsupported result', async () => {
  const { service, scope, row } = await uploadedFixture('archive.zip', 'application/zip', Buffer.from([0x50, 0x4b, 0, 0]))
  const tools = attachmentTools({ service, scope })
  await expect(
    executable(tools, 'read_attachment')({ attachmentId: row.id, offset: 0, length: 20 }, toolOptions),
  ).resolves.toMatchObject({ code: 'ATTACHMENT_TEXT_UNSUPPORTED' })
})

test('list metadata exposes display fields only — never storageKey', async () => {
  const { service, scope, row } = await uploadedFixture('note.txt', 'text/plain', Buffer.from('hello'))
  const tools = attachmentTools({ service, scope })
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
  const { service, scope, db, storage } = await uploadedFixture('note.txt', 'text/plain', Buffer.from('hi'))
  const base = {
    dramaId: 'w1',
    db,
    storage,
    imageGen: { providers: new Map() },
    videoGen: { providers: new Map() },
    agentApi: {} as AgentApi,
  } satisfies AgentToolContext
  expect(buildAgentTools(base)).not.toHaveProperty('list_session_attachments')
  expect(buildAgentTools(base)).not.toHaveProperty('read_attachment')
  const tools = buildAgentTools({ ...base, attachmentContext: { service, scope } })
  expect(tools).toHaveProperty('list_session_attachments')
  expect(tools).toHaveProperty('read_attachment')
})
