import { simulateReadableStream } from 'ai'
import type { UIMessage, UIMessageChunk } from 'ai'
import { appendBlocks, createDramaSession, createEpisode, createMemoryEntityDictionary, createScene, restoreDrama, snapshotRowFromSession } from '@dreamloom/script-core'
import type { CameraAgentCapability, CameraAgentCommand, ScriptTaskPart, ScriptTaskToolPart, UpdateRow } from '@dreamloom/script-core'
import { createCanvas } from '@napi-rs/canvas'
import { MockLanguageModelV3 } from 'ai/test'
import { imageSize } from 'image-size'
import { expect, test, vi } from 'vitest'
import { createAgentRuntime, createHttpAgentApi } from '../src/index.js'
import { attachmentPath } from '../src/agent/attachments/references.js'
import { createOpenAILlmProvider } from '../src/agent/llm/openai.js'
import { createCameraPreviewTurn } from '../src/agent/tools/camera-preview.js'
import { createSteerInbox } from '../src/steer-inbox.js'

type ModelStream = Awaited<ReturnType<MockLanguageModelV3['doStream']>>['stream']
type ModelStreamPart = ModelStream extends ReadableStream<infer Part> ? Part : never

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1sAAAAASUVORK5CYII='
const previewFrame = (timeMs: number) => ({ timeMs, data: Uint8Array.from(Buffer.from(png, 'base64')).buffer })

test.each([true, false])('incorporates a mid-turn user instruction after completed tool results=%s and saves its place in the transcript', async (callTool) => {
  const scope = { dramaId: 'd', userId: 'u', sessionId: 's' }
  const inbox = createSteerInbox()
  const steered: UIMessage = { id: 'steer', role: 'user', parts: [{ type: 'text', text: 'Use a blue coat instead' }] }
  const prompts: unknown[] = []
  let transcript: UIMessage[] = []
  const usage = {
    inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: undefined, reasoning: undefined },
  }
  const model = new MockLanguageModelV3({
    doStream: async ({ prompt }) => {
      prompts.push(prompt)
      if (prompts.length === 1) {
        inbox.enqueue(steered)
        return { stream: simulateReadableStream<ModelStreamPart>({ chunks: [
          ...(callTool
            ? [{ type: 'tool-call' as const, toolCallId: 'heading', toolName: 'describe_work', input: '{"title":"Choose a costume"}' }]
            : [{ type: 'text-start' as const, id: 'first' }, { type: 'text-delta' as const, id: 'first', delta: 'A red coat.' }, { type: 'text-end' as const, id: 'first' }]),
          { type: 'finish', finishReason: { unified: callTool ? 'tool-calls' : 'stop', raw: callTool ? 'tool-calls' : 'stop' }, usage },
        ] }) }
      }
      return { stream: simulateReadableStream<ModelStreamPart>({ chunks: [
        { type: 'text-start', id: 'reply' },
        { type: 'text-delta', id: 'reply', delta: 'Using a blue coat.' },
        { type: 'text-end', id: 'reply' },
        { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
      ] }) }
    },
  })
  const runtime = createAgentRuntime({ providers: () => ({ providers: new Map() }) })
  await runtime.runChat({
    scope, locale: 'en', steerInbox: inbox,
    message: { id: 'user', role: 'user', parts: [{ type: 'text', text: 'Choose a costume' }] },
    listAssets: async () => [],
    sessions: {
      getMessages: async () => [],
      putMessages: async (_drama, _user, _session, messages) => { transcript = messages; return true },
    },
    modelProvider: { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model },
    agentApi: createHttpAgentApi('d', new URL('http://application.example'), async () => Response.json({ preferences: [] })),
  }, (stream) => stream.pipeTo(new WritableStream({ write() {} })))
  expect(prompts).toHaveLength(2)
  expect(JSON.stringify(prompts[1])).toContain('Use a blue coat instead')
  expect(transcript.map(({ role }) => role)).toEqual(['user', 'assistant', 'user', 'assistant'])
  expect(transcript[2]).toEqual(steered)
})

test('retains earlier steering messages across repeated model continuations', async () => {
  const scope = { dramaId: 'd', userId: 'u', sessionId: 's' }
  const inbox = createSteerInbox()
  const prompts: unknown[] = []
  const usage = {
    inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: undefined, reasoning: undefined },
  }
  const model = new MockLanguageModelV3({
    doStream: async ({ prompt }) => {
      prompts.push(prompt)
      if (prompts.length < 3) inbox.enqueue({
        id: `steer-${prompts.length}`, role: 'user', parts: [{ type: 'text', text: `instruction-${prompts.length}` }],
      })
      return { stream: simulateReadableStream<ModelStreamPart>({ chunks: [
        { type: 'text-start', id: `text-${prompts.length}` },
        { type: 'text-delta', id: `text-${prompts.length}`, delta: `reply-${prompts.length}` },
        { type: 'text-end', id: `text-${prompts.length}` },
        { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
      ] }) }
    },
  })
  const runtime = createAgentRuntime({ providers: () => ({ providers: new Map() }) })
  await runtime.runChat({
    scope, locale: 'en', steerInbox: inbox,
    message: { id: 'user', role: 'user', parts: [{ type: 'text', text: 'Start' }] },
    listAssets: async () => [], sessions: { getMessages: async () => [], putMessages: async () => true },
    modelProvider: { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model },
    agentApi: createHttpAgentApi('d', new URL('http://application.example'), async () => Response.json({ preferences: [] })),
  }, (stream) => stream.pipeTo(new WritableStream({ write() {} })))
  expect(prompts).toHaveLength(3)
  expect(JSON.stringify(prompts[2])).toContain('instruction-1')
  expect(JSON.stringify(prompts[2])).toContain('instruction-2')
})

