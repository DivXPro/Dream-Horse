import { simulateReadableStream } from 'ai'
import type { UIMessage, UIMessageChunk } from 'ai'
import { appendBlocks, createDramaSession, createEpisode, createMemoryEntityDictionary, createScene, restoreDrama, snapshotRowFromSession } from '@dreamloom/script-core'
import type { CameraAgentCapability, CameraAgentCommand, ScriptTaskPart, ScriptTaskToolPart, UpdateRow } from '@dreamloom/script-core'
import { MockLanguageModelV3 } from 'ai/test'
import { expect, test, vi } from 'vitest'
import { createAgentRuntime, createHttpAgentApi } from '../src/index.js'
import { createCameraPreviewTurn } from '../src/agent/tools/camera-preview.js'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1sAAAAASUVORK5CYII='
const previewFrame = (timeMs: number) => ({ timeMs, data: Uint8Array.from(Buffer.from(png, 'base64')).buffer })

test('Todo List updates count toward an explicitly configured task budget', async () => {
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  const usage = {
    inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: undefined, reasoning: undefined },
  }
  let step = 0
  const model = new MockLanguageModelV3({
    doStream: async ({ tools }) => {
      expect(tools).toContainEqual(expect.objectContaining({ name: 'write_todos' }))
      step++
      return { stream: simulateReadableStream({ chunks: [
        {
          type: 'tool-call', toolCallId: `todo-${step}`, toolName: 'write_todos',
          input: JSON.stringify({ todos: [{ id: 'read', content: 'Read the episode', status: 'in_progress' }] }),
        },
        { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
      ] }) }
    },
  })
  const runtime = createAgentRuntime({
    providers: () => ({
      defaultProvider: 'mock', providers: new Map([['mock', {
        id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model,
      }]]),
    }),
    stepBudgets: { chat: 10 },
  })
  const sessions = {
    getMessages: async () => [] as UIMessage[],
    putMessages: async () => true,
    updateAssistantMessage: vi.fn<(_drama: string, _user: string, _session: string, _message: UIMessage) => Promise<boolean>>(async () => true),
  }
  await runtime.runChat({
    scope, sessions, locale: 'en', listAssets: async () => [],
    message: { id: 'user-message', role: 'user', parts: [{ type: 'text', text: 'Read the episode' }] },
    agentApi: createHttpAgentApi(scope.dramaId, new URL('http://application.example'), async () => Response.json({ preferences: [] })),
  }, async (stream) => {
    await stream.pipeTo(new WritableStream<UIMessageChunk>())
  })

  expect(step).toBe(10)
  expect(sessions.updateAssistantMessage).toHaveBeenCalledTimes(10)
})

