import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import type { ObjectStorage } from '../src/storage/types.js'
import { registerTestWorkspaces } from './fixtures/register-workspaces.js'

const WS = 'workspace_attachments'
const apps: FastifyInstance[] = []
const dirs: string[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const app of apps.splice(0)) await app.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function base(sessionId: string) {
  return `/api/workspaces/${WS}/agent/sessions/${sessionId}/attachments`
}

function multipart(filename: string, data: Buffer) {
  const boundary = '----dreamloom-final-review'
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      data,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  }
}

async function localApp() {
  const dir = mkdtempSync(join(tmpdir(), 'agent-attachment-final-routes-'))
  dirs.push(dir)
  const storage = createLocalObjectStorage(dir)
  const app = await buildServer({ dbPath: ':memory:', assetStorage: storage })
  apps.push(app)
  await registerTestWorkspaces(app, [WS])
  return { app, storage }
}

async function createSession(app: FastifyInstance) {
  const response = await app.inject({ method: 'POST', url: `/api/workspaces/${WS}/agent/sessions`, payload: {} })
  expect(response.statusCode).toBe(200)
  return response.json().session.id as string
}

async function upload(app: FastifyInstance, sessionId: string, filename = 'note.bin', bytes = Buffer.from('hello')) {
  const part = multipart(filename, bytes)
  const response = await app.inject({
    method: 'POST',
    url: base(sessionId),
    headers: { 'content-type': part.contentType },
    payload: part.body,
  })
  expect(response.statusCode).toBe(201)
  return response.json().attachment as { id: string; downloadUrl: string }
}

test('LIST returns the same session-not-found response for missing and foreign sessions', async () => {
  const { app } = await localApp()
  await createSession(app)
  const foreign = await new AgentSessionsStore(app.db).create('another-workspace', 'another-user')
  for (const url of [base('missing'), base(foreign.id)]) {
    const response = await app.inject({ method: 'GET', url })
    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: { code: 'SESSION_NOT_FOUND', message: 'agent session not found' } })
  }
})

test('DELETE remains successful after metadata deletion when object cleanup fails', async () => {
  const { app, storage } = await localApp()
  const sessionId = await createSession(app)
  const attachment = await upload(app, sessionId)
  vi.spyOn(storage, 'delete').mockRejectedValueOnce(new Error('storage unavailable'))
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

  const deleted = await app.inject({ method: 'DELETE', url: `${base(sessionId)}/${attachment.id}` })
  expect(deleted.statusCode).toBe(204)
  const listed = await app.inject({ method: 'GET', url: base(sessionId) })
  expect(listed.statusCode).toBe(200)
  expect(listed.json().attachments).toEqual([])
  expect(error).toHaveBeenCalledWith('[agent-attachments] storage cleanup failed', expect.objectContaining({
    operation: 'attachment.delete',
    storageKey: `agent-attachments/${WS}/${sessionId}/${attachment.id}`,
  }))
})

test('signing storage is proxied with final nosniff and RFC5987 headers, and missing bytes stay a standard error', async () => {
  const objects = new Map<string, Buffer>()
  const storage: ObjectStorage = {
    async put(key, data) { objects.set(key, data) },
    async get(key) { return objects.get(key) ?? null },
    async delete(key) { objects.delete(key) },
    presignedGetUrl: vi.fn(async () => 'https://objects.invalid/download'),
  }
  const app = await buildServer({ dbPath: ':memory:', assetStorage: storage })
  apps.push(app)
  await registerTestWorkspaces(app, [WS])
  const sessionId = await createSession(app)
  const bytes = Buffer.from([0, 255, 1, 128, 65, 0, 254])
  const attachment = await upload(app, sessionId, "qu'ote.bin", bytes)
  const path = new URL(attachment.downloadUrl).pathname

  const downloaded = await app.inject({ method: 'GET', url: path })
  expect(downloaded.statusCode).toBe(200)
  expect(downloaded.rawPayload).toEqual(bytes)
  expect(downloaded.headers['x-content-type-options']).toBe('nosniff')
  expect(downloaded.headers['content-disposition']).toContain('filename="attachment"')
  expect(downloaded.headers['content-disposition']).toContain("filename*=UTF-8''qu%27ote.bin")
  expect(storage.presignedGetUrl).not.toHaveBeenCalled()

  objects.clear()
  const missing = await app.inject({ method: 'GET', url: path })
  expect(missing.statusCode).toBe(404)
  expect(missing.json().error.code).toBe('ATTACHMENT_CONTENT_MISSING')
})