test('streams a public work heading with its first operation and saves it in the transcript', async () => {
  const title = 'Check the ferry routes'
  const scope = { dramaId: 'd', userId: 'u', sessionId: 's' }
  const putMessages = vi.fn(async (_d: string, _u: string, _s: string, _messages: UIMessage[]) => true)
  let first = true
  const model = new MockLanguageModelV3({ doStream: async ({ tools }) => {
    expect(tools).toContainEqual(expect.objectContaining({ name: 'describe_work' }))
    const calls: ModelStreamPart[] = first ? [
      { type: 'tool-call', toolCallId: 'heading', toolName: 'describe_work', input: JSON.stringify({ title }) },
      { type: 'tool-call', toolCallId: 'people', toolName: 'list_characters', input: '{}' },
    ] : []
    first = false
    const reason = calls.length ? 'tool-calls' : 'stop'
    return { stream: simulateReadableStream<ModelStreamPart>({ chunks: [...calls, {
      type: 'finish', finishReason: { unified: reason, raw: reason },
      usage: { inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 1, text: undefined, reasoning: undefined } },
    }] }) }
  } })
  const runtime = createAgentRuntime({ providers: () => ({ providers: new Map() }) })
  const chunks: UIMessageChunk[] = []
  await runtime.runChat({
    scope, locale: 'en', message: { id: 'user', role: 'user', parts: [{ type: 'text', text: title }] },
    listAssets: async () => [], sessions: { getMessages: async () => [], putMessages },
    modelProvider: { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model },
    agentApi: createHttpAgentApi('d', new URL('http://application.example'), async () => Response.json({ preferences: [], characters: [] })),
  }, (stream) => stream.pipeTo(new WritableStream({ write(chunk) { chunks.push(chunk) } })))
  expect(chunks).toContainEqual(expect.objectContaining({ type: 'tool-output-available', toolCallId: 'heading', output: { title } }))
  expect(putMessages.mock.lastCall?.[3].at(-1)?.parts).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'tool-describe_work', state: 'output-available', output: { title } }),
    expect.objectContaining({ type: 'tool-list_characters', toolCallId: 'people' }),
  ]))
})

test('reuses one saved video job and executes the second identical request during continuation', async () => {
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  const user: UIMessage = { id: 'user', role: 'user', parts: [{ type: 'text', text: 'Create two takes' }] }
  const transcript: UIMessage[] = [user, { id: 'assistant', role: 'assistant', parts: [
    { type: 'step-start' },
    {
      type: 'tool-create_video_job', toolCallId: 'saved-take', state: 'output-available',
      input: { prompt: 'Opening' }, output: { jobId: 'saved-job', status: 'queued', assetIds: null },
    },
    { type: 'data-agent-turn-status', data: 'stopped' },
  ] }]
  const createVideoJob = vi.fn(async () => ({
    ok: true as const, value: { id: 'new-job', status: 'queued', assetIds: null, error: null },
  }))
  const usage = {
    inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: undefined, reasoning: undefined },
  }
  const model = new MockLanguageModelV3({
    doStream: async ({ prompt }) => {
      const hasNewCalls = JSON.stringify(prompt).includes('second-take')
      return { stream: simulateReadableStream<ModelStreamPart>({ chunks: hasNewCalls
        ? [{ type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage }]
        : [
            ...['first-take', 'second-take'].map((toolCallId) => ({
              type: 'tool-call' as const, toolCallId, toolName: 'create_video_job',
              input: '{"prompt":"Opening","referenceAssetIds":[]}',
            })),
            { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
          ] }) }
    },
  })
  const runtime = createAgentRuntime({ providers: () => ({ providers: new Map() }) })
  const chunks: UIMessageChunk[] = []
  await runtime.runChat({
    scope, locale: 'en', message: user, continueTurn: true, listAssets: async () => [],
    sessions: {
      getMessages: async () => transcript,
      putMessages: async () => true,
      updateAssistantMessage: async () => true,
    },
    modelProvider: { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model },
    agentApi: {
      ...createHttpAgentApi(scope.dramaId, new URL('http://application.example'), async () => Response.json({ preferences: [] })),
      createVideoJob,
    },
  }, (stream) => stream.pipeTo(new WritableStream({ write(chunk) { chunks.push(chunk) } })))
  expect(createVideoJob).toHaveBeenCalledOnce()
  expect(chunks).toEqual(expect.arrayContaining([
    expect.objectContaining({ toolCallId: 'first-take', output: expect.objectContaining({ jobId: 'saved-job' }) }),
    expect.objectContaining({ toolCallId: 'second-take', output: expect.objectContaining({ jobId: 'new-job' }) }),
    expect.objectContaining({ type: 'finish' }),
  ]))
})