test('Camera Studio has no fixed default step limit', async () => {
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  const sessions = {
    getMessages: async () => [] as UIMessage[],
    putMessages: async () => true,
    updateAssistantMessage: vi.fn<(_drama: string, _user: string, _session: string, _message: UIMessage) => Promise<boolean>>(async () => true),
  }
  const usage = {
    inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: undefined, reasoning: undefined },
  }
  let edits = 0
  let steps = 0
  const cameraStudio: CameraAgentCapability = () => async (command) => {
    if (command.type !== 'editStage' || command.operation.type !== 'placePrimitive') throw new Error('Unexpected camera command')
    expect(command.expectedRevision).toBe(edits)
    edits++
    return {
      type: 'editStage', sceneId: command.sceneId,
      operation: { ...command.operation, objectId: `model:box-${edits}` },
      revision: edits,
    }
  }
  const model = new MockLanguageModelV3({
    doStream: async () => {
      steps++
      if (steps === 21) {
        return { stream: simulateReadableStream({ chunks: [
          { type: 'text-start', id: 'complete' },
          { type: 'text-delta', id: 'complete', delta: 'Boxes placed.' },
          { type: 'text-end', id: 'complete' },
          { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
        ] }) }
      }
      const status = steps === 1 ? 'in_progress' : steps === 20 ? 'completed' : undefined
      const toolCall = status
        ? { toolName: 'write_todos', input: { todos: [{ id: 'place', content: 'Place boxes', status }] } }
        : {
            toolName: 'edit_camera_studio_stage',
            input: {
              sceneId: 'stage-1', expectedRevision: edits,
              operation: { type: 'placePrimitive', kind: 'box', position: { x: edits, y: 0, z: 0 } },
            },
          }
      return { stream: simulateReadableStream({ chunks: [
        { type: 'tool-call', toolCallId: `call-${steps}`, toolName: toolCall.toolName, input: JSON.stringify(toolCall.input) },
        { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
      ] }) }
    },
  })
  const runtime = createAgentRuntime({
    providers: () => ({
      defaultProvider: 'mock', providers: new Map([['mock', {
        id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model,
      }]]),
    }),
  })
  const chunks: UIMessageChunk[] = []
  await runtime.runChat({
    scope, sessions, cameraStudio, cameraStudioEditorOnly: true, locale: 'en', listAssets: async () => [],
    message: { id: 'user-message', role: 'user', parts: [{ type: 'text', text: 'Place boxes in the scene and track the work.' }] },
    agentApi: createHttpAgentApi(scope.dramaId, new URL('http://application.example'), async () => Response.json({ preferences: [] })),
  }, async (stream) => {
    await stream.pipeTo(new WritableStream<UIMessageChunk>({ write: (chunk) => { chunks.push(chunk) } }))
  })

  expect(edits).toBe(18)
  expect(model.doStreamCalls).toHaveLength(21)
  const parts = sessions.updateAssistantMessage.mock.lastCall?.[3].parts
  expect(parts?.filter((part) => part.type === 'tool-write_todos').at(-1)).toMatchObject({
    output: { todos: [{ status: 'completed' }] },
  })
  expect(parts?.find((part) => part.type === 'data-agent-budget')).toBeUndefined()
  expect(parts?.find((part) => part.type === 'text')).toMatchObject({ text: 'Boxes placed.' })
  expect(chunks).toContainEqual(expect.objectContaining({ type: 'text-delta', delta: 'Boxes placed.' }))
  expect(chunks.at(-1)?.type).toBe('finish')
})

test('Camera Studio exposes a continuation part when its configured budget runs out', async () => {
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  const sessions = {
    getMessages: async () => [] as UIMessage[],
    putMessages: async () => true,
    updateAssistantMessage: vi.fn<(_drama: string, _user: string, _session: string, _message: UIMessage) => Promise<boolean>>(async () => true),
  }
  const usage = {
    inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: undefined, reasoning: undefined },
  }
  let edits = 0
  let steps = 0
  const cameraStudio: CameraAgentCapability = () => async (command) => {
    if (command.type !== 'editStage' || command.operation.type !== 'placePrimitive') throw new Error('Unexpected camera command')
    edits++
    return {
      type: 'editStage', sceneId: command.sceneId,
      operation: { ...command.operation, objectId: `model:box-${edits}` },
      revision: edits,
    }
  }
  const model = new MockLanguageModelV3({
    doStream: async () => {
      steps++
      const toolCall = steps === 1
        ? {
            toolName: 'write_todos',
            input: { todos: [{ id: 'place', content: 'Place boxes', status: 'in_progress' }] },
          }
        : {
            toolName: 'edit_camera_studio_stage',
            input: {
              sceneId: 'stage-1', expectedRevision: edits,
              operation: { type: 'placePrimitive', kind: 'box', position: { x: edits, y: 0, z: 0 } },
            },
          }
      return { stream: simulateReadableStream({ chunks: [
        { type: 'tool-call', toolCallId: `call-${steps}`, toolName: toolCall.toolName, input: JSON.stringify(toolCall.input) },
        { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
      ] }) }
    },
  })
  const runtime = createAgentRuntime({
    providers: () => ({
      defaultProvider: 'mock', providers: new Map([['mock', {
        id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model,
      }]]),
    }),
    stepBudgets: { 'camera-studio': 4 },
  })
  const chunks: UIMessageChunk[] = []
  await runtime.runChat({
    scope, sessions, cameraStudio, cameraStudioEditorOnly: true, locale: 'en', listAssets: async () => [],
    message: { id: 'user-message', role: 'user', parts: [{ type: 'text', text: 'Place boxes in the scene and track the work.' }] },
    agentApi: createHttpAgentApi(scope.dramaId, new URL('http://application.example'), async () => Response.json({ preferences: [] })),
  }, async (stream) => {
    await stream.pipeTo(new WritableStream<UIMessageChunk>({ write: (chunk) => { chunks.push(chunk) } }))
  })

  expect(edits).toBe(3)
  expect(model.doStreamCalls).toHaveLength(4)
  const budget = { task: 'camera-studio', usedSteps: 4, maxSteps: 4 }
  expect(chunks).toContainEqual({ type: 'data-agent-budget', data: budget })
  expect(sessions.updateAssistantMessage.mock.lastCall?.[3].parts.at(-1)).toEqual({
    type: 'data-agent-budget',
    data: budget,
  })
  expect(chunks.at(-1)?.type).toBe('finish')
})

test('a budget continuation keeps the previous task budget and asks the model to resume unfinished todos', async () => {
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  const sessions = {
    getMessages: async (): Promise<UIMessage[]> => [{
      id: 'previous-user', role: 'user', parts: [{ type: 'text', text: 'Create the storyboard.' }],
    }, {
      id: 'previous-assistant', role: 'assistant', parts: [
        { type: 'text', text: 'I started the storyboard.' },
        { type: 'data-agent-budget', data: { task: 'storyboard', usedSteps: 1, maxSteps: 1 } },
      ],
    }],
    putMessages: async () => true,
  }
  const usage = {
    inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: undefined, reasoning: undefined },
  }
  let systemPrompt = ''
  const model = new MockLanguageModelV3({
    doStream: async ({ prompt }) => {
      systemPrompt = prompt.flatMap((message) => message.role === 'system' ? [message.content] : []).join('\n')
      return { stream: simulateReadableStream({ chunks: [
        {
          type: 'tool-call', toolCallId: 'read', toolName: 'read_script',
          input: JSON.stringify({ episodeId: 'episode-1' }),
        },
        { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
      ] }) }
    },
  })
  const runtime = createAgentRuntime({
    providers: () => ({
      defaultProvider: 'mock', providers: new Map([['mock', {
        id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model,
      }]]),
    }),
    stepBudgets: { chat: 2, storyboard: 1 },
  })
  const chunks: UIMessageChunk[] = []
  await runtime.runChat({
    scope, sessions, budgetContinuation: true, locale: 'en', listAssets: async () => [],
    message: { id: 'user-message', role: 'user', parts: [{ type: 'text', text: 'Continue the unfinished work.' }] },
    agentApi: createHttpAgentApi(scope.dramaId, new URL('http://application.example'), async () => Response.json({ preferences: [] })),
  }, async (stream) => {
    await stream.pipeTo(new WritableStream<UIMessageChunk>({ write: (chunk) => { chunks.push(chunk) } }))
  })

  expect(systemPrompt).toContain('continues after the previous turn reached its step budget')
  expect(systemPrompt).toContain('resume the unfinished pending or in_progress items')
  expect(model.doStreamCalls).toHaveLength(1)
  expect(chunks).toContainEqual({ type: 'data-agent-budget', data: { task: 'storyboard', usedSteps: 1, maxSteps: 1 } })
})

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
        expect(tools).not.toContainEqual(expect.objectContaining({ name: 'write_todos' }))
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

test('asset images reach the vision model and only metadata reaches chat history', async () => {
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  const message = { id: 'user-asset-image', role: 'user', parts: [{ type: 'text', text: '看看布景参考图' }] } as const
  const sessions = { getMessages: vi.fn(async () => [] as UIMessage[]), putMessages: vi.fn(async () => true) }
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
        expect(tools).toContainEqual(expect.objectContaining({ name: 'read_asset_image' }))
        expect(imageParts).toHaveLength(0)
        return { stream: simulateReadableStream({ chunks: [
          {
            type: 'tool-call', toolCallId: 'asset-image', toolName: 'read_asset_image',
            input: JSON.stringify({ assetId: 'asset_ref' }),
          },
          { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
        ] }) }
      }
      expect(imageParts).toHaveLength(1)
      return { stream: simulateReadableStream({ chunks: [
        { type: 'text-start', id: 'text' }, { type: 'text-delta', id: 'text', delta: '看到了布景参考图。' },
        { type: 'text-end', id: 'text' }, { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
      ] }) }
    },
  })
  const runtime = createAgentRuntime({ providers: () => ({
    defaultProvider: 'mock', providers: new Map([['mock', {
      id: 'mock', capabilities: { models: ['mock'], toolCalling: true, nativeFileMediaTypes: ['image/png'] }, model: () => model,
    }]]),
  }) })
  const fetchFn = vi.fn<typeof fetch>(async (input) => {
    const url = String(input)
    if (url.endsWith('/agent/assets/asset_ref')) {
      return new Response(Buffer.from(png, 'base64'), { headers: { 'content-type': 'image/png' } })
    }
    return Response.json({ preferences: [] })
  })
  const chunks: UIMessageChunk[] = []
  await runtime.runChat({
    scope, sessions, message, locale: 'zh-CN', listAssets: async () => [],
    agentApi: createHttpAgentApi(scope.dramaId, new URL('http://application.example'), fetchFn),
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
    type: 'tool-output-available',
    output: { assetId: 'asset_ref', mimeType: 'image/png', width: 1, height: 1, bytes: Buffer.from(png, 'base64').length },
  }))
  expect(sessions.putMessages).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(sessions.putMessages.mock.calls)).not.toMatch(/base64|"data":/)
})

