import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'

let baseUrl = ''
let assetsDir = ''
let app: Awaited<ReturnType<typeof buildServer>>
let workspaceId = ''

beforeAll(async () => {
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-events-assets-'))
  app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(assetsDir) })
  const created = await app.inject({ method: 'POST', url: '/api/workspaces', payload: { name: '事件测试剧本' } })
  workspaceId = created.json<{ id: string }>().id
  await app.listen({ port: 0, host: '127.0.0.1' })
  const address = app.server.address()
  if (typeof address === 'string' || !address) throw new Error('no address')
  baseUrl = `http://127.0.0.1:${address.port}/api`
})

afterAll(async () => {
  await app.close()
  rmSync(assetsDir, { recursive: true, force: true })
})

/**
 * Reads an SSE response body until `predicate` matches the accumulated text.
 * Rejects on timeout so a missing event fails the test instead of hanging it.
 */
async function readSseUntil(
  response: Response,
  predicate: (text: string) => boolean,
  timeoutMs = 5000,
): Promise<string> {
  if (!response.body) throw new Error('no response body')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  const deadline = Date.now() + timeoutMs
  try {
    while (Date.now() < deadline) {
      const remaining = deadline - Date.now()
      const chunk = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('sse read timeout')), remaining),
        ),
      ])
      if (chunk.done) break
      text += decoder.decode(chunk.value, { stream: true })
      if (predicate(text)) return text
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  throw new Error(`event not received within ${timeoutMs}ms; got: ${JSON.stringify(text)}`)
}

const putCharacter = (id: string) =>
  app.inject({
    method: 'PUT',
    url: `/api/workspaces/${workspaceId}/characters/${id}`,
    payload: { id, name: '阿黎', color: 'slate', createdAt: 1 },
  })

describe('GET /api/workspaces/:workspaceId/events', () => {
  test('streams an entities.changed event when a character is upserted', async () => {
    const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/events`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/event-stream')

    const reading = readSseUntil(response, (text) => text.includes('"characters"'))
    // Give the subscription a beat to register before the write lands.
    await new Promise((resolve) => setTimeout(resolve, 50))
    const write = await putCharacter('character_sse_1')
    expect(write.statusCode).toBe(204)

    const text = await reading
    const dataLine = text.split('\n').find((line) => line.startsWith('data: '))
    expect(dataLine).toBeDefined()
    const event = JSON.parse(dataLine!.slice('data: '.length)) as Record<string, unknown>
    expect(event.type).toBe('entities.changed')
    expect(event.workspaceId).toBe(workspaceId)
    expect(event.kinds).toEqual(['characters'])
    expect(typeof event.sourceUserId).toBe('string')
  })

  test('streams relation and asset events with their own kinds', async () => {
    const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/events`)
    const reading = readSseUntil(response, (text) => text.includes('"characterRelations"'))
    await new Promise((resolve) => setTimeout(resolve, 50))

    const write = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceId}/characters/relations/rel_sse_1`,
      payload: {
        id: 'rel_sse_1',
        fromId: 'character_sse_1',
        toId: 'character_sse_2',
        label: '旧友',
        createdAt: 5,
      },
    })
    expect(write.statusCode).toBe(204)

    const text = await reading
    const dataLine = text.split('\n').find((line) => line.startsWith('data: '))
    const event = JSON.parse(dataLine!.slice('data: '.length)) as Record<string, unknown>
    expect(event.kinds).toEqual(['characterRelations'])
  })

  test('streams worldSettings when a world setting is upserted', async () => {
    const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/events`)
    const reading = readSseUntil(response, (text) => text.includes('"worldSettings"'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    const write = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceId}/world-settings/world_sse_1`,
      payload: { id: 'world_sse_1', name: '核心规则', content: '愿望必须等价交换', sortOrder: 0, createdAt: 1 },
    })
    expect(write.statusCode).toBe(204)
    const text = await reading
    const dataLine = text.split('\n').find((line) => line.startsWith('data: '))
    const event = JSON.parse(dataLine!.slice('data: '.length)) as Record<string, unknown>
    expect(event.type).toBe('entities.changed')
    expect(event.kinds).toEqual(['worldSettings'])
  })

  test('does not broadcast worldSettings for a rejected cross-workspace conflict', async () => {
    const id = 'world_sse_rejected_conflict'
    expect((await app.inject({
      method: 'PUT', url: `/api/workspaces/${workspaceId}/world-settings/${id}`,
      payload: { id, name: '核心规则', content: '原工作区', sortOrder: 0, createdAt: 1 },
    })).statusCode).toBe(204)
    const created = await app.inject({ method: 'POST', url: '/api/workspaces', payload: { name: '冲突事件测试剧本' } })
    const otherWorkspaceId = created.json<{ id: string }>().id
    const response = await fetch(`${baseUrl}/workspaces/${otherWorkspaceId}/events`)
    const reading = readSseUntil(response, (text) => text.includes('"locations"'))
    await new Promise((resolve) => setTimeout(resolve, 50))

    const rejected = await app.inject({
      method: 'PUT', url: `/api/workspaces/${otherWorkspaceId}/world-settings/${id}`,
      payload: { id, name: '核心规则', content: '越权修改', sortOrder: 0, createdAt: 1 },
    })
    expect(rejected.statusCode).toBe(404)
    const flush = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${otherWorkspaceId}/locations/location_sse_conflict_flush`,
      payload: { id: 'location_sse_conflict_flush', name: '冲刷事件', createdAt: 1 },
    })
    expect(flush.statusCode).toBe(204)
    const text = await reading
    const dataLine = text.split('\n').find((line) => line.startsWith('data: '))
    const event = JSON.parse(dataLine!.slice('data: '.length)) as Record<string, unknown>
    expect(event.kinds).toEqual(['locations'])
  })

  test('unknown workspace is rejected by the tenancy hook with 404', async () => {
    const response = await fetch(`${baseUrl}/workspaces/ws_never_registered/events`)
    expect(response.status).toBe(404)
    await response.body?.cancel()
  })

  test('disconnecting unsubscribes without breaking later publishes', async () => {
    const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/events`)
    // readSseUntil cancels the reader on return, closing the connection.
    await readSseUntil(response, (text) => text.includes(': connected'))
    // The connection is gone; a later write must not throw server-side and a
    // fresh subscriber must still receive its event.
    const second = await fetch(`${baseUrl}/workspaces/${workspaceId}/events`)
    const reading = readSseUntil(second, (text) => text.includes('"locations"'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    const write = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceId}/locations/location_sse_1`,
      payload: { id: 'location_sse_1', name: '天台', createdAt: 1 },
    })
    expect(write.statusCode).toBe(204)
    const text = await reading
    expect(text).toContain('"locations"')
  })
})