test.each([
  'backfilled', 'failed', 'stopped', 'no todo',
] as const)('handles an image job with outcome %s without another user message', async (outcome) => {
  const scope = { dramaId: 'drama-image-review', userId: 'user-1', sessionId: 'session-1' }
  const draft = createDramaSession({ dramaId: scope.dramaId, episodes: {} })
  const episodeId = createEpisode(draft, { title: 'Episode 1' })
  const heading = draft.getEpisodeBlocks(episodeId)[0]
  if (heading?.type !== 'sceneHeading') throw new Error('Missing initial scene')
  const { sceneId } = heading
  const shot = { id: 'shot_review', episodeId, sceneId, order: 0, description: 'Opening', assetId: 'asset_old', createdAt: 1 }
  draft.upsertShot(shot)

  const controller = new AbortController()
  const imageJob = { id: 'imgjob_review', assetIds: ['asset_new'], error: null }
  let statusReads = 0
  const createImageJob = vi.fn(async () => ({ ok: true as const, value: { ...imageJob, status: 'queued', assetIds: null } }))
  const agentApi = {
    ...createHttpAgentApi(scope.dramaId, new URL('http://application.example'), async () => Response.json({ preferences: [] })),
    createImageJob,
    listImageProviders: async () => ({ ok: true as const, value: { providers: [], defaultProvider: null } }),
    getImageJob: async () => {
      if (outcome === 'stopped') controller.abort()
      if (outcome === 'failed') {
        statusReads++
        return { ok: true as const, value: {
          ...imageJob, status: 'failed', assetIds: null, error: { code: 'FAILED', message: 'Image provider rejected the job' },
        } }
      }
      if (++statusReads > 1) draft.upsertShot({ ...shot, assetId: 'asset_new' })
      return { ok: true as const, value: { ...imageJob, status: 'succeeded' } }
    },
    scriptStore: {
      readSnapshot: async () => snapshotRowFromSession(draft),
      readUpdates: async () => [],
      appendUpdates: async () => { throw new Error('Unexpected script write during review') },
    },
  }
  const usage = {
    inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: undefined, reasoning: undefined },
  }
  const todo = { id: 'review', content: 'Verify the regenerated shot', status: 'pending' }
  const remainingTodo = { id: 'continuity', content: 'Verify the shot is attached to the opening scene', status: 'pending' }
  const callTool = (toolCallId: string, toolName: string, input: object) => ({
    type: 'tool-call' as const, toolCallId, toolName, input: JSON.stringify(input),
  })
  const calls = [
    ...(outcome === 'no todo' ? [] : [callTool('plan', 'write_todos', { todos: [todo, remainingTodo] })]),
    callTool('generate', 'generate_storyboard_image', { shotId: shot.id, sceneId, prompt: 'Opening', characterIds: [] }),
    undefined,
    ...(outcome === 'backfilled' ? [
      callTool('verify', 'get_shots_by_scene', { sceneId }),
      callTool('complete', 'write_todos', { todos: [todo, remainingTodo].map((item) => ({ ...item, status: 'completed' })) }),
    ] : []),
  ]
  let step = 0
  const model = new MockLanguageModelV3({
    doStream: async ({ prompt }) => {
      const current = step++
      if (current === 3 && outcome === 'backfilled') {
        expect(draft.getShot(shot.id)?.assetId).toBe('asset_new')
        expect(JSON.stringify(prompt)).toContain('imgjob_review')
        expect(JSON.stringify(prompt)).toContain('asset_new')
      }
      if (current === 3 && outcome === 'failed') {
        expect(JSON.stringify(prompt)).toContain('Image provider rejected the job')
      }
      if (current === 4 && outcome === 'backfilled') {
        const toolResults = prompt.flatMap((message) => message.role === 'tool' ? message.content : [])
        expect(toolResults).toContainEqual(expect.objectContaining({
          type: 'tool-result', toolCallId: 'verify', output: {
            type: 'json', value: expect.objectContaining({ shots: [expect.objectContaining({ assetId: 'asset_new' })] }),
          },
        }))
      }
      const call = calls[current]
      const reason = call ? 'tool-calls' : 'stop'
      const text = current === 5 ? 'Verified the new shot.' : current === 3 ? 'Image generation failed.' : 'Waiting for the image.'
      return { stream: simulateReadableStream({ chunks: [
        ...(call ? [call] : [
          { type: 'text-start' as const, id: 'reply' },
          { type: 'text-delta' as const, id: 'reply', delta: text },
          { type: 'text-end' as const, id: 'reply' },
        ]),
        { type: 'finish', finishReason: { unified: reason, raw: reason }, usage },
      ] }) }
    },
  })
  const runtime = createAgentRuntime({
    providers: () => ({
      defaultProvider: 'mock',
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }]]),
    }),
  })
  const sessions = {
    getMessages: async () => [] as UIMessage[],
    putMessages: vi.fn(async (_dramaId: string, _userId: string, _sessionId: string, _messages: UIMessage[]) => true),
    updateAssistantMessage: vi.fn(async (_dramaId: string, _userId: string, _sessionId: string, _message: UIMessage) => true),
  }
  const chunks: UIMessageChunk[] = []
  await runtime.runChat({
    scope, agentApi, sessions, signal: controller.signal, locale: 'en', listAssets: async () => [],
    message: { id: 'user-message', role: 'user', parts: [{ type: 'text', text: 'Regenerate and verify the opening shot' }] },
  }, async (stream) => {
    await stream.pipeTo(new WritableStream<UIMessageChunk>({ write: (chunk) => { chunks.push(chunk) } }))
  })

  expect(step).toBe({ backfilled: 6, failed: 4, stopped: 3, 'no todo': 2 }[outcome])
  expect(statusReads).toBe({ backfilled: 2, failed: 1, stopped: 1, 'no todo': 0 }[outcome])
  expect(createImageJob).toHaveBeenCalledTimes(1)
  expect(chunks.filter(({ type }) => type === 'start')).toHaveLength(1)
  expect(chunks.filter(({ type }) => type === 'finish')).toHaveLength(outcome === 'stopped' ? 0 : 1)
  const saved = sessions.updateAssistantMessage.mock.lastCall?.[3]
  expect(saved?.id).toBe(sessions.putMessages.mock.lastCall?.[3].at(-1)?.id)
  if (outcome === 'backfilled') {
    expect(saved?.parts).toContainEqual(expect.objectContaining({
      type: 'tool-write_todos', output: { todos: [todo, remainingTodo].map((item) => ({ ...item, status: 'completed' })) },
    }))
    expect(saved?.parts).toContainEqual(expect.objectContaining({ type: 'text', text: 'Verified the new shot.' }))
  } else if (outcome === 'failed') {
    expect(saved?.parts).toContainEqual(expect.objectContaining({ type: 'tool-write_todos', output: { todos: [todo, remainingTodo] } }))
    expect(saved?.parts).toContainEqual(expect.objectContaining({ type: 'text', text: 'Image generation failed.' }))
  } else if (outcome === 'stopped') {
    expect(chunks.at(-1)?.type).toBe('abort')
  }
})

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
  expect(sessions.updateAssistantMessage.mock.lastCall?.[3].parts).toContainEqual({
    type: 'data-agent-budget',
    data: { task: 'chat', usedSteps: 10, maxSteps: 10 },
  })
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