test('read_asset_image is not offered to a text-only model', async () => {
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  let toolNames: string[] = []
  const model = new MockLanguageModelV3({
    doStream: async ({ tools }) => {
      toolNames = tools?.map(({ name }) => name) ?? []
      return { stream: simulateReadableStream({ chunks: [
        { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: {
          inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 1, text: undefined, reasoning: undefined },
        } },
      ] }) }
    },
  })
  const runtime = createAgentRuntime({ providers: () => ({
    defaultProvider: 'mock', providers: new Map([['mock', {
      id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model,
    }]]),
  }) })
  await runtime.runChat({
    scope,
    sessions: { getMessages: async () => [], putMessages: async () => true },
    message: { id: 'text-only', role: 'user', parts: [{ type: 'text', text: '查看资产' }] },
    locale: 'zh-CN',
    listAssets: async () => [],
    agentApi: createHttpAgentApi(scope.dramaId, new URL('http://application.example'), async () => Response.json({ preferences: [] })),
  }, async (stream) => {
    await stream.pipeTo(new WritableStream<UIMessageChunk>())
  })

  expect(toolNames).not.toContain('read_asset_image')
})

test('keeps capturing after eight frames and sends the newest eight to the model', async () => {
  const capture = vi.fn(async (command: CameraAgentCommand) => {
    if (command.type !== 'previewFrames') throw new Error('Unexpected camera command')
    return { type: 'previewFrames', sceneId: command.sceneId, cameraId: 'camera:Main', frames: (command.timesMs ?? [0]).map(previewFrame) } as const
  })
  const turn = createCameraPreviewTurn(capture, 'zh-CN')
  const preview = (timesMs: number[], toolCallId: string) => turn.tool.execute!(
    { sceneId: 'stage-1', timesMs }, { toolCallId, messages: [], context: {} },
  )

  await preview([0, 100, 200, 300], 'first')
  await preview([400, 500, 600, 700], 'second')
  await expect(preview([800], 'after-eight')).resolves.toEqual({
    sceneId: 'stage-1', cameraId: 'camera:Main', timesMs: [800],
  })
  expect(capture).toHaveBeenCalledTimes(3)
  const content = turn.modelMessage()?.content
  expect(content).toHaveLength(16)
  expect(Array.isArray(content) && content.flatMap((part) => part.type === 'text' ? [part.text.split(', ').at(-1)] : []))
    .toEqual([100, 200, 300, 400, 500, 600, 700, 800].map((timeMs) => `${timeMs} ms`))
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
  const fetchFn = vi.fn<typeof fetch>(async (input) => String(input).includes('/preferences')
    ? Response.json({ preferences: [] })
    : Response.json({ medium: 'series' }))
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
  expect(fetchFn).toHaveBeenCalledTimes(2)
  expect(fetchFn).toHaveBeenCalledWith(
    new URL('http://application.example/api/dramas/drama-1/preferences?prefix=agent%3Aprofile'),
    expect.objectContaining({ method: 'GET' }),
  )
  expect(fetchFn).toHaveBeenCalledWith(
    new URL('http://application.example/api/dramas/drama-1'),
    expect.objectContaining({ method: 'GET' }),
  )
})

