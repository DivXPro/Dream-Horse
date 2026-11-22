import { simulateReadableStream } from 'ai'
import type { UIMessage, UIMessageChunk } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { expect, test, vi } from 'vitest'
import { createAgentRuntime, createHttpAgentApi } from '../src/index.js'

test('runs and commits a chat without a system server', async () => {
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  const message: UIMessage = { id: 'user-message', role: 'user', parts: [{ type: 'text', text: '继续' }] }
  const previous: UIMessage[] = [
    { id: 'previous-user', role: 'user', parts: [{ type: 'text', text: '一间仓库' }] },
    { id: 'previous-agent', role: 'assistant', parts: [{ type: 'text', text: '开始写作' }] },
  ]
  const sessions = {
    getMessages: vi.fn(async () => previous),
    putMessages: vi.fn(async () => true),
  }
  const model = new MockLanguageModelV3({
    doStream: async ({ prompt }) => {
      expect(prompt).toEqual(expect.arrayContaining([
        expect.objectContaining({ role: 'user', content: [expect.objectContaining({ text: '一间仓库' })] }),
      ]))
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'text' },
            { type: 'text-delta', id: 'text', delta: '仓库外下起了雨。' },
            { type: 'text-end', id: 'text' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: {
                inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                outputTokens: { total: 1, text: undefined, reasoning: undefined },
              },
            },
          ],
        }),
      }
    },
  })
  const runtime = createAgentRuntime({
    providers: () => ({
      defaultProvider: 'mock',
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }]]),
    }),
  })
  const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ preferences: [] }))
  const chunks: UIMessageChunk[] = []
  await runtime.runChat({
    scope,
    sessions,
    agentApi: createHttpAgentApi(scope.dramaId, new URL('http://application.example'), fetchFn),
    listAssets: async () => [],
    locale: 'zh-CN',
    message,
  }, async (stream) => {
    const reader = stream.getReader()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (value.type === 'finish') expect(sessions.putMessages).toHaveBeenCalledTimes(1)
      chunks.push(value)
    }
  })
  expect(sessions.getMessages).toHaveBeenCalledWith(scope.dramaId, scope.userId, scope.sessionId)
  expect(sessions.putMessages).toHaveBeenCalledWith(scope.dramaId, scope.userId, scope.sessionId, [
    ...previous,
    message,
    expect.objectContaining({
      role: 'assistant',
      parts: expect.arrayContaining([expect.objectContaining({ type: 'text', text: '仓库外下起了雨。' })]),
    }),
  ])
  expect(chunks.at(-1)).toMatchObject({ type: 'finish', finishReason: 'stop' })
  expect(fetchFn).toHaveBeenCalledExactlyOnceWith(
    new URL('http://application.example/api/dramas/drama-1/preferences?prefix=agent%3Aprofile'),
    expect.objectContaining({ method: 'GET' }),
  )
})

test('HTTP AgentApi calls only the scoped application endpoints with the provided transport', async () => {
  const fetchFn = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ characters: [{ id: 'character-1' }] }))
    .mockResolvedValueOnce(Response.json({ error: { code: 'DRAMA_WRITE_FORBIDDEN' } }, { status: 403 }))
    .mockResolvedValueOnce(new Response(new Uint8Array([0, 1, 255]), {
      headers: { 'content-type': 'application/octet-stream', 'content-disposition': "attachment; filename*=UTF-8''note.txt" },
    }))
  const api = createHttpAgentApi('draft #1', new URL('https://application.example'), fetchFn)

  expect(await api.listCharacters()).toEqual({ ok: true, value: [{ id: 'character-1' }] })
  expect(await api.deleteCharacter('character-1')).toMatchObject({ ok: false, status: 403, code: 'DRAMA_WRITE_FORBIDDEN' })
  expect(await api.readAttachmentContent('session-1', 'file-1')).toEqual({
    ok: true,
    value: { originalName: 'note.txt', mimeType: 'application/octet-stream', data: Buffer.from([0, 1, 255]) },
  })
  const base = 'https://application.example/api/dramas/draft%20%231'
  expect(fetchFn.mock.calls.map(([url, init]) => [String(url), init?.method, init?.redirect])).toEqual([
    [`${base}/characters`, 'GET', 'error'],
    [`${base}/characters/character-1`, 'DELETE', 'error'],
    [`${base}/agent/sessions/session-1/attachments/file-1/content`, 'GET', 'error'],
  ])
  await expect(api.scriptStore.readUpdates('other')).rejects.toThrow()
  expect(fetchFn).toHaveBeenCalledTimes(3)
})