test('only the last camera preview frame reaches the vision model and only timestamps reach chat history', async () => {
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
      expect(imageParts).toHaveLength(1)
      expect(JSON.stringify(prompt)).toContain('700 ms')
      expect(JSON.stringify(prompt)).not.toContain('200 ms')
      if (step === 2) {
        return { stream: simulateReadableStream({ chunks: [
          { type: 'tool-call', toolCallId: 'list-after-preview', toolName: 'list_assets', input: '{}' },
          { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
        ] }) }
      }
      return { stream: simulateReadableStream({ chunks: [
        { type: 'text-start', id: 'text' }, { type: 'text-delta', id: 'text', delta: '已查看动作画面。' },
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
    scope, sessions, cameraStudio, message, steerInbox: createSteerInbox(), locale: 'zh-CN', listAssets: async () => [],
    agentApi: createHttpAgentApi(scope.dramaId, new URL('http://application.example'), async () => Response.json({ preferences: [] })),
  }, async (stream) => {
    const reader = stream.getReader()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      chunks.push(value)
    }
  })

  expect(step).toBe(3)
  expect(chunks).toContainEqual(expect.objectContaining({
    type: 'tool-output-available', output: { sceneId: 'stage-1', cameraId: 'camera:Main', timesMs: [200, 700] },
  }))
  expect(sessions.putMessages).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(sessions.putMessages.mock.calls)).not.toMatch(/base64|"frames"|"data"/)
  expect(JSON.stringify(chunks)).not.toContain(png)
})

test('model steps receive metadata for earlier attachments and native images for the current message', async () => {
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  const origin = new URL('http://application.example')
  const upload = (messageId: string, attachmentId: string): UIMessage => ({
    id: messageId, role: 'user', parts: [{
      type: 'file', mediaType: 'image/png', url: new URL(attachmentPath(scope, attachmentId), origin).href,
    }],
  })
  const previous = upload('previous-user', 'historical-image')
  const message = upload('user-message', 'current-image')
  const sessions = {
    getMessages: async (): Promise<UIMessage[]> => [
      previous, { id: 'previous-assistant', role: 'assistant', parts: [{ type: 'text', text: 'I reviewed the reference.' }] },
    ],
    putMessages: vi.fn(async (_drama: string, _user: string, _session: string, _messages: UIMessage[]) => true),
  }
  const bytes = Buffer.from(png, 'base64')
  const readFiles: string[] = []
  const agentApi = createHttpAgentApi(scope.dramaId, origin, async (input) => {
    const path = new URL(String(input)).pathname
    if (path.endsWith('/attachments')) {
      return Response.json({ attachments: [
        { id: 'historical-image', originalName: 'previous.png', mimeType: 'image/png', sizeBytes: bytes.byteLength, createdAt: 0 },
      ] })
    }
    if (path.endsWith('/content')) {
      readFiles.push(path)
      return new Response(bytes, { headers: { 'content-type': 'image/png' } })
    }
    return Response.json({ preferences: [] })
  })
  const usage = {
    inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: undefined, reasoning: undefined },
  }
  const model = new MockLanguageModelV3({
    doStream: [
      { stream: simulateReadableStream({ chunks: [
        { type: 'tool-call', toolCallId: 'list', toolName: 'list_assets', input: '{}' },
        { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
      ] }) },
      { stream: simulateReadableStream({ chunks: [
        { type: 'text-start', id: 'text' }, { type: 'text-delta', id: 'text', delta: 'Reviewed the new reference.' },
        { type: 'text-end', id: 'text' }, { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
      ] }) },
    ],
  })
  const runtime = createAgentRuntime({ providers: () => ({ providers: new Map() }) })
  await runtime.runChat({
    scope, sessions, message, agentApi, locale: 'en', listAssets: async () => [],
    modelProvider: {
      id: 'mock', capabilities: { models: ['mock'], toolCalling: true, nativeFileMediaTypes: ['image/png'] }, model: () => model,
    },
  }, (stream) => stream.pipeTo(new WritableStream<UIMessageChunk>()))

  expect(model.doStreamCalls).toHaveLength(2)
  for (const { prompt } of model.doStreamCalls) {
    const parts = prompt.flatMap((entry) => entry.role === 'user' ? entry.content : [])
    expect(parts.filter((part) => part.type === 'file')).toHaveLength(1)
    expect(parts).toContainEqual({
      type: 'text',
      text: expect.stringContaining('附件ID: historical-image\n文件名: previous.png\nMIME: image/png'),
    })
  }
  expect(readFiles).toEqual([attachmentPath(scope, 'current-image')])
  expect(sessions.putMessages.mock.lastCall?.[3][0]).toEqual(previous)
  expect(sessions.putMessages.mock.lastCall?.[3][2]).toEqual(message)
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

test('replaces the previous preview with the latest requested frame', async () => {
  const capture = vi.fn(async (command: CameraAgentCommand) => {
    if (command.type !== 'previewFrames') throw new Error('Unexpected camera command')
    return { type: 'previewFrames', sceneId: command.sceneId, cameraId: 'camera:Main', frames: (command.timesMs ?? [0]).map(previewFrame) } as const
  })
  const turn = createCameraPreviewTurn(capture, 'zh-CN')!
  const preview = (timesMs: number[], toolCallId: string) => turn.tool.execute!(
    { sceneId: 'stage-1', timesMs }, { toolCallId, messages: [], context: {} },
  )

  await preview([0, 100, 200, 300], 'first')
  await preview([400, 500, 600, 700], 'second')
  await expect(preview([50], 'earlier-time')).resolves.toEqual({
    sceneId: 'stage-1', cameraId: 'camera:Main', timesMs: [50],
  })
  expect(capture).toHaveBeenCalledTimes(3)
  expect(turn.modelMessage()?.content).toEqual([
    { type: 'text', text: 'Camera Studio — stage-1, camera:Main, 50 ms' },
    { type: 'file', mediaType: 'image/png', data: new Uint8Array(previewFrame(50).data) },
  ])
  turn.clear()
  expect(turn.modelMessage()).toBeUndefined()
})

test('encodes a detailed 3D preview as a smaller 640×360 JPEG for a compatible model', async () => {
  const canvas = createCanvas(768, 432)
  const context = canvas.getContext('2d')
  const texture = context.createImageData(768, 432)
  let sample = 1
  for (let offset = 0; offset < texture.data.length; offset += 4) {
    sample = Math.imul(sample, 1_664_525) + 1_013_904_223
    texture.data[offset] = sample >>> 24
    texture.data[offset + 1] = (sample >>> 16) & 255
    texture.data[offset + 2] = (sample >>> 8) & 255
    texture.data[offset + 3] = 255
  }
  context.putImageData(texture, 0, 0)
  const data = Uint8Array.from(await canvas.encode('png')).buffer
  const turn = createCameraPreviewTurn(async ({ sceneId }) => ({
    type: 'previewFrames', sceneId: sceneId!, cameraId: 'camera:Main', frames: [{ timeMs: 0, data }],
  }), 'zh-CN', ['image/png', 'image/jpeg'])!

  await expect(turn.tool.execute!(
    { sceneId: 'stage-1' }, { toolCallId: 'latest', messages: [], context: {} },
  )).resolves.toEqual({ sceneId: 'stage-1', cameraId: 'camera:Main', timesMs: [0] })
  const content = turn.modelMessage()?.content
  const image = Array.isArray(content) ? content.find((part) => part.type === 'file') : undefined
  expect(image?.mediaType).toBe('image/jpeg')
  expect(image?.data).toBeInstanceOf(Uint8Array)
  const encoded = image!.data as Uint8Array
  expect(imageSize(encoded)).toMatchObject({ type: 'jpg', width: 640, height: 360 })
  expect(encoded.byteLength).toBeLessThan(data.byteLength / 2)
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

test.each([
  ['response headers', true],
  ['the first token', true],
  ['partial output', true],
  ['response headers', false],
  ['the first token', false],
  ['partial output', false],
] as const)('retries a timeout waiting for %s (recovers: %s)', async (waitingFor, recovers) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const stop = new AbortController()
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => { markStarted = resolve })
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  const sessions = {
    getMessages: vi.fn(async () => [] as UIMessage[]),
    putMessages: vi.fn(async (_drama: string, _user: string, _session: string, _messages: UIMessage[]) => true),
  }
  let attempts = 0
  let firstSignal: AbortSignal | undefined
  let manuallyResuming = false
  const model = new MockLanguageModelV3({
    doStream: async ({ abortSignal }) => {
      markStarted()
      attempts++
      firstSignal ??= abortSignal
      if (manuallyResuming || (recovers && attempts === 2)) {
        return { stream: simulateReadableStream({ initialDelayInMs: null, chunkDelayInMs: null, chunks: [
          { type: 'text-start', id: 'answer' },
          { type: 'text-delta', id: 'answer', delta: 'Recovered.' },
          { type: 'text-end', id: 'answer' },
          { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: {
            inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
            outputTokens: { total: 1, text: undefined, reasoning: undefined },
          } },
        ] }) }
      }
      if (waitingFor === 'response headers') {
        return new Promise((_, reject) => {
          abortSignal!.addEventListener('abort', () => reject(abortSignal!.reason), { once: true })
        })
      }
      return {
        stream: new ReadableStream({
          start(output) {
            output.enqueue({ type: 'response-metadata', id: 'reply' })
            if (waitingFor === 'partial output') {
              output.enqueue({ type: 'text-start', id: 'partial' })
              output.enqueue({ type: 'text-delta', id: 'partial', delta: 'Discarded attempt.' })
            }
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
  const input = {
    scope,
    sessions,
    message: { id: 'user-message', role: 'user', parts: [{ type: 'text', text: 'Hi' }] },
    locale: 'zh-CN' as const,
    listAssets: async () => [],
    agentApi: createHttpAgentApi(scope.dramaId, new URL('http://application.example'), async () => Response.json({ preferences: [] })),
    signal: stop.signal,
  }
  const consume = async (stream: ReadableStream<UIMessageChunk>) => {
    await stream.pipeTo(new WritableStream<UIMessageChunk>({
      write(chunk) { chunks.push(chunk) },
    }))
  }
  const turn = runtime.runChat(input, consume)
  try {
    await Promise.race([started, turn])
    const timeoutMs = waitingFor === 'partial output' ? 60_000 : 90_000
    await vi.advanceTimersByTimeAsync(timeoutMs - 1)
    expect(firstSignal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(firstSignal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync((timeoutMs + 10_000) * 10)
    expect(attempts).toBe(recovers ? 2 : 11)
    await turn
    if (recovers) {
      expect(chunks).toContainEqual({ type: 'text-delta', id: 'answer', delta: 'Recovered.' })
      if (waitingFor === 'partial output') {
        expect(chunks).toContainEqual({ type: 'custom', kind: 'dreamloom.model-response-retry' })
      }
      expect(chunks.at(-1)).toMatchObject({ type: 'finish' })
      expect(sessions.putMessages).toHaveBeenCalledOnce()
    } else {
      expect(chunks.at(-1)).toEqual({ type: 'error', errorText: 'AGENT_MODEL_TIMEOUT' })
      const interrupted = sessions.putMessages.mock.lastCall![3]
      expect(interrupted).toMatchObject([
        { id: 'user-message', role: 'user' },
        { role: 'assistant', parts: [
          { type: 'data-agent-turn-status', data: 'error' },
          { type: 'data-agent-model-timeout' },
        ] },
      ])
      sessions.getMessages.mockResolvedValue(interrupted)
      manuallyResuming = true
      await runtime.runChat({ ...input, retryModelTimeout: true }, consume)
      expect(chunks.at(-1)).toMatchObject({ type: 'finish' })
      expect(sessions.putMessages.mock.lastCall?.[3][1]).toMatchObject({
        id: interrupted[1]?.id,
        parts: [{ type: 'step-start' }, expect.objectContaining({ type: 'text', text: 'Recovered.' })],
      })
    }
    expect(JSON.stringify(sessions.putMessages.mock.lastCall?.[3])).not.toContain('Discarded attempt.')
  } finally {
    stop.abort()
    vi.useRealTimers()
    await turn
  }
})

test.each([
  { failure: 'fetch error', failedAttempts: 10, expected: 'finish' },
  { failure: 'provider-side network timeout', failedAttempts: 1, expected: 'finish' },
  { failure: 'socket reset', failedAttempts: 1, expected: 'finish' },
  { failure: 'premature EOF', failedAttempts: 1, expected: 'finish' },
  { failure: 'rate limit', failedAttempts: 1, expected: 'finish' },
  { failure: 'unavailable model service', failedAttempts: 1, expected: 'finish' },
  { failure: 'provider overload', failedAttempts: 1, expected: 'finish' },
  { failure: 'invalid streaming request', failedAttempts: 1, expected: 'error' },
  { failure: 'invalid API key', failedAttempts: 1, expected: 'error' },
  { failure: 'stop during backoff', failedAttempts: 1, expected: 'abort' },
])('handles $failure at the model transport', async ({ failure, failedAttempts, expected }) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const stop = new AbortController()
  const encoder = new TextEncoder()
  const data = (delta: { content?: string }, finishReason: string | null = null) => encoder.encode(`data: ${JSON.stringify({
    id: 'chat-reply', model: 'test-model', choices: [{ index: 0, delta, finish_reason: finishReason }],
  })}\n\n`)
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => { markStarted = resolve })
  let attempts = 0
  const modelProvider = createOpenAILlmProvider({
    apiKey: 'test-key',
    defaultModel: 'test-model',
    fetch: async () => {
      attempts++
      markStarted()
      if (attempts <= failedAttempts) {
        if (failure === 'fetch error' || failure === 'stop during backoff') {
          throw new TypeError('fetch failed', { cause: Object.assign(new Error('Connection reset'), { code: 'ECONNRESET' }) })
        }
        if (failure === 'provider-side network timeout') {
          throw new DOMException('The provider connection timed out', 'TimeoutError')
        }
        if (failure === 'rate limit' || failure === 'unavailable model service' || failure === 'invalid API key') {
          const status = failure === 'rate limit' ? 429 : failure === 'unavailable model service' ? 503 : 401
          return Response.json({ error: { message: failure } }, {
            status, ...(failure === 'rate limit' && { headers: { 'retry-after': '4' } }),
          })
        }
        if (failure === 'provider overload' || failure === 'invalid streaming request') {
          const code = failure === 'provider overload' ? 'overloaded_error' : 'invalid_request_error'
          return new Response(`data: ${JSON.stringify({ error: { code, message: failure } })}\n\n`, {
            headers: { 'content-type': 'text/event-stream' },
          })
        }
        return new Response(new ReadableStream<Uint8Array>({
          start(output) {
            output.enqueue(data({ content: 'Discarded provider output' }))
            if (failure === 'socket reset') {
              setTimeout(() => output.error(new TypeError('terminated', {
                cause: Object.assign(new Error('Socket closed'), { code: 'UND_ERR_SOCKET' }),
              })), 20)
            } else {
              output.close()
            }
          },
        }), { headers: { 'content-type': 'text/event-stream' } })
      }
      return new Response(new ReadableStream<Uint8Array>({
        start(output) {
          output.enqueue(data({ content: 'Recovered from the model transport.' }))
          output.enqueue(data({}, 'stop'))
          output.enqueue(encoder.encode('data: [DONE]\n\n'))
          output.close()
        },
      }), { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  const sessions = {
    getMessages: async () => [] as UIMessage[],
    putMessages: vi.fn(async (_drama: string, _user: string, _session: string, _messages: UIMessage[]) => true),
  }
  const chunks: UIMessageChunk[] = []
  const runtime = createAgentRuntime({ providers: () => ({ providers: new Map() }) })
  const turn = runtime.runChat({
    scope, sessions, modelProvider, signal: stop.signal, locale: 'en', listAssets: async () => [],
    message: { id: 'user-message', role: 'user', parts: [{ type: 'text', text: 'Hi' }] },
    agentApi: createHttpAgentApi(scope.dramaId, new URL('http://application.example'), async () => Response.json({ preferences: [] })),
  }, (stream) => stream.pipeTo(new WritableStream({
    write(chunk) { chunks.push(chunk) },
  })))
  try {
    await Promise.race([started, turn])
    if (expected === 'abort') {
      await vi.advanceTimersByTimeAsync(0)
      expect(attempts).toBe(1)
      stop.abort()
    }
    if (failure === 'rate limit') {
      await vi.advanceTimersByTimeAsync(3_999)
      expect(attempts).toBe(1)
    }
    await vi.advanceTimersByTimeAsync(120_000)
    await turn
    if (expected === 'finish') {
      expect(attempts).toBe(failedAttempts + 1)
      expect(chunks.at(-1)).toMatchObject({ type: 'finish' })
      expect(sessions.putMessages.mock.lastCall?.[3][1]?.parts).toEqual([
        { type: 'step-start' },
        expect.objectContaining({ type: 'text', text: 'Recovered from the model transport.' }),
      ])
    } else {
      expect(attempts).toBe(1)
      expect(chunks.at(-1)).toMatchObject({ type: expected })
      expect(chunks.filter(({ type }) => type === expected)).toHaveLength(1)
      expect(sessions.putMessages).not.toHaveBeenCalled()
    }
  } finally {
    stop.abort()
    vi.useRealTimers()
    await turn
  }
})

test.each([
  { recovery: 'automatic timeout retry', failure: 'timeout', automatic: true },
  { recovery: 'manual resume after timeouts', failure: 'timeout', automatic: false },
  { recovery: 'manual resume after connection failures', failure: 'connection', automatic: false },
  { recovery: 'continuation after a user stop', failure: 'stop', automatic: false },
  { recovery: 'continuation after an execution error', failure: 'error', automatic: false },
  { recovery: 'continuation after stopping a partially completed tool step', failure: 'tool-stop', automatic: false },
])('$recovery preserves the completed model steps and tool results', async ({ failure, automatic }) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const stop = new AbortController()
  const firstTurn = new AbortController()
  const ordinaryInterruption = failure === 'stop' || failure === 'error' || failure === 'tool-stop'
  let transcript: UIMessage[] = []
  const sessions = {
    getMessages: async () => transcript,
    putMessages: async (_drama: string, _user: string, _session: string, messages: UIMessage[]) => {
      transcript = messages
      return true
    },
    updateAssistantMessage: async (_drama: string, _user: string, _session: string, message: UIMessage) => {
      transcript = [...transcript.slice(0, -1), message]
      return true
    },
  }
  const usage = {
    inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: undefined, reasoning: undefined },
  }
  let steps = 0
  let resumedPrompt = ''
  let taskId: string | undefined
  const recoveryStep = ordinaryInterruption || automatic ? 4 : 14
  const interruptionCode = failure === 'timeout' ? 'AGENT_MODEL_TIMEOUT' : 'AGENT_MODEL_CONNECTION_INTERRUPTED'
  const interruptionPart = failure === 'timeout' ? 'data-agent-model-timeout' : 'data-agent-model-connection-interrupted'
  let markInterruptedStep!: () => void
  const interruptedStep = new Promise<void>((resolve) => { markInterruptedStep = resolve })
  const model = new MockLanguageModelV3({
    doStream: async ({ prompt, abortSignal }) => {
      steps++
      if (steps === 1) {
        return { stream: simulateReadableStream({ initialDelayInMs: null, chunkDelayInMs: null, chunks: [
          { type: 'tool-call', toolCallId: 'task-start', toolName: 'manage_script_task', input: '{"action":"start","kind":"reorganize"}' },
          { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
        ] }) }
      }
      if (steps === 2) {
        return { stream: simulateReadableStream({ initialDelayInMs: null, chunkDelayInMs: null, chunks: [
          { type: 'tool-call', toolCallId: 'completed-call', toolName: 'upsert_character', input: '{"name":"Alice"}' },
          { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
        ] }) }
      }
      if (steps < recoveryStep) {
        if (failure === 'tool-stop') {
          return { stream: simulateReadableStream({ initialDelayInMs: null, chunkDelayInMs: null, chunks: [
            { type: 'text-start', id: 'unfinished' },
            { type: 'text-delta', id: 'unfinished', delta: 'Unfinished text' },
            { type: 'text-end', id: 'unfinished' },
            { type: 'tool-call', toolCallId: 'partial-write', toolName: 'upsert_character', input: '{"name":"Bob"}' },
            { type: 'tool-call', toolCallId: 'unfinished-call', toolName: 'upsert_character', input: '{"name":"Carol"}' },
            { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
          ] }) }
        }
        if (failure === 'connection' && steps % 2 === 0) {
          throw new TypeError('fetch failed')
        }
        return { stream: new ReadableStream({
          start(output) {
            output.enqueue({ type: 'text-start', id: 'unfinished' })
            output.enqueue({ type: 'text-delta', id: 'unfinished', delta: 'Unfinished text' })
            output.enqueue({ type: 'tool-call', toolCallId: 'unfinished-call', toolName: 'upsert_character', input: '{"name":"Bob"}' })
            abortSignal!.addEventListener('abort', () => output.error(abortSignal!.reason), { once: true })
            if (failure === 'error') {
              output.enqueue({ type: 'finish', finishReason: { unified: 'error', raw: 'error' }, usage })
              output.close()
            } else if (failure === 'connection') {
              setTimeout(() => output.error(new TypeError('terminated')), 20)
            }
            markInterruptedStep()
          },
        }) }
      }
      if (steps === recoveryStep) {
        resumedPrompt = JSON.stringify(prompt)
        return { stream: simulateReadableStream({ initialDelayInMs: null, chunkDelayInMs: null, chunks: [
          ...(ordinaryInterruption ? [
            { type: 'tool-call' as const, toolCallId: 'completed-call', toolName: 'upsert_character',
              input: JSON.stringify({ name: failure === 'tool-stop' ? 'Bob' : 'Alice' }) },
          ] : []),
          { type: 'tool-call', toolCallId: 'task-finish', toolName: 'manage_script_task', input: JSON.stringify({ action: 'finish', taskId }) },
          { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
        ] }) }
      }
      return { stream: simulateReadableStream({ initialDelayInMs: null, chunkDelayInMs: null, chunks: [
        { type: 'text-start', id: 'answer' },
        { type: 'text-delta', id: 'answer', delta: 'Complete.' },
        { type: 'text-end', id: 'answer' },
        { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
      ] }) }
    },
  })
  const scope = { dramaId: 'drama-1', userId: 'user-1', sessionId: 'session-1' }
  const runtime = createAgentRuntime({ providers: () => ({ providers: new Map() }) })
  const writtenNames: string[] = []
  const input = {
    scope, sessions, locale: 'en' as const, listAssets: async () => [], signal: stop.signal,
    modelProvider: { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model },
    message: { id: 'user-message', role: 'user', parts: [{ type: 'text', text: 'Build the cast' }] },
    agentApi: createHttpAgentApi(scope.dramaId, new URL('http://application.example'), async (url, init) => {
      if (String(url).endsWith('/characters')) return Response.json({ characters: [] })
      if (String(url).includes('/characters/') && init?.method === 'PUT') {
        const { name } = JSON.parse(String(init.body)) as { name: string }
        if (name === 'Carol') {
          return new Promise<Response>((resolve) => {
            const cancelled = () => resolve(new Response(null, { status: 503 }))
            if (firstTurn.signal.aborted) cancelled()
            else firstTurn.signal.addEventListener('abort', cancelled, { once: true })
          })
        }
        writtenNames.push(name)
        return new Response(null, { status: 204 })
      }
      return Response.json({ preferences: [] })
    }),
  }
  const chunks: UIMessageChunk[] = []
  const consume = (stream: ReadableStream<UIMessageChunk>) => stream.pipeTo(new WritableStream({
    write(chunk) {
      chunks.push(chunk)
      if (chunk.type === 'tool-output-available' && chunk.toolCallId === 'partial-write') markInterruptedStep()
    },
  }))
  const turn = runtime.runChat({ ...input, signal: AbortSignal.any([stop.signal, firstTurn.signal]) }, consume)
  try {
    await Promise.race([interruptedStep, turn])
    const reply = transcript[1]!
    const savedTask = reply.parts.find((part) => part.type === 'data-script-task') as ScriptTaskPart
    taskId = savedTask.id
    if (failure === 'stop' || failure === 'tool-stop') firstTurn.abort()
    if (!ordinaryInterruption) await vi.advanceTimersByTimeAsync(750_001)
    await turn
    if (ordinaryInterruption) {
      expect(transcript[1]?.parts).toContainEqual({
        type: 'data-agent-turn-status', data: failure === 'error' ? 'error' : 'stopped',
      })
      await expect(runtime.runChat({
        ...input, retryModelTimeout: true, message: { ...input.message, id: 'deleted-branch' },
      }, consume)).rejects.toMatchObject({ statusCode: 400 })
      await expect(runtime.runChat({
        ...input, continueTurn: true, message: { ...input.message, metadata: { editId: 'other-attempt' } },
      }, consume)).rejects.toMatchObject({ statusCode: 400 })
      await runtime.runChat({ ...input, continueTurn: true }, consume)
      await expect(runtime.runChat({ ...input, continueTurn: true }, consume)).rejects.toMatchObject({
        statusCode: 400,
      })
    } else if (!automatic) {
      expect(steps).toBe(13)
      expect(chunks.at(-1)).toEqual({ type: 'error', errorText: interruptionCode })
      expect(transcript[1]?.parts.filter(({ type }) => type === interruptionPart)).toEqual([
        { type: interruptionPart, data: true },
      ])
      expect(transcript[1]?.parts).toContainEqual(expect.objectContaining({
        type: 'data-script-task', id: taskId, data: expect.objectContaining({ status: 'incomplete' }),
      }))
      await runtime.runChat({ ...input, retryModelTimeout: true }, consume)
    }

    expect(chunks.at(-1)).toMatchObject({ type: 'finish' })
    expect(steps).toBe(recoveryStep + 1)
    expect(writtenNames).toEqual(failure === 'tool-stop' ? ['Alice', 'Bob'] : ['Alice'])
    expect(resumedPrompt).toContain('completed-call')
    expect(resumedPrompt).toContain('Alice')
    expect(resumedPrompt).not.toContain('Unfinished text')
    expect(resumedPrompt).not.toContain('unfinished-call')
    if (failure === 'tool-stop') expect(resumedPrompt).toContain('partial-write')
    expect(transcript.map(({ id }) => id)).toEqual(['user-message', reply.id])
    expect(transcript[1]?.parts).toContainEqual(expect.objectContaining({ toolCallId: 'completed-call' }))
    expect(transcript[1]?.parts).toContainEqual(expect.objectContaining({ type: 'text', text: 'Complete.' }))
    expect(JSON.stringify(transcript[1])).not.toContain('Unfinished text')
    expect(JSON.stringify(transcript[1])).not.toContain(interruptionPart)
    expect(JSON.stringify(transcript[1])).not.toContain('data-agent-turn-status')
    expect(transcript[1]?.parts.filter(({ type }) => type === 'data-script-task')).toEqual([
      expect.objectContaining({ id: taskId, data: expect.objectContaining({ status: 'completed' }) }),
    ])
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

test('observation sends one image to the model and a compact receipt to the tool', async () => {
  const data = Uint8Array.from(await createCanvas(1024, 1024).encode('png')).buffer
  const capture = vi.fn(async () => ({
    type: 'previewFrames' as const, sceneId: 'stage-1', cameraId: null, frames: [{ timeMs: 0, data }],
  }))
  const turn = createCameraPreviewTurn(capture, 'en')!
  const input = { sceneId: 'stage-1', observe: 'object model:Models / Desk' }
  await expect(turn.tool.execute!(input, { toolCallId: 'observe', messages: [], context: {} }))
    .resolves.toEqual({ sceneId: 'stage-1', cameraId: null, timesMs: [0] })
  expect(capture).toHaveBeenCalledTimes(1)
  expect(turn.modelMessage()?.content).toEqual([
    { type: 'text', text: expect.stringContaining(input.observe) },
    { type: 'file', mediaType: 'image/png', data: new Uint8Array(data) },
  ])
})

test.each(['image/jpeg', 'image/webp'])('high observation retains tile resolution in %s', async mediaType => {
  const data = Uint8Array.from(await createCanvas(2304, 2304).encode('png')).buffer
  const turn = createCameraPreviewTurn(async () => ({
    type: 'previewFrames', sceneId: 'stage-1', cameraId: null, frames: [{ timeMs: 0, data }],
  }), 'en', [mediaType])!
  await turn.tool.execute!(
    { sceneId: 'stage-1', observe: 'scene', quality: 'high' },
    { toolCallId: 'high', messages: [], context: {} },
  )
  const content = turn.modelMessage()?.content
  const image = Array.isArray(content) ? content.find(part => part.type === 'file') : undefined
  expect(image?.mediaType).toBe(mediaType)
  expect(imageSize(image!.data as Uint8Array)).toMatchObject({ width: 2304, height: 2304 })
})