test.each(['completed', 'missing finish', 'step limit'] as const)('streams and persists seven real script moves (%s)', async (outcome) => {
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  const draft = createDramaSession({ dramaId: scope.dramaId, episodes: {} })
  const episodeId = createEpisode(draft, { title: '第 1 集' })
  const source = createScene(draft, { episodeId, heading: { intExt: 'INT', timeOfDay: '日' } })
  const target = createScene(draft, { episodeId, heading: { intExt: 'EXT', timeOfDay: '夜' } })
  if (!source.ok || !target.ok) throw new Error('Could not create test scenes')
  const original = appendBlocks(draft, createMemoryEntityDictionary(), {
    sceneId: source.value,
    blocks: Array.from({ length: 7 }, (_, index) => ({ type: 'action', text: `第 ${index} 行` })),
  })
  if (!original.ok) throw new Error('Could not create test blocks')
  const snapshot = snapshotRowFromSession(draft)
  const updates: UpdateRow[] = []
  const agentApi = {
    ...createHttpAgentApi(scope.dramaId, new URL('http://application.example'), async () => Response.json({ preferences: [] })),
    scriptStore: {
      readSnapshot: async () => snapshot,
      readUpdates: async () => [...updates],
      appendUpdates: async (_dramaId: string, incoming: UpdateRow[]) => { updates.push(...incoming) },
    },
    listCharacters: async () => ({ ok: true as const, value: [] }),
    listProps: async () => ({ ok: true as const, value: [] }),
    postScriptHistory: async () => ({ ok: true as const, value: null }),
  }
  const usage = {
    inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: undefined, reasoning: undefined },
  }
  const scriptToolCall = (toolCallId: string, toolName: string, input: unknown) =>
    ({ type: 'tool-call', toolCallId, toolName, input: JSON.stringify(input) }) as const
  const scriptCalls = [
    scriptToolCall('task-start', 'manage_script_task', { action: 'start', kind: 'continue_translation', episodeLabel: '第 1 集' }),
    scriptToolCall('read', 'read_script', { episodeId }),
    ...original.value.blockIds.map((blockId, index) => scriptToolCall(`move-${index}`, 'move_block', {
      blockId, fromSceneId: source.value, toSceneId: target.value,
    })),
    scriptToolCall('append', 'append_blocks', { sceneId: target.value, blocks: [{ type: 'action', text: '译文' }] }),
  ]
  const calls: number[] = []
  const model = new MockLanguageModelV3({
    doStream: async ({ prompt }) => {
      const index = calls.length
      calls.push(index)
      let call = scriptCalls[index]
      if (outcome === 'completed' && index === scriptCalls.length) {
        const startResult = prompt.flatMap((entry) => entry.role === 'tool' ? entry.content : [])
          .find((part) => part.type === 'tool-result' && part.toolCallId === 'task-start')
        if (!startResult || startResult.type !== 'tool-result' || startResult.output.type !== 'json') throw new Error('Task ID missing')
        call = scriptToolCall('task-finish', 'manage_script_task', { action: 'finish', ...(startResult.output.value as object) })
      }
      if (!call && outcome === 'step limit') call = scriptToolCall(`review-${index}`, 'read_script', { episodeId })
      const unified = call ? 'tool-calls' : 'stop'
      return { stream: simulateReadableStream({ chunks: [
        ...(index === 5 || !call ? [
          { type: 'text-start' as const, id: 'prose' }, { type: 'text-delta' as const, id: 'prose', delta: '按原稿顺序继续。' },
          { type: 'text-end' as const, id: 'prose' },
        ] : []),
        ...(call ? [call] : []),
        { type: 'finish', finishReason: { unified, raw: unified }, usage },
      ] }) }
    },
  })
  const runtime = createAgentRuntime({
    providers: () => ({
      defaultProvider: 'mock', providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }]]),
    }),
    ...(outcome === 'step limit' ? { stepBudgets: { chat: 12 } } : {}),
  })
  const tools = await runtime.createTools({ scope, agentApi, listAssets: async () => [], locale: 'zh-CN' }, 'mcp-call')
  expect(tools).not.toHaveProperty('manage_script_task')
  expect(tools).not.toHaveProperty('write_todos')
  const sessions = {
    getMessages: async () => [] as UIMessage[],
    putMessages: vi.fn(async (_dramaId: string, _userId: string, _sessionId: string, _messages: UIMessage[]) => true),
  }
  const chunks: UIMessageChunk[] = []
  await runtime.runChat({
    scope, agentApi, sessions, locale: 'zh-CN', listAssets: async () => [],
    message: { id: 'user-message', role: 'user', parts: [{ type: 'text', text: '都接到第 1 集，按照顺序继续翻译' }] },
  }, async (stream) => {
    await stream.pipeTo(new WritableStream<UIMessageChunk>({
      write(chunk) {
        if (chunk.type === 'finish') expect(sessions.putMessages).toHaveBeenCalledTimes(1)
        chunks.push(chunk)
      },
    }))
  })
  expect(calls).toHaveLength(outcome === 'missing finish' ? 11 : 12)
  expect(chunks.at(-1)).toMatchObject({ type: 'finish' })
  const live: ScriptTaskPart[] = []
  const links: ScriptTaskToolPart[] = []
  for (const chunk of chunks) {
    if (chunk.type === 'data-script-task') live.push(chunk as ScriptTaskPart)
    if (chunk.type === 'data-script-task-tool') links.push(chunk as ScriptTaskToolPart)
  }
  const task = live.at(-1)
  expect(live[0]).toMatchObject({ data: { status: 'running', activeCount: 0 } })
  expect(task).toMatchObject({
    id: live[0]?.id,
    data: { status: outcome === 'completed' ? 'completed' : 'incomplete', counts: { moveOperations: 7, appendedBlocks: 1, failedCalls: 0 } },
  })
  expect(links.map(({ id }) => id)).toEqual([
    'read', ...original.value.blockIds.map((_, index) => `move-${index}`), 'append',
    ...(outcome === 'step limit' ? ['review-10', 'review-11'] : []),
  ])
  expect(chunks.findIndex((part) => part.type === 'data-script-task-tool' && part.id === 'move-0')).toBeLessThan(
    chunks.findIndex((part) => part.type === 'tool-input-available' && part.toolCallId === 'move-0'),
  )
  expect(sessions.putMessages.mock.calls[0]?.[3].at(-1)?.parts).toEqual(expect.arrayContaining([task, ...links]))
  const restored = await restoreDrama(agentApi.scriptStore, scope.dramaId)
  const episodeBlocks = restored.getEpisodeBlocks(episodeId)
  const targetIndex = episodeBlocks.findIndex((block) => block.type === 'sceneHeading' && block.sceneId === target.value)
  for (const blockId of original.value.blockIds) {
    expect(episodeBlocks.findIndex((block) => block.blockId === blockId)).toBeGreaterThan(targetIndex)
  }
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
