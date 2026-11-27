import { simulateReadableStream } from 'ai'
import type { UIMessage, UIMessageChunk } from 'ai'
import type { CameraAgentCapability, CameraAgentCommand } from '@dreamloom/script-core'
import { MockLanguageModelV3 } from 'ai/test'
import { expect, test, vi } from 'vitest'
import { createAgentRuntime, createHttpAgentApi } from '../src/index.js'
import { createCameraPreviewTurn } from '../src/agent/tools/camera-preview.js'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1sAAAAASUVORK5CYII='
const previewFrame = (timeMs: number) => ({ timeMs, data: Uint8Array.from(Buffer.from(png, 'base64')).buffer })

test('camera preview frames reach the vision model and only timestamps reach chat history', async () => {
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  const message = { id: 'user-preview', role: 'user', parts: [{ type: 'text', text: '看看角色的动作' }] } as const
  const sessions = { getMessages: vi.fn(async () => [] as UIMessage[]), putMessages: vi.fn(async () => true) }
  const cameraStudio: CameraAgentCapability = () => async (command) => {
    if (command.type !== 'previewFrames') throw new Error('Unexpected camera command')
    return {
      type: 'previewFrames', sceneId: command.sceneId, cameraId: 'camera:Main',
      frames: [200, 700].map(previewFrame),
    }
  }
  const usage = {
    inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: undefined, reasoning: undefined },
  }
  let step = 0
  const model = new MockLanguageModelV3({
    doStream: async ({ prompt, tools }) => {
      const imageParts = prompt.flatMap((entry) => entry.role === 'user'
        ? entry.content.filter((part) => part.type === 'file' && part.mediaType === 'image/png') : [])
      if (step++ === 0) {
        expect(tools).toContainEqual(expect.objectContaining({ name: 'preview_camera_studio_frames' }))
        expect(imageParts).toHaveLength(0)
        return { stream: simulateReadableStream({ chunks: [
          { type: 'tool-call', toolCallId: 'preview', toolName: 'preview_camera_studio_frames', input: JSON.stringify({ sceneId: 'stage-1', timesMs: [200, 700] }) },
          { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
        ] }) }
      }
      expect(imageParts).toHaveLength(2)
      expect(JSON.stringify(prompt)).toContain('700 ms')
      return { stream: simulateReadableStream({ chunks: [
        { type: 'text-start', id: 'text' }, { type: 'text-delta', id: 'text', delta: '看到了两个动作画面。' },
        { type: 'text-end', id: 'text' }, { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
      ] }) }
    },
  })
  const runtime = createAgentRuntime({ providers: () => ({
    defaultProvider: 'mock', providers: new Map([['mock', {
      id: 'mock', capabilities: { models: ['mock'], toolCalling: true, nativeFileMediaTypes: ['image/png'] }, model: () => model,
    }]]),
  }) })
  const chunks: UIMessageChunk[] = []
  await runtime.runChat({
    scope, sessions, cameraStudio, message, locale: 'zh-CN', listAssets: async () => [],
    agentApi: createHttpAgentApi(scope.dramaId, new URL('http://application.example'), async () => Response.json({ preferences: [] })),
  }, async (stream) => {
    const reader = stream.getReader()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      chunks.push(value)
    }
  })

  expect(step).toBe(2)
  expect(chunks).toContainEqual(expect.objectContaining({
    type: 'tool-output-available', output: { sceneId: 'stage-1', cameraId: 'camera:Main', timesMs: [200, 700] },
  }))
  expect(sessions.putMessages).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(sessions.putMessages.mock.calls)).not.toMatch(/base64|"frames"|"data"/)
  expect(JSON.stringify(chunks)).not.toContain(png)
})

test('preview budget is reserved before rendering and cleared at the end of the turn', async () => {
  const capture = vi.fn(async (command: CameraAgentCommand) => {
    if (command.type !== 'previewFrames') throw new Error('Unexpected camera command')
    return { type: 'previewFrames', sceneId: command.sceneId, cameraId: 'camera:Main', frames: (command.timesMs ?? [0]).map(previewFrame) } as const
  })
  const turn = createCameraPreviewTurn(capture, 'zh-CN')
  const preview = (timesMs: number[], toolCallId: string) => turn.tool.execute!(
    { sceneId: 'stage-1', timesMs }, { toolCallId, messages: [], context: {} },
  )

  const results = await Promise.all([
    preview([0, 100, 200, 300], 'first'), preview([400, 500, 600, 700], 'second'), preview([800], 'over-limit'),
  ])
  expect(results[2]).toMatchObject({ error: { code: 'PREVIEW_LIMIT_REACHED' } })
  expect(capture).toHaveBeenCalledTimes(2)
  expect(turn.modelMessage()?.content).toHaveLength(16)
  turn.clear()
  expect(turn.modelMessage()).toBeUndefined()
})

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

test.each(['response headers', 'the first token'] as const)('reports a timeout waiting for %s', async (waitingFor) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const stop = new AbortController()
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => { markStarted = resolve })
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  const sessions = { getMessages: vi.fn(async () => [] as UIMessage[]), putMessages: vi.fn(async () => true) }
  const model = new MockLanguageModelV3({
    doStream: async ({ abortSignal }) => {
      markStarted()
      if (waitingFor === 'response headers') {
        return new Promise((_, reject) => {
          abortSignal!.addEventListener('abort', () => reject(abortSignal!.reason), { once: true })
        })
      }
      return {
        stream: new ReadableStream({
          start(output) {
            abortSignal!.addEventListener('abort', () => output.error(abortSignal!.reason), { once: true })
          },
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
  const chunks: UIMessageChunk[] = []
  const turn = runtime.runChat({
    scope,
    sessions,
    message: { id: 'user-message', role: 'user', parts: [{ type: 'text', text: 'Hi' }] },
    locale: 'zh-CN',
    listAssets: async () => [],
    agentApi: createHttpAgentApi(scope.dramaId, new URL('http://application.example'), async () => Response.json({ preferences: [] })),
    signal: stop.signal,
  }, async (stream) => {
    await stream.pipeTo(new WritableStream<UIMessageChunk>({
      write(chunk) { chunks.push(chunk) },
    }))
  })
  try {
    await Promise.race([started, turn])
    await vi.advanceTimersByTimeAsync(60_001)
    expect(chunks.at(-1)).toEqual({ type: 'error', errorText: 'AGENT_MODEL_TIMEOUT' })
    await turn
    expect(sessions.putMessages).not.toHaveBeenCalled()
  } finally {
    stop.abort()
    vi.useRealTimers()
    await turn
  }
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
