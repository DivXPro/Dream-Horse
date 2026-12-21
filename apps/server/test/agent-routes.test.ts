import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import type { AgentLlmProvider } from '@dreamloom/agent-runtime'
import { registerTestDramas } from './fixtures/register-dramas.js'
import type { PrincipalProvider } from '../src/identity.js'
import type { UIMessage } from 'ai'
import { dramaMembers } from '../src/db/schema.js'

const WS = 'dreamloom'
type V3StreamPart = Awaited<ReturnType<MockLanguageModelV3['doStream']>>['stream'] extends ReadableStream<infer Part> ? Part : never
let app: FastifyInstance
let tmp: string

function mockProvider(id = 'mock', models = ['mock-1']): AgentLlmProvider {
  return {
    id,
    capabilities: { models, toolCalling: true },
    model: (modelId = models[0]) =>
      new MockLanguageModelV3({
        doGenerate: async () => ({
          content: [{ type: 'text', text: '第二集自动分镜' }],
          finishReason: { unified: 'stop' as const, raw: 'stop' },
          usage: {
            inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
            outputTokens: { total: 6, text: undefined, reasoning: undefined },
          },
          warnings: [],
        }),
        doStream: async () => ({
          stream: simulateReadableStream({
            chunks: [
              { type: 'text-start', id: 't1' },
              { type: 'text-delta', id: 't1', delta: modelId === 'mock-1' ? '你好,我是梦马' : `${id}/${modelId}` },
              { type: 'text-end', id: 't1' },
              {
                type: 'finish',
                finishReason: { unified: 'stop' as const, raw: 'stop' },
                usage: {
                  inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                  outputTokens: { total: 3, text: undefined, reasoning: undefined },
                },
              },
            ],
          }),
        }),
      }),
  }
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'pi-agent-'))
  app = await buildServer({
    dbPath: join(tmp, 'app.db'),
    assetStorage: createLocalObjectStorage(join(tmp, 'assets')),
    agentLlm: {
      providers: new Map([
        ['mock', mockProvider()],
        ['alternate', mockProvider('alternate', ['first-model', 'second-model'])],
      ]),
      defaultProvider: 'mock',
    },
  })
  await registerTestDramas(app, [WS])
})
afterAll(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true })
})

const firstTodos = [
  { id: 'read', content: 'Read the source', status: 'completed' },
  { id: 'translate', content: 'Translate the next scenes', status: 'in_progress' },
  { id: 'verify', content: 'Review the translation', status: 'pending' },
]
const updatedTodos = [
  firstTodos[0]!,
  { ...firstTodos[1]!, status: 'completed' },
  { ...firstTodos[2]!, status: 'in_progress' },
]

