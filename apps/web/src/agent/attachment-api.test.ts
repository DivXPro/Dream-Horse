import { describe, expect, test, vi } from 'vitest'
import {
  deleteAgentAttachment,
  listAgentAttachments,
  uploadAgentAttachment,
} from './attachment-api.js'
import type { AgentAttachmentDto } from './attachment-api.js'
import type { AgentClientConfig } from './api.js'

const dto: AgentAttachmentDto = {
  id: 'att-1',
  originalName: 'note.txt',
  mimeType: 'text/plain',
  sizeBytes: 5,
  createdAt: 1729999999,
  downloadUrl: 'http://localhost/api/workspaces/workspace_dreamloom/agent/sessions/s1/attachments/att-1/content',
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function config(fetchFn: typeof fetch): AgentClientConfig {
  return { baseUrl: '/api', workspaceId: 'workspace_dreamloom', fetchFn }
}

describe('agent attachment api', () => {
  test('list fetches the session-scoped url', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => jsonResponse({ attachments: [dto] }))
    const out = await listAgentAttachments(config(fetchFn), 's1')
    expect(out.attachments).toHaveLength(1)
    const [url] = fetchFn.mock.calls[0]!
    expect(String(url)).toBe('/api/workspaces/workspace_dreamloom/agent/sessions/s1/attachments')
  })

  test('upload sends multipart file without a manual content-type header', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => jsonResponse({ attachment: dto }))
    const file = new File(['hello'], 'note.txt', { type: 'text/plain' })
    await uploadAgentAttachment(config(fetchFn), 's1', file)
    const [url, init] = fetchFn.mock.calls[0]!
    expect(String(url)).toContain('/agent/sessions/s1/attachments')
    expect(init?.method).toBe('POST')
    const headers = new Headers(init?.headers)
    expect(headers.has('content-type')).toBe(false)
    expect((init?.body as FormData).get('file')).toBe(file)
  })

  test('upload returns the created attachment dto', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => jsonResponse({ attachment: dto }, 201))
    const out = await uploadAgentAttachment(config(fetchFn), 's1', new File(['hello'], 'note.txt'))
    expect(out.attachment.id).toBe('att-1')
    expect(out.attachment.downloadUrl).toContain('/attachments/att-1/content')
  })

  test('upload surfaces the error envelope message', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => jsonResponse({ error: { code: 'NOT_FOUND', message: '会话不存在' } }, 404))
    const file = new File(['hello'], 'note.txt', { type: 'text/plain' })
    await expect(uploadAgentAttachment(config(fetchFn), 's1', file)).rejects.toThrow('会话不存在')
  })

  test('delete targets the attachment id and accepts 204', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }))
    await deleteAgentAttachment(config(fetchFn), 's1', 'att-1')
    const [url, init] = fetchFn.mock.calls[0]!
    expect(String(url)).toBe('/api/workspaces/workspace_dreamloom/agent/sessions/s1/attachments/att-1')
    expect(init?.method).toBe('DELETE')
  })

  test('delete surfaces the error envelope message', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => jsonResponse({ error: { code: 'NOT_FOUND', message: '附件不存在' } }, 404))
    await expect(deleteAgentAttachment(config(fetchFn), 's1', 'att-1')).rejects.toThrow('附件不存在')
  })
})