async function openTwoStepChat(mode: 'plain' | 'script' | 'todo' = 'plain') {
  const usage = {
    inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 1, text: undefined, reasoning: undefined },
  }
  let step = 0
  let finishSecondStep: (reason?: 'stop' | 'error') => void = () => {}
  let secondStepSignal: AbortSignal | undefined
  const model = new MockLanguageModelV3({
    doStream: async ({ abortSignal }) => {
      const currentStep = step++
      if (currentStep === 0) {
        return { stream: simulateReadableStream({ chunks: [
          { type: 'text-start', id: 'first' },
          { type: 'text-delta', id: 'first', delta: 'first step' },
          { type: 'text-end', id: 'first' },
          mode === 'script'
            ? { type: 'tool-call', toolCallId: 'task-start', toolName: 'manage_script_task', input: '{"action":"start","kind":"reorganize"}' }
            : mode === 'todo'
              ? { type: 'tool-call', toolCallId: 'todo-create', toolName: 'write_todos', input: JSON.stringify({ todos: firstTodos }) }
              : { type: 'tool-call', toolCallId: 'characters', toolName: 'list_characters', input: '{}' },
          { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
        ] as V3StreamPart[] }) }
      }
      if (mode === 'todo' && currentStep > 1) {
        return { stream: simulateReadableStream<V3StreamPart>({ chunks: [
          { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
        ] }) }
      }
      secondStepSignal = abortSignal
      return { stream: new ReadableStream<V3StreamPart>({
        start(controller) {
          controller.enqueue({ type: 'text-start', id: 'second' })
          controller.enqueue({ type: 'text-delta', id: 'second', delta: 'second step' })
          if (mode === 'todo') {
            controller.enqueue({
              type: 'tool-call', toolCallId: 'todo-update', toolName: 'write_todos', input: JSON.stringify({ todos: updatedTodos }),
            })
          }
          const abort = () => controller.error(abortSignal?.reason)
          abortSignal?.addEventListener('abort', abort, { once: true })
          finishSecondStep = (reason = 'stop') => {
            abortSignal?.removeEventListener('abort', abort)
            if (abortSignal?.aborted) return
            controller.enqueue({ type: 'text-end', id: 'second' })
            const finishReason = mode === 'todo' && reason === 'stop' ? 'tool-calls' : reason
            controller.enqueue({ type: 'finish', finishReason: { unified: finishReason, raw: finishReason }, usage })
            controller.close()
          }
        },
      }) }
    },
  })
  const local = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(join(tmp, 'checkpoint-assets')),
    agentLlm: { defaultProvider: 'mock', providers: new Map([['mock', {
      id: 'mock', capabilities: { models: ['mock-1'], toolCalling: true }, model: () => model,
    }]]) },
  })
  await registerTestDramas(local, [WS])
  const base = `/api/dramas/${WS}/agent`
  const connectionClosed = new Promise<void>((resolve) => {
    local.addHook('onRequest', async (request, reply) => {
      if (request.url === `${base}/chat`) reply.raw.once('close', resolve)
    })
  })
  let acceptFollowUp: () => void = () => {}
  const followUpAccepted = new Promise<void>((resolve) => { acceptFollowUp = resolve })
  let acceptSteer: () => void = () => {}
  const steerAccepted = new Promise<void>((resolve) => { acceptSteer = resolve })
  local.addHook('preHandler', (request, _reply, done) => {
    if (request.url === `${base}/chat` && request.headers['x-test-queued-follow-up']) {
      setImmediate(acceptFollowUp)
    }
    if (request.url.endsWith('/steer')) setImmediate(acceptSteer)
    done()
  })
  const origin = mode === 'todo' ? undefined : await local.listen({ host: '127.0.0.1', port: 0 })
  const { session } = (await local.inject({ method: 'POST', url: `${base}/sessions`, payload: {} })).json()
  const payload = {
    sessionId: session.id,
    messages: [{ id: 'checkpoint-user', role: 'user', parts: [{ type: 'text', text: 'Run a multi-step task' }] }],
  }
  const connection = origin
    ? await (async () => {
        const transport = new AbortController()
        const response = await fetch(`${origin}${base}/chat`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal: transport.signal,
        })
        return {
          reader: response.body!.getReader(),
          turnId: response.headers.get('x-dreamloom-agent-turn'),
          disconnect: () => transport.abort(),
        }
      })()
    : await (async () => {
        const response = await local.inject({ method: 'POST', url: `${base}/chat`, payload, payloadAsStream: true })
        return {
          reader: (Readable.toWeb(response.stream()) as ReadableStream<Uint8Array>).getReader(),
          turnId: response.headers['x-dreamloom-agent-turn'],
          disconnect: () => response.raw.res.destroy(),
        }
      })()
  let events = ''
  return {
    sessionId: session.id as string,
    async readUntil(marker: string) {
      while (!events.includes(marker)) {
        const { done, value } = await connection.reader.read()
        if (done) break
        events += Buffer.from(value).toString()
      }
      expect(events).toContain(marker)
    },
    async snapshot(afterVersion?: number): Promise<{ messages: UIMessage[]; running: boolean; version: number; activeTurnId?: string }> {
      const query = afterVersion === undefined ? '' : `?afterVersion=${afterVersion}`
      return (await local.inject({ url: `${base}/sessions/${session.id}/messages${query}` })).json()
    },
    async messages(): Promise<UIMessage[]> {
      return (await this.snapshot()).messages
    },
    async stop(turnId = connection.turnId) {
      expect(turnId).toBeTruthy()
      return local.inject({ method: 'DELETE', url: `${base}/sessions/${session.id}/turns/${turnId}` })
    },
    async stopSession() {
      return local.inject({ method: 'DELETE', url: `${base}/sessions/${session.id}/turns` })
    },
    async sessions() {
      return (await local.inject({ url: `${base}/sessions` })).json()
    },
    async runningSessionId() {
      return (await this.sessions()).runningSessionId
    },
    queueFollowUp() {
      if (!origin) throw new Error('Expected an HTTP listener for the queued follow-up')
      const transport = new AbortController()
      const response = fetch(`${origin}${base}/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-queued-follow-up': '1' },
        body: JSON.stringify({
          ...payload,
          messages: [{ id: 'queued-user', role: 'user', parts: [{ type: 'text', text: 'Queued follow-up' }] }],
        }),
        signal: transport.signal,
      }).catch((error: unknown) => {
        if (!transport.signal.aborted) throw error
        return undefined
      })
      return { response, accepted: followUpAccepted, disconnect: () => transport.abort() }
    },
    steer(turnId = connection.turnId) {
      const response = Promise.resolve(local.inject({
        method: 'POST',
        url: `${base}/sessions/${session.id}/turns/${turnId}/steer`,
        payload: { message: { id: 'steered-user', role: 'user', parts: [{ type: 'text', text: 'Change direction' }] } },
      }))
      return { response, accepted: steerAccepted }
    },
    modelSteps: () => step,
    async disconnect() {
      connection.disconnect()
      await connectionClosed
    },
    secondStepAborted: () => secondStepSignal?.aborted === true,
    finish: (reason?: 'stop' | 'error') => finishSecondStep(reason),
    shutdown: () => local.close(),
    async close() {
      connection.disconnect()
      finishSecondStep()
      await local.close()
    },
  }
}

describe('agent routes', () => {
  test('accepts an instruction into the active turn and persists it after the current step', async () => {
    const chat = await openTwoStepChat()
    try {
      await chat.readUntil('second step')
      const steer = chat.steer()
      await steer.accepted
      chat.finish()
      expect((await steer.response).statusCode).toBe(204)
      await expect.poll(chat.modelSteps).toBe(3)
      chat.finish()
      await chat.readUntil('"type":"finish"')
      const messages = await chat.messages()
      expect(messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'user', 'assistant'])
      expect(messages[2]?.id).toBe('steered-user')
    } finally {
      await chat.close()
    }
  })

  test('keeps running after the HTTP client disconnects and persists both completed steps in one reply', async () => {
    const chat = await openTwoStepChat()
    try {
      await chat.readUntil('second step')
      const completed = await chat.messages()
      expect(completed.map(({ role }) => role)).toEqual(['user', 'assistant'])
      expect(completed[1]?.parts).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'text', text: 'first step' }),
        expect.objectContaining({ type: 'tool-list_characters', toolCallId: 'characters', state: 'output-available' }),
      ]))
      expect(JSON.stringify(completed)).not.toContain('second step')

      await chat.disconnect()
      chat.finish()

      await expect.poll(async () => {
        const messages = await chat.messages()
        expect(messages.map(({ id }) => id)).toEqual(completed.map(({ id }) => id))
        return messages[1]?.parts
      }).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'text', text: 'second step' })]))
    } finally {
      await chat.close()
    }
  })

  test('explicit stop cancels the in-flight step and preserves the completed checkpoint', async () => {
    const chat = await openTwoStepChat('script')
    try {
      await chat.readUntil('second step')
      const checkpoint = await chat.messages()
      expect(checkpoint[1]?.parts).toContainEqual(expect.objectContaining({
        type: 'data-script-task', data: expect.objectContaining({ status: 'running' }),
      }))
      expect((await chat.stop('outdated-turn')).statusCode).toBe(204)
      expect(chat.secondStepAborted()).toBe(false)
      expect((await chat.stop()).statusCode).toBe(204)
      expect(chat.secondStepAborted()).toBe(true)
      await chat.readUntil('"type":"abort"')
      const messages = await chat.messages()
      expect(messages.map(({ role }) => role)).toEqual(['user', 'assistant'])
      expect(JSON.stringify(messages)).toContain('first step')
      expect(messages[1]?.parts).toContainEqual(expect.objectContaining({
        type: 'data-script-task', data: expect.objectContaining({ status: 'incomplete', activeCount: 0 }),
      }))
      expect(messages[1]?.parts).toContainEqual({ type: 'data-agent-turn-status', data: 'stopped' })
      expect(JSON.stringify(messages)).not.toContain('second step')
    } finally {
      await chat.close()
    }
  })

  test('stops a disconnected turn and its queued follow-up before the follow-up returns headers', async () => {
    const chat = await openTwoStepChat()
    try {
      await chat.readUntil('second step')
      const checkpoint = await chat.messages()
      await chat.disconnect()
      const followUp = chat.queueFollowUp()
      try {
        await followUp.accepted
        expect((await chat.snapshot()).running).toBe(true)

        const stopped = await chat.stopSession()
        expect(stopped.statusCode).toBe(200)
        expect(stopped.json()).toEqual({ stopped: true })
        expect(chat.secondStepAborted()).toBe(true)
        expect((await followUp.response)?.status).toBe(204)
        expect(chat.modelSteps()).toBe(2)
        expect(await chat.snapshot()).toMatchObject({
          running: false,
          messages: [checkpoint[0], {
            ...checkpoint[1], parts: [
              ...checkpoint[1]!.parts.filter(({ type }) => type !== 'data-agent-turn-status'),
              { type: 'data-agent-turn-status', data: 'stopped' },
            ],
          }],
        })
      } finally {
        followUp.disconnect()
      }
    } finally {
      await chat.close()
    }
  })

  test('reports the running turn and its committed Todo List checkpoints after disconnect', async () => {
    const chat = await openTwoStepChat('todo')
    try {
      await chat.readUntil('second step')
      await chat.disconnect()
      const { messages: checkpoint, running, version } = await chat.snapshot()
      expect(running).toBe(true)
      expect(await chat.runningSessionId()).toBe(chat.sessionId)
      expect((await chat.sessions()).sessions).toContainEqual(
        expect.objectContaining({ id: chat.sessionId, running: true }),
      )
      const snapshot = await chat.snapshot(version)
      expect(snapshot).toEqual({ running: true, version, activeTurnId: expect.any(String) })
      expect(checkpoint[1]?.parts).toContainEqual(expect.objectContaining({
        type: 'tool-write_todos', toolCallId: 'todo-create', state: 'output-available', output: { todos: firstTodos },
      }))
      expect(checkpoint[1]?.parts).not.toContainEqual(expect.objectContaining({ toolCallId: 'todo-update' }))

      expect(chat.secondStepAborted()).toBe(false)
      const steer = chat.steer(snapshot.activeTurnId)
      await steer.accepted
      chat.finish()
      expect((await steer.response).statusCode).toBe(204)

      await expect.poll(() => chat.snapshot(version)).toMatchObject({
        running: false,
        messages: expect.arrayContaining([
          expect.objectContaining({ id: checkpoint[0]!.id }),
          expect.objectContaining({
            id: checkpoint[1]!.id,
            parts: expect.arrayContaining([expect.objectContaining({
              type: 'tool-write_todos', toolCallId: 'todo-update', state: 'output-available', output: { todos: updatedTodos },
            })]),
          }),
          expect.objectContaining({ id: 'steered-user' }),
        ]),
      })
      expect(await chat.runningSessionId()).toBeNull()
      expect((await chat.sessions()).sessions).toContainEqual(
        expect.objectContaining({ id: chat.sessionId, running: false }),
      )
    } finally {
      await chat.close()
    }
  })

  test('stopping an unfinished Todo List update retains the last committed statuses', async () => {
    const chat = await openTwoStepChat('todo')
    try {
      await chat.readUntil('second step')
      expect((await chat.stop()).statusCode).toBe(204)
      expect(chat.secondStepAborted()).toBe(true)
      const messages = await chat.messages()
      const todoParts = messages[1]?.parts.filter(({ type }) => type === 'tool-write_todos')
      expect(todoParts).toEqual([expect.objectContaining({
        toolCallId: 'todo-create', state: 'output-available', output: { todos: firstTodos },
      })])
    } finally {
      await chat.close()
    }
  })

  test('server shutdown cancels an embedded turn after its HTTP client has left', async () => {
    const chat = await openTwoStepChat()
    try {
      await chat.readUntil('second step')
      await chat.disconnect()
      await chat.shutdown()
      expect(chat.secondStepAborted()).toBe(true)
    } finally {
      await chat.close()
    }
  })

  test('a provider step that finishes with an error leaves the previous checkpoint intact', async () => {
    const chat = await openTwoStepChat()
    try {
      await chat.readUntil('second step')
      const checkpoint = await chat.messages()
      chat.finish('error')
      await chat.readUntil('"type":"error"')
      expect(await chat.messages()).toEqual([checkpoint[0], {
        ...checkpoint[1], parts: [
          ...checkpoint[1]!.parts.filter(({ type }) => type !== 'data-agent-turn-status'),
          { type: 'data-agent-turn-status', data: 'error' },
        ],
      }])
    } finally {
      await chat.close()
    }
  })

  test('providers advertises the configured registry', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/dramas/${WS}/agent/providers` })
    expect(res.statusCode).toBe(200)
    expect(res.json().defaultProvider).toBe('mock')
    expect(res.json().providers[0].capabilities.toolCalling).toBe(true)
  })

  test('uses a session model selection and returns to the default when cleared', async () => {
    const agentUrl = `/api/dramas/${WS}/agent`
    const created = await app.inject({ method: 'POST', url: `${agentUrl}/sessions` })
    const { session } = created.json()
    const sessionUrl = `${agentUrl}/sessions/${session.id}`
    const selectModel = (modelSelection: { provider: string; model: string } | null) =>
      app.inject({ method: 'PATCH', url: sessionUrl, payload: { modelSelection } })
    const chat = (id: string) => app.inject({
      method: 'POST', url: `${agentUrl}/chat`,
      payload: { sessionId: session.id, messages: [{ id, role: 'user', parts: [{ type: 'text', text: '你好' }] }] },
    })

    const selection = { provider: 'alternate', model: 'second-model' }
    const updated = await selectModel(selection)
    expect(updated.statusCode).toBe(200)
    expect(updated.json().session).toMatchObject({ ...selection, modelSelection: selection })
    const invalid = await selectModel({ provider: 'mock', model: 'second-model' })
    expect(invalid.statusCode).toBe(400)
    expect(invalid.json().error.code).toBe('AGENT_MODEL_UNAVAILABLE')
    const turn = await chat('chosen-model')
    expect(turn.statusCode).toBe(200)
    expect(turn.body).toContain('alternate/second-model')

    const reset = await selectModel(null)
    expect(reset.json().session.modelSelection).toBeNull()
    expect((await chat('default-model')).body).toContain('你好,我是梦马')
  })

  test('session lifecycle: create → put/get messages → rename/pin/archive', async () => {
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    expect(created.statusCode).toBe(200)
    const { session } = created.json()
    const messages = [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: '你好' }] }]
    const put = await app.inject({
      method: 'PUT',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}/messages`,
      payload: { messages },
    })
    expect(put.statusCode).toBe(204)
    const got = await app.inject({ method: 'GET', url: `/api/dramas/${WS}/agent/sessions/${session.id}/messages` })
    expect(got.json().messages).toHaveLength(1)
    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}`,
      payload: { title: '  重命名后的会话  ', pinned: true },
    })
    expect(renamed.statusCode).toBe(200)
    expect(renamed.json().session).toMatchObject({
      title: '重命名后的会话',
      pinnedAt: expect.any(Number),
      archivedAt: null,
    })
    const archived = await app.inject({
      method: 'PATCH',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}`,
      payload: { archived: true },
    })
    expect(archived.json().session.archivedAt).toEqual(expect.any(Number))
    const unarchived = await app.inject({
      method: 'PATCH',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}`,
      payload: { archived: false },
    })
    expect(unarchived.json().session.archivedAt).toBeNull()
    const rejected = await app.inject({
      method: 'PATCH',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}`,
      payload: { title: '   ' },
    })
    expect(rejected.statusCode).toBe(400)
  })

  test('put messages accepts a body over the 1 MiB Fastify default', async () => {
    // Long sessions re-send the whole transcript: >1 MiB must not 413.
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const longText = '长文本'.repeat(600 * 1024) // ~1.8 MiB, well under the 100 MiB cap
    const put = await app.inject({
      method: 'PUT',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}/messages`,
      payload: { messages: [{ id: 'long-1', role: 'user', parts: [{ type: 'text', text: longText }] }] },
    })
    expect(put.statusCode).toBe(204)
    const got = await app.inject({ method: 'GET', url: `/api/dramas/${WS}/agent/sessions/${session.id}/messages` })
    expect(got.json().messages[0].parts[0].text).toBe(longText)
  })

  test('session title endpoint summarizes the conversation with the provider', async () => {
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    await app.inject({
      method: 'PUT',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}/messages`,
      payload: {
        messages: [
          { id: 'title-m1', role: 'user', parts: [{ type: 'text', text: '帮我把第二集自动分镜' }] },
          { id: 'title-m2', role: 'assistant', parts: [{ type: 'text', text: '好的,我先读一下剧本。' }] },
        ],
      },
    })
    const titled = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}/title`,
    })
    expect(titled.statusCode).toBe(200)
    expect(titled.json().session.title).toBe('第二集自动分镜')
    const listed = await app.inject({ method: 'GET', url: `/api/dramas/${WS}/agent/sessions` })
    expect(listed.json().sessions.find((item: { id: string }) => item.id === session.id).title).toBe(
      '第二集自动分镜',
    )
  })

  test('chat streams a UI message stream over SSE', async () => {
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
      payload: { sessionId: session.id, messages: [{ id: 'stream-user', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] },
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/event-stream')
    expect(res.body).toContain('data:')
    expect(res.body).toContain('你好,我是梦马')
    const saved = await app.inject({ url: `/api/dramas/${WS}/agent/sessions/${session.id}/messages` })
    const assistantId = /"type":"start","messageId":"([^"]+)"/.exec(res.body)?.[1]
    expect(assistantId).toBeTruthy()
    expect(saved.json().messages).toEqual([
      { id: 'stream-user', role: 'user', parts: [{ type: 'text', text: 'hi' }] },
      expect.objectContaining({
        id: assistantId,
        role: 'assistant',
        parts: expect.arrayContaining([expect.objectContaining({ type: 'text', text: '你好,我是梦马' })]),
      }),
    ])
    const sessions = (await app.inject({ url: `/api/dramas/${WS}/agent/sessions` })).json().sessions
    expect(sessions.find((item: { id: string }) => item.id === session.id)).toMatchObject({ title: 'hi' })
  })

  test('a failed transcript commit reports a stream error and preserves the previous messages', async () => {
    const base = `/api/dramas/${WS}/agent`
    const create = async () => (await app.inject({ method: 'POST', url: `${base}/sessions`, payload: {} })).json().session
    const session = await create()
    const other = await create()
    const send = (sessionId: string, id: string) => app.inject({
      method: 'POST',
      url: `${base}/chat`,
      payload: { sessionId, messages: [{ id, role: 'user', parts: [{ type: 'text', text: id }] }] },
    })
    const read = async () => (await app.inject({ url: `${base}/sessions/${session.id}/messages` })).json().messages
    expect((await send(session.id, 'commit-original')).body).toContain('"type":"finish"')
    const stored = await read()
    expect((await send(other.id, 'commit-collision')).body).toContain('"type":"finish"')
    const failed = await send(session.id, 'commit-collision')
    expect(failed.body).toContain('"type":"error"')
    expect(failed.body).not.toContain('"type":"finish"')
    expect(await read()).toEqual(stored)
  })

  test('editing a prior user message replaces only that branch in the stored transcript', async () => {
    const base = `/api/dramas/${WS}/agent`
    const { session } = (await app.inject({ method: 'POST', url: `${base}/sessions`, payload: {} })).json()
    const send = (id: string, text: string, trigger = 'submit-message') => app.inject({
      method: 'POST',
      url: `${base}/chat`,
      payload: { sessionId: session.id, trigger, messages: [{ id, role: 'user', parts: [{ type: 'text', text }] }] },
    })
    for (const id of ['branch-first', 'branch-edit', 'branch-tail']) {
      expect((await send(id, id)).statusCode).toBe(200)
    }
    const read = async (): Promise<UIMessage[]> =>
      (await app.inject({ url: `${base}/sessions/${session.id}/messages` })).json().messages
    const original = await read()
    expect(original).toHaveLength(6)
    expect((await send('branch-edit', '改写后的指令', 'regenerate-message')).statusCode).toBe(200)
    const revised = await read()
    expect(revised).toEqual([
      ...original.slice(0, 2),
      { id: 'branch-edit', role: 'user', parts: [{ type: 'text', text: '改写后的指令' }] },
      expect.objectContaining({ role: 'assistant' }),
    ])
    expect(revised[3]?.id).not.toBe(original[3]?.id)
  })

  test('concurrent requests append both turns to the same session', async () => {
    const base = `/api/dramas/${WS}/agent`
    const { session } = (await app.inject({ method: 'POST', url: `${base}/sessions`, payload: {} })).json()
    const turns = await Promise.all(['parallel-one', 'parallel-two'].map((id) => app.inject({
      method: 'POST',
      url: `${base}/chat`,
      payload: {
        sessionId: session.id,
        messages: [{ id, role: 'user', parts: [{ type: 'text', text: id }] }],
      },
    })))
    for (const turn of turns) expect(turn.body).toContain('"type":"finish"')
    const { messages } = (await app.inject({ url: `${base}/sessions/${session.id}/messages` })).json() as { messages: UIMessage[] }
    expect(messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(messages.filter(({ role }) => role === 'user').map(({ id }) => id).sort()).toEqual(['parallel-one', 'parallel-two'])
  })

  test('chat builds the system prompt from the current profile and client context', async () => {
    let capturedSystem = ''
    const capturing: AgentLlmProvider = {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () =>
        new MockLanguageModelV3({
          doStream: async (options) => {
            const content: unknown = options.prompt.find((m) => m.role === 'system')?.content
            capturedSystem =
              typeof content === 'string'
                ? content
                : Array.isArray(content)
                  ? content.map((p) => (p as { text?: string }).text ?? '').join('')
                  : ''
            return {
              stream: simulateReadableStream({
                chunks: [
                  { type: 'text-start', id: 't1' },
                  { type: 'text-delta', id: 't1', delta: 'ok' },
                  { type: 'text-end', id: 't1' },
                  {
                    type: 'finish',
                    finishReason: { unified: 'stop' as const, raw: 'stop' },
                    usage: {
                      inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                      outputTokens: { total: 3, text: undefined, reasoning: undefined },
                    },
                  },
                ],
              }),
            }
          },
        }),
    }
    const local = await buildServer({
      dbPath: join(tmp, 'ctx.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets-ctx')),
      agentLlm: { providers: new Map([['mock', capturing]]), defaultProvider: 'mock' },
    })
    await registerTestDramas(local, [WS])
    try {
      const created = await local.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
      const { session } = created.json()
      const messages = [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }]

      const withCtx = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: {
          sessionId: session.id,
          messages,
          context: '用户正在「写作」视图,编辑剧本《暗河》',
          contentLanguage: 'en',
        },
      })
      expect(withCtx.statusCode).toBe(200)
      expect(capturedSystem).toContain('用户当前状态')
      expect(capturedSystem).toContain('《暗河》')
      expect(capturedSystem).toContain('系统操作指南') // 技能文档仍在
      expect(capturedSystem).toContain('创作内容语言')
      expect(capturedSystem).toContain('英文（English）')

      const withoutCtx = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: { sessionId: session.id, messages },
      })
      expect(withoutCtx.statusCode).toBe(200)
      expect(capturedSystem).not.toContain('用户当前状态')
      expect(capturedSystem).not.toContain('创作内容语言')

      const badCtx = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: { sessionId: session.id, messages, context: 123 },
      })
      expect(badCtx.statusCode).toBe(400)

      const badLanguage = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: { sessionId: session.id, messages, contentLanguage: 'de' },
      })
      expect(badLanguage.statusCode).toBe(400)

      for (const name of ['小织', '小镜']) {
        const saved = await local.inject({
          method: 'PUT',
          url: `/api/dramas/${WS}/preferences/agent%3Aprofile`,
          payload: { value: { name, avatarId: 'agent-13' } },
        })
        expect(saved.statusCode).toBe(204)
        const answer = await local.inject({
          method: 'POST',
          url: `/api/dramas/${WS}/agent/chat`,
          payload: {
            sessionId: session.id,
            messages: [{ id: `identity-${name}`, role: 'user', parts: [{ type: 'text', text: '你是谁？' }] }],
          },
        })
        expect(answer.statusCode).toBe(200)
        expect(answer.body).toContain('"type":"finish"')
        expect(capturedSystem).toContain(`你是 "${name}"`)
        expect(capturedSystem).toContain('用当前名称自我介绍')
        expect(capturedSystem).not.toContain('你是梦马')
        if (name === '小镜') expect(capturedSystem).not.toContain('小织')
      }
    } finally {
      await local.close()
    }
  })

  test('chat uses the interface language for replies and the latest saved drama language for writing', async () => {
    let capturedSystem = ''
    const capturing: AgentLlmProvider = {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () =>
        new MockLanguageModelV3({
          doStream: async (options) => {
            const content: unknown = options.prompt.find((m) => m.role === 'system')?.content
            capturedSystem =
              typeof content === 'string'
                ? content
                : Array.isArray(content)
                  ? content.map((p) => (p as { text?: string }).text ?? '').join('')
                  : ''
            return {
              stream: simulateReadableStream({
                chunks: [
                  { type: 'text-start', id: 't1' },
                  { type: 'text-delta', id: 't1', delta: 'ok' },
                  { type: 'text-end', id: 't1' },
                  {
                    type: 'finish',
                    finishReason: { unified: 'stop' as const, raw: 'stop' },
                    usage: {
                      inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                      outputTokens: { total: 3, text: undefined, reasoning: undefined },
                    },
                  },
                ],
              }),
            }
          },
        }),
    }
    const local = await buildServer({
      dbPath: join(tmp, 'locale.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets-locale')),
      agentLlm: { providers: new Map([['mock', capturing]]), defaultProvider: 'mock' },
    })
    try {
      const drama = await local.inject({
        method: 'POST',
        url: '/api/dramas',
        payload: { name: 'Le train de nuit', primaryLanguage: 'fr' },
      })
      expect(drama.statusCode).toBe(201)
      const dramaUrl = `/api/dramas/${drama.json().id}`
      const agentUrl = `${dramaUrl}/agent`
      const created = await local.inject({ method: 'POST', url: `${agentUrl}/sessions`, payload: {} })
      const { session } = created.json()
      const messages = [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }]

      const en = await local.inject({
        method: 'POST',
        url: `${agentUrl}/chat`,
        headers: { 'accept-language': 'en-US' },
        payload: { sessionId: session.id, messages, context: 'User is editing the screenplay', contentLanguage: 'ja' },
      })
      expect(en.statusCode).toBe(200)
      expect(capturedSystem).toContain('Current user state')
      expect(capturedSystem).not.toContain('用户当前状态')
      expect(capturedSystem).toContain('screenplay is written primarily in French')

      const updated = await local.inject({
        method: 'PATCH', url: dramaUrl, payload: { primaryLanguage: 'ja' },
      })
      expect(updated.statusCode).toBe(200)

      const zh = await local.inject({
        method: 'POST',
        url: `${agentUrl}/chat`,
        payload: { sessionId: session.id, messages, context: '用户正在「写作」视图', contentLanguage: 'fr' },
      })
      expect(zh.statusCode).toBe(200)
      expect(capturedSystem).toContain('用户当前状态')
      expect(capturedSystem).not.toContain('Current user state')
      expect(capturedSystem).toContain('主要语言是日文')
    } finally {
      await local.close()
    }
  })

  test('chat restores references from earlier message metadata for follow-up prompts', async () => {
    let capturedPrompt: unknown[] = []
    const capturing: AgentLlmProvider = {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () =>
        new MockLanguageModelV3({
          doStream: async (options) => {
            capturedPrompt = options.prompt
            return {
              stream: simulateReadableStream({
                chunks: [
                  { type: 'text-start', id: 't1' },
                  { type: 'text-delta', id: 't1', delta: 'ok' },
                  { type: 'text-end', id: 't1' },
                  {
                    type: 'finish',
                    finishReason: { unified: 'stop' as const, raw: 'stop' },
                    usage: {
                      inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                      outputTokens: { total: 3, text: undefined, reasoning: undefined },
                    },
                  },
                ],
              }),
            }
          },
        }),
    }
    const local = await buildServer({
      dbPath: join(tmp, 'references.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets-references')),
      agentLlm: { providers: new Map([['mock', capturing]]), defaultProvider: 'mock' },
    })
    await registerTestDramas(local, [WS])
    try {
      const created = await local.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
      const { session } = created.json()
      const existingMessages = [
        {
          id: 'm1',
          role: 'user',
          parts: [{ type: 'text', text: '调整氛围' }],
          metadata: {
            references: [{
              type: 'production-node',
              nodeType: 'set',
              label: '旧货码头',
              entityId: 'set_001',
              episodeId: 'episode_001',
              sceneId: 'scene_001',
              rollId: 'roll_001',
            }],
          },
        },
        { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: '已调整' }] },
      ]
      const messagesUrl = `/api/dramas/${WS}/agent/sessions/${session.id}/messages`
      expect((await local.inject({
        method: 'PUT',
        url: messagesUrl,
        payload: { messages: existingMessages },
      })).statusCode).toBe(204)
      const current = {
        id: 'm2',
        role: 'user',
        parts: [
          { type: 'text', text: '再暗一点' },
          { type: 'data-context', data: { label: '灯光' } },
        ],
        metadata: { edited: false },
      }
      const res = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: {
          sessionId: session.id,
          messages: [{ id: 'a1', role: 'assistant', parts: [{ type: 'text', text: '客户端改写的旧消息' }] }, current],
        },
      })
      expect(res.statusCode).toBe(200)
      const serialized = JSON.stringify(capturedPrompt)
      expect(serialized).toContain('旧货码头')
      expect(serialized).toContain('set_001')
      expect(serialized).toContain('roll_001')
      expect(serialized).toContain('已调整')
      expect(serialized).not.toContain('客户端改写的旧消息')
      const users = capturedPrompt.filter((message) => (message as { role?: string }).role === 'user')
      expect(JSON.stringify(users.at(-1))).toContain('再暗一点')
      expect(JSON.stringify(users.at(-1))).not.toContain('set_001')
      expect((await local.inject({ url: messagesUrl })).json().messages.slice(0, 3)).toEqual([
        ...existingMessages,
        current,
      ])
    } finally {
      await local.close()
    }
  })

  test('chat hands selection anchors to the model as text', async () => {
    let capturedPrompt = ''
    const capturing: AgentLlmProvider = {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () =>
        new MockLanguageModelV3({
          doStream: async (options) => {
            capturedPrompt = JSON.stringify(options.prompt)
            return {
              stream: simulateReadableStream({
                chunks: [
                  { type: 'text-start', id: 't1' },
                  { type: 'text-delta', id: 't1', delta: 'ok' },
                  { type: 'text-end', id: 't1' },
                  {
                    type: 'finish',
                    finishReason: { unified: 'stop' as const, raw: 'stop' },
                    usage: {
                      inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                      outputTokens: { total: 3, text: undefined, reasoning: undefined },
                    },
                  },
                ],
              }),
            }
          },
        }),
    }
    const local = await buildServer({
      dbPath: join(tmp, 'selection.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets-selection')),
      agentLlm: { providers: new Map([['mock', capturing]]), defaultProvider: 'mock' },
    })
    await registerTestDramas(local, [WS])
    try {
      const created = await local.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
      const { session } = created.json()
      const res = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: {
          sessionId: session.id,
          messages: [
            {
              id: 'm1',
              role: 'user',
              parts: [
                { type: 'text', text: '让这句话更克制\n\n选中内容:\n「雨水」' },
                {
                  type: 'data-selection',
                  data: {
                    episodeId: 'episode_001',
                    anchors: [{ blockId: 'block_002', from: 0, to: 2 }],
                    preview: '雨水',
                  },
                },
              ],
            },
          ],
        },
      })
      expect(res.statusCode).toBe(200)
      // The data part itself never reaches the model; the anchors ride in a text
      // part instead, so the quote-only fallback is no longer all it sees.
      expect(capturedPrompt).toContain('选区引用: episodeId=episode_001, blockId=block_002, chars 0-2, 原文「雨水」')
    } finally {
      await local.close()
    }
  })

  test('chat without any provider configured replies PROVIDER_NOT_CONFIGURED', async () => {
    const bare = await buildServer({
      dbPath: join(tmp, 'bare.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets2')),
    })
    await registerTestDramas(bare, [WS])
    const created = await bare.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await bare.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
      payload: { sessionId: session.id, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('PROVIDER_NOT_CONFIGURED')
    await bare.close()
  })

  test('read_script streams an empty document for a drama with no snapshot', async () => {
    const scriptToolProvider = (): AgentLlmProvider => ({
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () =>
        new MockLanguageModelV3({
          doStream: async ({ prompt }) => ({
            stream: simulateReadableStream({
              chunks: [
                ...(prompt.some(({ role }) => role === 'tool') ? [] : [{
                  type: 'tool-call',
                  toolCallId: 'tc-read-1',
                  toolName: 'read_script',
                  input: '{"episodeId":"episode_001"}',
                } as const]),
                {
                  type: 'finish',
                  finishReason: { unified: 'stop' as const, raw: 'stop' },
                  usage: {
                    inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                    outputTokens: { total: 3, text: undefined, reasoning: undefined },
                  },
                },
              ],
            }),
          }),
        }),
    })
    const app2 = await buildServer({
      dbPath: join(tmp, 'script-tool.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets3')),
      agentLlm: { providers: new Map([['mock', scriptToolProvider()]]), defaultProvider: 'mock' },
    })
    await registerTestDramas(app2, [WS])
    const created = await app2.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await app2.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
      payload: { sessionId: session.id, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: '读一下剧本' }] }] },
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/event-stream')
    expect(res.body).toContain('tool-input-available')
    expect(res.body).toContain('read_script')
    expect(res.body).toContain('"type":"tool-output-available","toolCallId":"tc-read-1","output":{"episodes":[]}')
    await app2.close()
  })

  test('chat rejects an invisible session before streaming, even text-only', async () => {
    // Session ownership is enforced before tools run and before the SSE
    // hijack — a bogus sessionId must not reach the model or the stream.
    const res = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
      payload: { sessionId: 'pisession_missing', messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] },
    })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('SESSION_NOT_FOUND')
    expect(res.headers['content-type']).not.toContain('text/event-stream')
  })

  test('chat resolves session attachments into the model prompt', async () => {
    let capturedPrompt = ''
    const capturing: AgentLlmProvider = {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () =>
        new MockLanguageModelV3({
          doStream: async (options) => {
            capturedPrompt = JSON.stringify(options.prompt)
            return {
              stream: simulateReadableStream({
                chunks: [
                  { type: 'text-start', id: 't1' },
                  { type: 'text-delta', id: 't1', delta: 'ok' },
                  { type: 'text-end', id: 't1' },
                  {
                    type: 'finish',
                    finishReason: { unified: 'stop' as const, raw: 'stop' },
                    usage: {
                      inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                      outputTokens: { total: 3, text: undefined, reasoning: undefined },
                    },
                  },
                ],
              }),
            }
          },
        }),
    }
    const local = await buildServer({
      dbPath: join(tmp, 'attachments.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets-attachments')),
      agentLlm: { providers: new Map([['mock', capturing]]), defaultProvider: 'mock' },
    })
    await registerTestDramas(local, [WS])
    try {
      const created = await local.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
      const { session } = created.json()
      const boundary = '----dreamloom-attachment-boundary'
      const bytes = Buffer.from('你好,世界')
      const multipart = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\n` +
            `Content-Disposition: form-data; name="file"; filename="note.txt"\r\n` +
            `Content-Type: text/plain\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ])
      const uploaded = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/sessions/${session.id}/attachments`,
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload: multipart,
      })
      expect(uploaded.statusCode).toBe(201)
      const { attachment } = uploaded.json()

      const res = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: {
          sessionId: session.id,
          messages: [{ id: 'm1', role: 'user', parts: [{ type: 'file', url: attachment.downloadUrl, mediaType: 'text/plain', filename: 'note.txt' }] }],
        },
      })
      expect(res.statusCode).toBe(200)
      expect(res.headers['content-type']).toContain('text/event-stream')
      // The reference is resolved server-side: the model sees the inlined
      // text, never the app URL (which would 404/401 at the provider).
      expect(capturedPrompt).toContain('你好,世界')
      expect(capturedPrompt).not.toContain(attachment.downloadUrl)
    } finally {
      await local.close()
    }
  })

  test('chat maps attachment resolution errors before the SSE hijack', async () => {
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
      payload: {
        sessionId: session.id,
        messages: [{ id: 'm1', role: 'user', parts: [{ type: 'file', url: 'https://example.com/a.png', mediaType: 'image/png' }] }],
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_ATTACHMENT_URL')
    expect(res.headers['content-type']).not.toContain('text/event-stream')
  })

  test('工具调用继承当前 principal，不回退为固定本地用户', async () => {
    let caller = 'alice'
    let sourceUserId = ''
    let toolCalls = 0
    let identityResolutions = 0
    const resolvedRequests: string[] = []
    const principalProvider: PrincipalProvider = {
      resolve: async (request) => {
        identityResolutions++
        resolvedRequests.push(request.url)
        return { userId: caller, actorType: 'user', scopes: ['drama:read', 'drama:write'] }
      },
    }
    const provider: AgentLlmProvider = {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () => new MockLanguageModelV3({
        doStream: async () => ({
          stream: simulateReadableStream({
            chunks: (toolCalls++ === 0 ? [
              { type: 'tool-call', toolCallId: 'tc-upsert', toolName: 'upsert_character', input: '{"name":"身份角色"}' },
              { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool-calls' }, usage: { inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: undefined, reasoning: undefined } } },
            ] : [
              { type: 'text-start', id: 'done' },
              { type: 'text-delta', id: 'done', delta: '已创建' },
              { type: 'text-end', id: 'done' },
              { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: { inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: undefined, reasoning: undefined } } },
            ]) as V3StreamPart[],
          }),
        }),
      }),
    }
    const local = await buildServer({
      dbPath: join(tmp, 'principal.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets-principal')),
      agentLlm: { providers: new Map([['mock', provider]]), defaultProvider: 'mock' },
      principalProvider,
    })
    try {
      const created = await local.inject({ method: 'POST', url: '/api/dramas', payload: { name: '身份剧目' } })
      expect(created.statusCode).toBe(201)
      const dramaId = created.json().id
      const session = await local.inject({ method: 'POST', url: `/api/dramas/${dramaId}/agent/sessions`, payload: {} })
      expect(session.statusCode).toBe(200)
      local.events.subscribe(dramaId, (event) => { sourceUserId = event.sourceUserId })
      expect(identityResolutions).toBe(2)
      const res = await local.inject({
        method: 'POST', url: `/api/dramas/${dramaId}/agent/chat`,
        payload: { sessionId: session.json().session.id, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: '创建角色' }] }] },
      })
      expect(res.statusCode).toBe(200)
      expect(sourceUserId).toBe('alice')
      expect({ identityResolutions, resolvedRequests }).toEqual({
        identityResolutions: 3,
        resolvedRequests: [
          '/api/dramas',
          `/api/dramas/${dramaId}/agent/sessions`,
          `/api/dramas/${dramaId}/agent/chat`,
        ],
      })
      expect((await local.inject({ method: 'GET', url: `/api/dramas/${dramaId}/characters` })).json().characters[0].name).toBe('身份角色')
      const sessionId = session.json().session.id
      const messagesUrl = `/api/dramas/${dramaId}/agent/sessions/${sessionId}/messages`
      const transcript = (await local.inject({ url: messagesUrl })).json().messages
      expect(transcript).toHaveLength(2)
      await local.db.insert(dramaMembers).values({ dramaId, userId: 'bob', role: 'editor', createdAt: Date.now() })
      caller = 'bob'
      expect((await local.inject({ url: messagesUrl })).statusCode).toBe(404)
      expect((await local.inject({
        method: 'POST',
        url: `/api/dramas/${dramaId}/agent/chat`,
        payload: { sessionId, messages: [{ id: 'bob-1', role: 'user', parts: [{ type: 'text', text: '继续' }] }] },
      })).statusCode).toBe(404)
      caller = 'alice'
      expect((await local.inject({ url: messagesUrl })).json().messages).toEqual(transcript)
    } finally {
      await local.close()
    }
  })
})
