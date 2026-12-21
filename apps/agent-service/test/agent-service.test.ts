import { execFileSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { createAgentLlmProvidersFromEnv } from '@dreamloom/agent-runtime'
import { AgentModelInterruption } from '@dreamloom/agent-runtime/agent/llm/model-recovery'
import { AGENT_API_DELEGATION_HEADER, AGENT_DELEGATION_HEADER, createAgentDelegationSigner } from '@dreamloom/agent-runtime/delegation'
import { createMcpCredentialFetch, issueMcpCredentials } from '@dreamloom/agent-runtime/mcp-credentials'
import type { McpCredentials } from '@dreamloom/agent-runtime/mcp-credentials'
import { AgentSessionsStore } from '@dreamloom/server/src/agent/sessions.js'
import { dramaMembers } from '@dreamloom/server/src/db/schema.js'
import type { RemoteAgentOptions } from '@dreamloom/server/src/agent/remote.js'
import { buildServer } from '@dreamloom/server/src/server.js'
import { createLocalObjectStorage } from '@dreamloom/server/src/storage/local.js'
import { storeAsset } from '@dreamloom/server/src/storage/assets.js'
import { registerDrama } from '@dreamloom/server/src/tenancy.js'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildAgentService } from '../src/runtime.js'

const keys = generateKeyPairSync('ed25519')
const sign = createAgentDelegationSigner(keys.privateKey)
const drama = '/api/dramas/shared'
const publicOrigin = 'https://dreamloom.example'
const alice = { 'x-test-user': 'alice' }
const bob = { 'x-test-user': 'bob' }
const usage = {
  inputTokens: { total: 1, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: undefined, reasoning: undefined },
}
type StreamPart = Awaited<ReturnType<MockLanguageModelV3['doStream']>>['stream'] extends ReadableStream<infer Part> ? Part : never
let directory: string
let system: FastifyInstance
let worker: FastifyInstance
let systemOrigin: string
let workerOrigin: string
let mcpCamera: Parameters<typeof buildAgentService>[0]['mcpCameraStudio']

const model = new MockLanguageModelV3({
  doGenerate: async () => ({
    content: [{ type: 'text', text: '远程标题' }],
    finishReason: { unified: 'stop', raw: 'stop' },
    usage,
    warnings: [],
  }),
  doStream: async ({ prompt }) => ({
    stream: simulateReadableStream<StreamPart>({
      chunks: prompt.some(({ role }) => role === 'tool') ? [
        { type: 'text-start', id: 'text' },
        { type: 'text-delta', id: 'text', delta: '远程回复' },
        { type: 'text-end', id: 'text' },
        { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
      ] : [
        { type: 'tool-call', toolCallId: 'catalog', toolName: 'list_assets', input: '{}' },
        { type: 'tool-call', toolCallId: 'characters', toolName: 'list_characters', input: '{}' },
        { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
      ],
    }),
  }),
})

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dreamloom-agent-service-'))
  worker = buildAgentService({
    mcpCameraStudio: (scope, signal) => mcpCamera?.(scope, signal),
    systemOrigin: () => new URL(systemOrigin),
    delegationPublicKey: keys.publicKey,
    providers: () => ({
      defaultProvider: 'remote-test',
      providers: new Map([
        ['remote-test', {
          id: 'remote-test', capabilities: { models: ['remote-model'], toolCalling: true }, model: () => model,
        }],
        ['remote-alternate', {
          id: 'remote-alternate',
          capabilities: { models: ['first-model', 'second-model'], toolCalling: true },
          model: (modelId = 'first-model') => new MockLanguageModelV3({
            doStream: async () => ({
              stream: simulateReadableStream<StreamPart>({
                chunks: [
                  { type: 'text-start', id: 'text' },
                  { type: 'text-delta', id: 'text', delta: `remote-alternate/${modelId}` },
                  { type: 'text-end', id: 'text' },
                  { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
                ],
              }),
            }),
          }),
        }],
      ]),
    }),
  })
  workerOrigin = await worker.listen({ port: 0, host: '127.0.0.1' })
  system = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(directory),
    remoteAgent: { origin: new URL(workerOrigin), privateKey: keys.privateKey },
    mcpOAuthOrigin: publicOrigin,
    principalProvider: {
      resolve: async (request) => {
        const id = request.headers['x-test-user']
        if (typeof id !== 'string') throw Object.assign(new Error('test identity required'), { statusCode: 401 })
        return { userId: id, actorType: 'user', scopes: ['drama:read', 'drama:write'] }
      },
    },
  })
  await registerDrama(system.db, 'shared', 'Shared', 'alice', 'series', 'fr')
  await registerDrama(system.db, 'other', 'Other', 'alice')
  await system.db.insert(dramaMembers).values({ dramaId: 'shared', userId: 'bob', role: 'editor', createdAt: 1 })
  await system.db.insert(dramaMembers).values({ dramaId: 'shared', userId: 'viewer', role: 'viewer', createdAt: 1 })
  systemOrigin = await system.listen({ port: 0, host: '127.0.0.1' })
})

afterAll(async () => {
  await Promise.all([system?.close(), worker?.close()])
  if (directory) await rm(directory, { recursive: true, force: true })
})

async function createSession() {
  const response = await system.inject({ method: 'POST', url: `${drama}/agent/sessions`, headers: alice })
  expect(response.statusCode).toBe(200)
  return response.json().session as { id: string; provider: string; model: string }
}

function userMessage(id: string) {
  return { id, role: 'user', parts: [{ type: 'text', text: '读取资产和角色' }] }
}

test('proxies remote providers, executes existing tools over HTTP and persists before SSE completes', async () => {
  const providers = await system.inject({ url: `${drama}/agent/providers`, headers: alice })
  expect(providers.json().defaultProvider).toBe('remote-test')
  const session = await createSession()
  expect(session).toMatchObject({ provider: 'remote-test', model: 'remote-model' })
  const response = await fetch(`${systemOrigin}${drama}/agent/chat`, {
    method: 'POST',
    headers: { ...alice, 'content-type': 'application/json', 'accept-language': 'en' },
    body: JSON.stringify({
      sessionId: session.id, userId: 'bob', messages: [userMessage('remote-turn')],
      contentLanguage: 'ja',
    }),
  })
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toContain('text/event-stream')
  const stream = await response.text()
  expect(stream).toContain('tool-output-available')
  expect(stream).toContain('远程回复')
  expect(stream).toContain('"type":"finish"')
  expect(stream).toContain('"assets":[]')
  expect(stream).toContain('"characters":[]')
  const prompt = model.doStreamCalls.at(-1)?.prompt.find(({ role }) => role === 'system')?.content
  expect(prompt).toContain('screenplay is written primarily in French')
  const messagesUrl = `${drama}/agent/sessions/${session.id}/messages`
  const saved = await system.inject({ url: messagesUrl, headers: alice })
  expect(saved.json().messages).toMatchObject([userMessage('remote-turn'), { role: 'assistant' }])
  expect((await system.inject({ url: messagesUrl, headers: bob })).statusCode).toBe(404)
  expect((await system.inject({
    method: 'POST', url: `${drama}/agent/chat`, headers: bob,
    payload: { sessionId: session.id, messages: [userMessage('foreign-turn')] },
  })).statusCode).toBe(404)
  expect((await system.inject({ url: `${drama}/agent/asset-catalog`, headers: alice })).statusCode).toBe(404)
  const title = await system.inject({ method: 'POST', url: `${drama}/agent/sessions/${session.id}/title`, headers: alice })
  expect(title.json().session.title).toBe('远程标题')
})

test('steers a delegated turn and saves the instruction between assistant steps', async () => {
  const session = await createSession()
  let finishFirst!: () => void
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => { markStarted = resolve })
  let markArrived!: () => void
  const arrived = new Promise<void>((resolve) => { markArrived = resolve })
  const observeRequest = (request: import('node:http').IncomingMessage) => {
    if (request.url === '/internal/agent/steer') request.once('end', () => setImmediate(markArrived))
  }
  worker.server.on('request', observeRequest)
  let calls = 0
  const prompts: unknown[] = []
  const scripted = vi.spyOn(model, 'doStream').mockImplementation(async ({ prompt }) => {
    prompts.push(prompt)
    if (calls++ === 0) {
      return { stream: new ReadableStream<StreamPart>({ start(controller) {
        controller.enqueue({ type: 'text-start', id: 'first' })
        controller.enqueue({ type: 'text-delta', id: 'first', delta: 'Starting' })
        finishFirst = () => {
          controller.enqueue({ type: 'text-end', id: 'first' })
          controller.enqueue({ type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage })
          controller.close()
        }
        markStarted()
      } }) }
    }
    return { stream: simulateReadableStream<StreamPart>({ chunks: [
      { type: 'text-start', id: 'second' },
      { type: 'text-delta', id: 'second', delta: 'Changed' },
      { type: 'text-end', id: 'second' },
      { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
    ] }) }
  })
  const message = { id: 'remote-steer', role: 'user', parts: [{ type: 'text', text: 'Use blue' }] }
  try {
    const chat = await fetch(`${systemOrigin}${drama}/agent/chat`, {
      method: 'POST', headers: { ...alice, 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: session.id, messages: [userMessage('remote-steer-start')] }),
    })
    await started
    const turnId = chat.headers.get('x-dreamloom-agent-turn')
    expect(turnId).toBeTruthy()
    const path = `${drama}/agent/sessions/${session.id}/turns/${turnId}/steer`
    expect((await system.inject({ method: 'POST', url: path, headers: bob, payload: { message } })).statusCode).toBe(404)
    const steer = fetch(`${systemOrigin}${path}`, {
      method: 'POST', headers: { ...alice, 'content-type': 'application/json' }, body: JSON.stringify({ message }),
    })
    await arrived
    finishFirst()
    expect((await steer).status).toBe(204)
    expect(await chat.text()).toContain('"type":"finish"')
    expect(JSON.stringify(prompts[1])).toContain('Use blue')
    const saved = await system.inject({ url: `${drama}/agent/sessions/${session.id}/messages`, headers: alice })
    expect(saved.json().messages.map((item: { role: string }) => item.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(saved.json().messages[2]).toMatchObject(message)
  } finally {
    worker.server.off('request', observeRequest)
    scripted.mockRestore()
  }
})

test.each([
  { marker: 'data-agent-model-timeout', data: true, request: { retryModelTimeout: true } },
  { marker: 'data-agent-model-connection-interrupted', data: true, request: { retryModelTimeout: true } },
  { marker: 'data-agent-turn-status', data: 'running', request: { continueTurn: true } },
  { marker: 'data-agent-turn-status', data: 'error', request: { continueTurn: true } },
])('appends to the saved assistant reply across the service proxy (%s)', async ({ marker, data, request }) => {
  const session = await createSession()
  const messagesUrl = `${drama}/agent/sessions/${session.id}/messages`
  const user = userMessage(`resume-${session.id}-user`)
  const assistantId = `resume-${session.id}-assistant`
  const savedTool = {
    type: 'tool-list_characters', state: 'output-available',
    toolCallId: 'saved-characters', input: {}, output: { characters: [] },
  }
  expect((await system.inject({
    method: 'PUT', url: messagesUrl, headers: alice,
    payload: { messages: [user, { id: assistantId, role: 'assistant', parts: [
      { type: 'step-start' }, savedTool, { type: marker, data },
    ] }] },
  })).statusCode).toBe(204)

  const retry = () => system.inject({
    method: 'POST', url: `${drama}/agent/chat`, headers: alice,
    payload: { sessionId: session.id, messages: [user], ...request },
  })
  const response = await retry()
  expect(response.statusCode).toBe(200)
  expect(response.body).toContain(`"messageId":"${assistantId}"`)
  expect(response.body).toContain('远程回复')
  expect(response.body).toContain('"type":"finish"')
  expect(response.body).not.toContain('tool-input-available')
  const { messages } = (await system.inject({ url: messagesUrl, headers: alice })).json()
  expect(messages).toMatchObject([
    user,
    { id: assistantId, parts: expect.arrayContaining([
      savedTool, expect.objectContaining({ type: 'text', text: '远程回复' }),
    ]) },
  ])
  expect(JSON.stringify(messages)).not.toContain(marker)
  expect((await retry()).statusCode).toBe(400)
})

test('gives the remote chat its full retry budget and streams a recovered reply', async () => {
  const session = await createSession()
  const transportTimeout = vi.spyOn(AbortSignal, 'timeout')
  const retryingModel = vi.spyOn(model, 'doStream')
    .mockRejectedValueOnce(new AgentModelInterruption('AGENT_MODEL_TIMEOUT'))
  try {
    const user = userMessage('remote-timeout-retry-user')
    const response = await system.inject({
      method: 'POST', url: `${drama}/agent/chat`, headers: alice,
      payload: { sessionId: session.id, messages: [user] },
    })
    expect(transportTimeout).toHaveBeenCalledWith(20 * 60_000)
    expect(retryingModel).toHaveBeenCalledTimes(3)
    expect(response.body).toContain('远程回复')
    expect(response.body).toContain('"type":"finish"')
    const { messages } = (await system.inject({
      url: `${drama}/agent/sessions/${session.id}/messages`, headers: alice,
    })).json()
    expect(messages).toMatchObject([user, {
      role: 'assistant',
      parts: expect.arrayContaining([expect.objectContaining({ type: 'text', text: '远程回复' })]),
    }])
  } finally {
    retryingModel.mockRestore()
    transportTimeout.mockRestore()
  }
})

test('reports and stops a running delegated turn by session', async () => {
  const session = await createSession()
  const sessionUrl = `${drama}/agent/sessions/${session.id}`
  const transport = new AbortController()
  let startModel!: (signal: AbortSignal) => void
  const modelStarted = new Promise<AbortSignal>((resolve) => { startModel = resolve })
  const stalledModel = vi.spyOn(model, 'doStream').mockImplementation(({ abortSignal }) => {
    startModel(abortSignal!)
    return new Promise((_, reject) => {
      abortSignal!.addEventListener('abort', () => reject(abortSignal!.reason), { once: true })
    })
  })
  const user = userMessage('stop-delegated-turn')
  const chat = fetch(`${systemOrigin}${drama}/agent/chat`, {
    method: 'POST',
    headers: { ...alice, 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: session.id, messages: [user] }),
    signal: transport.signal,
  }).then((response) => response.text())
  try {
    const signal = await Promise.race([
      modelStarted,
      chat.then(() => { throw new Error('Chat ended before the model started') }),
    ])
    const before = await system.inject({ url: `${sessionUrl}/messages`, headers: alice })
    const assistantId = before.json().messages[1]?.id
    expect(before.json()).toMatchObject({ running: true, messages: [user, {
      id: assistantId, role: 'assistant', parts: [{ type: 'data-agent-turn-status', data: 'running' }],
    }] })
    expect((await system.inject({ url: `${sessionUrl}/messages`, headers: bob })).statusCode).toBe(404)

    const stopped = await system.inject({ method: 'DELETE', url: `${sessionUrl}/turns`, headers: alice })
    expect(stopped.json()).toEqual({ stopped: true })
    await expect.poll(() => signal.aborted).toBe(true)
    await expect.poll(async () =>
      (await system.inject({ url: `${sessionUrl}/messages`, headers: alice })).json(),
    ).toMatchObject({ running: false, messages: [user, {
      id: assistantId, parts: [{ type: 'data-agent-turn-status', data: 'stopped' }],
    }] })

    stalledModel.mockRestore()
    const resumed = await system.inject({
      method: 'POST', url: `${drama}/agent/chat`, headers: alice,
      payload: { sessionId: session.id, messages: [user], continueTurn: true },
    })
    expect(resumed.body).toContain(`"messageId":"${assistantId}"`)
    expect(resumed.body).toContain('"type":"finish"')
  } finally {
    transport.abort()
    await Promise.allSettled([chat])
    stalledModel.mockRestore()
  }
})

test('saves an in-flight delegated write receipt when the turn stops', async () => {
  const session = await createSession()
  const sessionUrl = `${drama}/agent/sessions/${session.id}`
  const user = userMessage('stop-during-delegated-write')
  let firstSignal!: AbortSignal
  let modelCalls = 0
  const scriptedModel = vi.spyOn(model, 'doStream').mockImplementation(async ({ abortSignal }) => {
    firstSignal ??= abortSignal!
    return {
      stream: simulateReadableStream<StreamPart>({ chunks: ++modelCalls <= 2 ? [
        { type: 'tool-call', toolCallId: `write-${modelCalls}`, toolName: 'upsert_character', input: '{"name":"Stopped write"}' },
        { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
      ] : [{ type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage }] }),
    }
  })
  const committed = Promise.withResolvers<void>()
  const deliverResult = Promise.withResolvers<void>()
  const realFetch = globalThis.fetch
  let writes = 0
  const delayedFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const response = await realFetch(url, init)
    if (init?.method !== 'PUT' || !String(url).startsWith(`${systemOrigin}${drama}/characters/`) || ++writes !== 1) return response
    committed.resolve()
    await Promise.race([deliverResult.promise, new Promise<never>((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
    })])
    return response
  })
  const chat = (continueTurn: boolean) => system.inject({
    method: 'POST', url: `${drama}/agent/chat`, headers: alice,
    payload: { sessionId: session.id, messages: [user], continueTurn },
  })
  const initial = Promise.resolve(chat(false)).catch(() => undefined)
  try {
    await Promise.race([committed.promise, initial.then(() => { throw new Error('Chat ended before the write committed') })])
    await system.inject({ method: 'DELETE', url: `${sessionUrl}/turns`, headers: alice })
    await expect.poll(() => firstSignal.aborted).toBe(true)
    deliverResult.resolve()
    const resumed = await chat(true)
    expect(resumed.body).toContain('"type":"finish"')
    expect(writes).toBe(1)
  } finally {
    deliverResult.resolve()
    await initial
    delayedFetch.mockRestore()
    scriptedModel.mockRestore()
  }
})

test('uses the session model from the independent Agent registry', async () => {
  const modelSelection = { provider: 'remote-alternate', model: 'second-model' }
  const created = await system.inject({
    method: 'POST', url: `${drama}/agent/sessions`, headers: alice, payload: { modelSelection },
  })
  expect(created.statusCode).toBe(200)
  const { session } = created.json()
  expect(session).toMatchObject({ ...modelSelection, modelSelection })
  const response = await fetch(`${systemOrigin}${drama}/agent/chat`, {
    method: 'POST',
    headers: { ...alice, 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: session.id, messages: [userMessage('alternate-model-turn')],
      modelSelection: { provider: 'remote-test', model: 'remote-model' },
    }),
  })
  expect(response.status).toBe(200)
  expect(await response.text()).toContain('remote-alternate/second-model')
})

test('desktop chat uses a late-bound Agent without sharing the window token', async () => {
  const token = 'desktop-test-token'
  const desktopDrama = '/api/dramas/desktop'
  let agentOrigin: URL | undefined
  const desktop = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(directory),
    localApiToken: token,
    remoteAgent: { origin: () => agentOrigin, privateKey: keys.privateKey },
  })
  const agent = buildAgentService({
    systemOrigin: () => new URL(desktopOrigin),
    delegationPublicKey: keys.publicKey,
    providers: () => ({
      defaultProvider: 'desktop-test',
      providers: new Map([['desktop-test', {
        id: 'desktop-test', capabilities: { models: ['desktop-model'], toolCalling: true }, model: () => model,
      }]]),
    }),
  })

  let desktopOrigin: string
  try {
    await registerDrama(desktop.db, 'desktop')
    desktopOrigin = await desktop.listen({ port: 0, host: '127.0.0.1' })
    const headers = { 'x-dreamloom-local-token': token }
    const providersUrl = `${desktopOrigin}${desktopDrama}/agent/providers`
    expect((await fetch(providersUrl, { headers })).status).toBe(502)
    expect((await fetch(`${desktopOrigin}/api/health`, { headers })).status).toBe(200)
    agentOrigin = new URL(await agent.listen({ port: 0, host: '127.0.0.1' }))
    expect(await (await fetch(providersUrl, { headers })).json()).toMatchObject({
      defaultProvider: 'desktop-test',
    })

    const sessionUrl = `${desktopOrigin}${desktopDrama}/agent/sessions`
    const created = await fetch(sessionUrl, { method: 'POST', headers })
    expect(created.status).toBe(200)
    const { session } = await created.json()
    const messagesUrl = `${sessionUrl}/${session.id}/messages`
    expect((await fetch(messagesUrl)).status).toBe(401)
    const response = await fetch(`${desktopOrigin}${desktopDrama}/agent/chat`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: session.id, messages: [userMessage('desktop-turn')] }),
    })
    const stream = await response.text()
    expect(response.status).toBe(200)
    expect(stream).toContain('"assets":[]')
    expect(stream).toContain('"characters":[]')
    expect(stream).toContain('"type":"finish"')
    expect(await (await fetch(messagesUrl, { headers })).json()).toMatchObject({
      messages: [userMessage('desktop-turn'), { role: 'assistant' }],
    })
    expect((await fetch(`${sessionUrl}/${session.id}/mcp`, { method: 'POST', headers })).status).toBe(404)
  } finally {
    await Promise.all([desktop.close(), agent.close()])
  }
})

test('a Camera Studio chat and its callback credential must authorize the same turn', async () => {
  const session = await createSession()
  const scope = { dramaId: 'shared', userId: 'alice', sessionId: session.id }
  const cameraTurnId = '8074446d-4595-41d2-a316-33dbb457e824'
  const otherTurn = '785bfe92-46d5-4525-97b2-3dbd787e3a69'
  for (const callbackScope of [scope, { ...scope, cameraTurnId: otherTurn }]) {
    const response = await worker.inject({
      method: 'POST', url: '/internal/agent/chat',
      headers: {
        [AGENT_DELEGATION_HEADER]: sign('chat', { ...scope, cameraTurnId }),
        [AGENT_API_DELEGATION_HEADER]: sign('app-api', callbackScope),
      },
      payload: { sessionId: session.id, messages: [userMessage('camera-turn')] },
    })
    expect(response.statusCode).toBe(401)
    expect(response.json().error.code).toBe('INVALID_AGENT_DELEGATION')
  }
})

test.each(['system', 'external', 'worker-only external'] as const)('%s delegation uses enabled models after settings change', async (mode) => {
  const agentUrl = '/api/dramas/system-provider/agent'
  const useSystemProviders = mode === 'system'
  const workerOnly = mode === 'worker-only external'
  const systemEnv = {
    OPENAI_API_KEY: 'system-provider-test-key',
    AGENT_OPENAI_BASE_URL: 'https://system-provider.example/v1',
    AGENT_OPENAI_MODEL: 'retired-model',
  }
  const providerEnv = workerOnly ? {} : systemEnv
  const workerEnv = useSystemProviders ? systemEnv : {
    ...systemEnv,
    OPENAI_API_KEY: 'external-provider-test-key',
    AGENT_OPENAI_BASE_URL: 'https://external-provider.example/v1',
  }
  const workerProviders = createAgentLlmProvidersFromEnv(workerEnv)
  workerProviders.providers.get('openai')!.capabilities.models.push('main-model', 'second-model')
  let origin: string
  let agentOrigin: URL
  const desktop = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(directory),
    providerEnv,
    agentLlm: createAgentLlmProvidersFromEnv(providerEnv),
    remoteAgent: { origin: () => agentOrigin, privateKey: keys.privateKey, useSystemProviders },
  })
  const agent = buildAgentService({
    systemOrigin: () => new URL(origin),
    delegationPublicKey: keys.publicKey,
    providers: useSystemProviders ? 'system' : () => workerProviders,
  })
  const normalFetch = globalThis.fetch
  const upstream: { url: string; model: string; authorization: string | null }[] = []
  vi.stubGlobal('fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input)
    if (url !== `${systemEnv.AGENT_OPENAI_BASE_URL}/chat/completions` &&
        url !== `${workerEnv.AGENT_OPENAI_BASE_URL}/chat/completions`) return normalFetch(input, init)
    const { model, stream } = JSON.parse(String(init?.body))
    upstream.push({ url, model, authorization: new Headers(init?.headers).get('authorization') })
    if (!stream) return Promise.resolve(Response.json({
      id: 'title',
      object: 'chat.completion',
      created: 1,
      model,
      choices: [{ index: 0, message: { role: 'assistant', content: '模型标题' }, finish_reason: 'stop' }],
    }))
    const chunks = [
      { id: 'chat', choices: [{ index: 0, delta: { content: '模型回复' }, finish_reason: null }] },
      { id: 'chat', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
    ].map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')
    return Promise.resolve(new Response(`${chunks}data: [DONE]\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    }))
  })
  try {
    await registerDrama(desktop.db, 'system-provider')
    origin = await desktop.listen({ port: 0, host: '127.0.0.1' })
    agentOrigin = new URL(await agent.listen({ port: 0, host: '127.0.0.1' }))
    const disabled = { provider: 'openai', model: 'retired-model' }
    const create = (modelSelection?: { provider: string; model: string }) => desktop.inject({
      method: 'POST', url: `${agentUrl}/sessions`, payload: { modelSelection },
    })
    const created = await create(disabled)
    expect(created.statusCode).toBe(200)
    const stale = created.json().session
    const saveModels = (disabledModels: string[], modelIds?: string[]) => desktop.inject({
      method: 'PUT', url: '/api/settings/providers',
      payload: { agentLlm: { providers: { openai: { disabledModels, ...(modelIds ? { modelIds } : {}) } } } },
    })
    const saved = await saveModels(
      ['retired-model'],
      workerOnly ? undefined : ['retired-model', 'main-model', useSystemProviders ? 'second-model' : 'system-only-model'],
    )
    expect(saved.statusCode).toBe(200)
    const catalog = await desktop.inject({ url: `${agentUrl}/providers` })
    expect(catalog.headers['cache-control']).toBe('no-store')
    expect(catalog.json()).toMatchObject({
      defaultProvider: 'openai',
      providers: [{ id: 'openai', capabilities: { models: ['main-model', 'second-model'] } }],
    })
    expect((await create(disabled)).json().error.code).toBe('AGENT_MODEL_UNAVAILABLE')
    const changeModel = (modelSelection: { provider: string; model: string }) => desktop.inject({
      method: 'PATCH', url: `${agentUrl}/sessions/${stale.id}`, payload: { modelSelection },
    })
    const chat = (sessionId: string, turnId: string) => desktop.inject({
      method: 'POST', url: `${agentUrl}/chat`, payload: { sessionId, messages: [userMessage(turnId)] },
    })
    expect((await changeModel(disabled)).json().error.code).toBe('AGENT_MODEL_UNAVAILABLE')
    const rejected = await chat(stale.id, 'unavailable-turn')
    expect(rejected.statusCode).toBe(400)
    expect(rejected.json().error.code).toBe('AGENT_MODEL_UNAVAILABLE')
    expect(upstream).toEqual([])

    const implicit = (await create()).json().session
    expect(implicit).toMatchObject({ provider: 'openai', model: 'main-model', modelSelection: null })
    expect((await chat(implicit.id, 'default-turn')).body).toContain('模型回复')
    const title = await desktop.inject({ method: 'POST', url: `${agentUrl}/sessions/${implicit.id}/title` })
    expect(title.json().session.title).toBe('模型标题')
    expect((await changeModel({ provider: 'openai', model: 'second-model' })).statusCode).toBe(200)
    expect((await chat(stale.id, 'second-model-turn')).body).toContain('模型回复')
    expect(upstream).toEqual(['main-model', 'main-model', 'second-model'].map((model) => ({
      url: `${workerEnv.AGENT_OPENAI_BASE_URL}/chat/completions`,
      model,
      authorization: `Bearer ${workerEnv.OPENAI_API_KEY}`,
    })))

    const allModels = ['retired-model', 'main-model', 'second-model']
    expect((await saveModels(allModels, workerOnly ? undefined : allModels)).statusCode).toBe(200)
    expect((await desktop.inject({ url: `${agentUrl}/providers` })).json()).toEqual({
      defaultProvider: null, providers: [],
    })
    const unavailable = await chat(implicit.id, 'default-unavailable-turn')
    expect(unavailable.statusCode).toBe(400)
    expect(unavailable.json().error.code).toBe('PROVIDER_NOT_CONFIGURED')
    expect(upstream).toHaveLength(3)
  } finally {
    vi.unstubAllGlobals()
    await Promise.all([desktop.close(), agent.close()])
  }
})

test.each(['embedded', 'desktop'] as const)('%s Magpie chat uses image capabilities of the current session model', async (mode) => {
  const dramaId = `magpie-${mode}`
  const agentUrl = `/api/dramas/${dramaId}/agent`
  const vision = 'codex/gpt-6.2-sol'
  const text = 'group/deepseek-flash'
  const gateway = 'https://magpie.example/v1'
  const token = 'magpie-desktop-test-token'
  const env = {
    MAGPIE_ENABLED: '1', MAGPIE_BASE_URL: gateway, MAGPIE_API_KEY: 'test-key', AGENT_MAGPIE_MODEL: vision,
  }
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF2QAAAAASUVORK5CYII='
  const camera: Parameters<NonNullable<RemoteAgentOptions['openCameraTurn']>>[1] = async (command) => {
    if (command.type !== 'previewFrames') throw new Error('Unexpected camera command')
    return {
      type: 'previewFrames', sceneId: command.sceneId, cameraId: 'camera:Main',
      frames: [{ timeMs: 0, data: Uint8Array.from(Buffer.from(png, 'base64')).buffer }],
    }
  }
  const cameraTurnId = '8074446d-4595-41d2-a316-33dbb457e824'
  let executeCamera = camera
  let origin: string
  let agentOrigin: URL
  const agent = mode === 'desktop' ? buildAgentService({
    systemOrigin: () => new URL(origin),
    delegationPublicKey: keys.publicKey,
    providers: 'system',
    cameraStudioForTurn: () => () => executeCamera,
  }) : undefined
  const host = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(directory),
    providerEnv: env,
    agentLlm: createAgentLlmProvidersFromEnv(env),
    localApiToken: token,
    cameraStudio: () => camera,
    ...(agent ? { remoteAgent: {
      origin: () => agentOrigin, privateKey: keys.privateKey, useSystemProviders: true,
      openCameraTurn: (_scope, execute) => {
        executeCamera = execute
        return { id: cameraTurnId, close: () => { executeCamera = camera } }
      },
    } } : {}),
  })
  try {
    await registerDrama(host.db, dramaId)
    origin = await host.listen({ port: 0, host: '127.0.0.1' })
    if (agent) agentOrigin = new URL(await agent.listen({ port: 0, host: '127.0.0.1' }))
    const headers = { host: new URL(origin).host, 'x-dreamloom-local-token': token }
    const { assetId } = await storeAsset({ db: host.db, storage: host.storage }, {
      dramaId, type: 'set_image', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
    })
    const settings = await host.inject({
      method: 'PUT', url: '/api/settings/providers', headers,
      payload: { agentLlm: { providers: { magpie: { modelIds: [vision, text] } } } },
    })
    expect(settings.statusCode).toBe(200)
    const { session } = (await host.inject({ method: 'POST', url: `${agentUrl}/sessions`, headers, payload: {} })).json()
    expect(session).toMatchObject({ model: vision, modelSelection: null })
    const requests: {
      model: string
      tools: { function: { name: string } }[]
      messages: { role: string; content: unknown }[]
    }[] = []
    const normalFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      if (url === `${gateway}/models`) return Response.json({ data: [
        { id: vision, modalities: { input: ['text', 'image'] } },
        { id: text, modalities: { input: ['text'], output: ['image'] } },
      ] })
      if (url !== `${gateway}/chat/completions`) return normalFetch(input, init)
      requests.push(JSON.parse(String(init?.body)))
      const toolCalls = requests.length === 1 ? [
        { name: 'read_asset_image', arguments: JSON.stringify({ assetId }) },
        { name: 'preview_camera_studio_frames', arguments: JSON.stringify({ sceneId: 'stage-1', timesMs: [0] }) },
      ] : undefined
      const delta = toolCalls ? {
        tool_calls: toolCalls.map((fn, index) => ({ index, id: `tool-${index}`, type: 'function', function: fn })),
      } : { content: 'Checked.' }
      return new Response(`data: ${JSON.stringify({
        id: 'magpie-chat', choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: toolCalls ? 'tool_calls' : 'stop' }],
      })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    })
    const chat = (id: string) => host.inject({
      method: 'POST', url: `${agentUrl}/chat`, headers,
      payload: { sessionId: session.id, messages: [userMessage(id)] },
    })
    const response = await chat('vision-turn')
    expect(response.statusCode).toBe(200)
    const toolNames = ['read_asset_image', 'preview_camera_studio_frames']
    expect(requests[0]?.tools.map(({ function: fn }) => fn.name)).toEqual(expect.arrayContaining(toolNames))
    expect(requests[1]?.model).toBe(vision)
    const images = requests[1]?.messages.flatMap(({ role, content }) =>
      role === 'user' && Array.isArray(content) ? content.filter(({ type }) => type === 'image_url') : [])
    expect(images).toEqual(Array.from({ length: 2 }, () => ({
      type: 'image_url', image_url: { url: `data:image/png;base64,${png}` },
    })))
    expect(response.body).not.toContain(png)
    const sessionUrl = `${agentUrl}/sessions/${session.id}`
    const history = await host.inject({ url: `${sessionUrl}/messages`, headers })
    expect(history.body).toContain(assetId)
    expect(history.body).toContain('"cameraId":"camera:Main"')
    expect(history.body).not.toContain(png)

    const changed = await host.inject({
      method: 'PATCH', url: sessionUrl, headers, payload: { modelSelection: { provider: 'magpie', model: text } },
    })
    expect(changed.statusCode).toBe(200)
    expect((await chat('text-turn')).statusCode).toBe(200)
    const textRequest = requests.at(-1)!
    expect(textRequest.model).toBe(text)
    expect(textRequest.tools.map(({ function: fn }) => fn.name).filter((name) => toolNames.includes(name))).toEqual([])
    expect(JSON.stringify(textRequest.messages)).not.toContain(png)
  } finally {
    vi.unstubAllGlobals()
    await Promise.all([host.close(), agent?.close()])
  }
})

test('runs the selected custom provider in the remote worker and keeps credentials private', async () => {
  const id = 'custom-11111111-1111-4111-8111-111111111111'
  const settingsUrl = '/api/settings/providers'
  const apiKey = 'custom-proxy-test-key'
  const upstreamUrl = 'https://custom-proxy.example/v1/chat/completions'
  const normalFetch = globalThis.fetch
  const upstreamRequests: RequestInit[] = []
  vi.stubGlobal('fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (String(input) !== upstreamUrl) return normalFetch(input, init)
    upstreamRequests.push(init ?? {})
    if (!JSON.parse(String(init?.body)).stream) {
      return Promise.resolve(Response.json({
        id: 'title',
        object: 'chat.completion',
        created: 1,
        model: 'custom-model',
        choices: [{ index: 0, message: { role: 'assistant', content: '自定义标题' }, finish_reason: 'stop' }],
      }))
    }
    const stream = [
      { id: 'chat', choices: [{ index: 0, delta: { content: '自定义回复' }, finish_reason: null }] },
      { id: 'chat', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
    ].map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')
    return Promise.resolve(new Response(`${stream}data: [DONE]\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    }))
  })

  try {
    const saved = await system.inject({
      method: 'PUT',
      url: settingsUrl,
      headers: alice,
      payload: { agentLlm: {
        defaultProvider: id,
        providers: { [id]: {
          added: true, protocol: 'openai', label: 'Custom proxy',
          baseUrl: 'https://custom-proxy.example/v1', apiKey, model: 'custom-model',
        } },
      } },
    })
    expect(saved.statusCode).toBe(200)
    expect(saved.body).not.toContain(apiKey)
    const catalog = await system.inject({ url: `${drama}/agent/providers`, headers: alice })
    expect(catalog.json()).toMatchObject({
      defaultProvider: id,
      providers: expect.arrayContaining([expect.objectContaining({ id, label: 'Custom proxy', capabilities: { models: ['custom-model'], toolCalling: true } })]),
    })
    expect(catalog.body).not.toContain(apiKey)
    const session = await createSession()
    expect(session).toMatchObject({ provider: id, model: 'custom-model' })
    const response = await fetch(`${systemOrigin}${drama}/agent/chat`, {
      method: 'POST',
      headers: { ...alice, 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: session.id, messages: [userMessage('custom-turn')] }),
    })
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('自定义回复')
    const title = await system.inject({ method: 'POST', url: `${drama}/agent/sessions/${session.id}/title`, headers: alice })
    expect(title.json().session.title).toBe('自定义标题')
    expect(upstreamRequests).toHaveLength(2)
    for (const request of upstreamRequests) {
      expect(new Headers(request.headers).get('authorization')).toBe(`Bearer ${apiKey}`)
      expect(JSON.parse(String(request.body)).model).toBe('custom-model')
    }
  } finally {
    vi.unstubAllGlobals()
    await system.inject({
      method: 'PUT',
      url: settingsUrl,
      headers: alice,
      payload: { agentLlm: { providers: { [id]: { added: false } } } },
    })
  }
})

test('keeps the standalone Agent model when the system selects a built-in provider', async () => {
  const settingsUrl = '/api/settings/providers'
  const systemOnlyKey = 'system-only-openai-key'
  const normalFetch = globalThis.fetch
  const forwardedBodies: string[] = []
  vi.stubGlobal('fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (String(input).startsWith(`${workerOrigin}/internal/agent/`) && init?.body) {
      forwardedBodies.push(String(init.body))
    }
    return normalFetch(input, init)
  })
  try {
    const saved = await system.inject({
      method: 'PUT',
      url: settingsUrl,
      headers: alice,
      payload: { agentLlm: {
        defaultProvider: 'openai',
        providers: { openai: { apiKey: systemOnlyKey, baseUrl: 'https://system-only.example/v1', model: 'system-only-model' } },
      } },
    })
    expect(saved.statusCode).toBe(200)

    const catalog = await system.inject({ url: `${drama}/agent/providers`, headers: alice })
    expect(catalog.json()).toMatchObject({ defaultProvider: 'remote-test' })
    const session = await createSession()
    expect(session).toMatchObject({ provider: 'remote-test', model: 'remote-model' })
    const chat = await fetch(`${systemOrigin}${drama}/agent/chat`, {
      method: 'POST',
      headers: { ...alice, 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: session.id, messages: [userMessage('standalone-provider-turn')] }),
    })
    expect(chat.status).toBe(200)
    expect(await chat.text()).toContain('远程回复')
    const title = await system.inject({ method: 'POST', url: `${drama}/agent/sessions/${session.id}/title`, headers: alice })
    expect(title.json().session.title).toBe('远程标题')
    expect(forwardedBodies).toHaveLength(2)
    expect(forwardedBodies.join('\n')).not.toContain(systemOnlyKey)
  } finally {
    vi.unstubAllGlobals()
    await system.inject({
      method: 'PUT',
      url: settingsUrl,
      headers: alice,
      payload: { agentLlm: { providers: { openai: { added: false } } } },
    })
  }
})

test('remote chat uses the latest saved Agent name in the same session', async () => {
  const session = await createSession()
  const preferenceUrl = `${drama}/preferences/agent%3Aprofile`
  try {
    for (const name of ['Nova', 'Indigo']) {
      const saved = await system.inject({
        method: 'PUT', url: preferenceUrl, headers: alice,
        payload: { value: { name, avatarId: 'agent-13' } },
      })
      expect(saved.statusCode).toBe(204)
      const response = await fetch(`${systemOrigin}${drama}/agent/chat`, {
        method: 'POST',
        headers: { ...alice, 'content-type': 'application/json', 'accept-language': 'en' },
        body: JSON.stringify({
          sessionId: session.id,
          messages: [{ id: `identity-${name}`, role: 'user', parts: [{ type: 'text', text: 'Who are you?' }] }],
        }),
      })
      expect(response.status).toBe(200)
      expect(await response.text()).toContain('"type":"finish"')
      const prompt = model.doStreamCalls.at(-1)?.prompt.find(({ role }) => role === 'system')?.content
      expect(prompt).toContain(`You are "${name}"`)
      expect(prompt).not.toContain('You are DreamHorse')
      if (name === 'Indigo') expect(prompt).not.toContain('Nova')
    }
  } finally {
    await system.inject({ method: 'DELETE', url: preferenceUrl, headers: alice })
  }
})

test('rejects missing, expired and out-of-scope delegation and prevents stale transcript replacement', async () => {
  const session = await createSession()
  const messagesUrl = `${drama}/agent/sessions/${session.id}/messages`
  const scope = { dramaId: 'shared', userId: 'alice', sessionId: session.id }
  const get = (url: string, token: string) => system.inject({ url, headers: { [AGENT_DELEGATION_HEADER]: token } })
  const untrusted = await fetch(`${workerOrigin}/internal/agent/chat`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  })
  expect(untrusted.status).toBe(401)
  const token = sign('app-api', scope)
  const tampered = token.replace(/^./, (first) => first === 'A' ? 'B' : 'A')
  expect((await get(`${drama}/characters`, tampered)).statusCode).toBe(401)
  expect((await get(`${drama}/characters`, sign('app-api', scope, Date.now() - 3_600_000))).statusCode).toBe(401)
  expect((await get(`${drama}/characters`, sign('chat', scope))).statusCode).toBe(401)
  expect((await get('/api/dramas/other/characters', token)).statusCode).toBe(403)
  expect((await get(`${drama}/agent/sessions/another/messages`, token)).statusCode).toBe(403)
  expect((await get(`${drama}/agent/sessions`, token)).statusCode).toBe(403)
  expect((await get(messagesUrl, sign('app-api', { ...scope, userId: 'bob' }))).statusCode).toBe(404)
  const revokedWrite = await system.inject({
    method: 'PUT', url: `${drama}/preferences/blocked`,
    headers: { [AGENT_DELEGATION_HEADER]: sign('app-api', { ...scope, userId: 'viewer' }) },
    payload: { value: 'blocked' },
  })
  expect(revokedWrite.statusCode).toBe(403)
  expect(revokedWrite.json().error.code).toBe('DRAMA_WRITE_FORBIDDEN')
  const before = await get(messagesUrl, token)
  const update = (messageId: string, version?: string) => system.inject({
    method: 'PUT', url: messagesUrl,
    headers: { [AGENT_DELEGATION_HEADER]: token, ...(version ? { 'if-match': version } : {}) },
    payload: { messages: [userMessage(messageId)] },
  })
  expect(typeof before.headers.etag).toBe('string')
  expect((await update('no-condition')).statusCode).toBe(428)
  expect((await update('first-condition', before.headers.etag as string)).statusCode).toBe(204)
  expect((await update('stale-condition', before.headers.etag as string)).statusCode).toBe(412)
  expect((await get(messagesUrl, token)).json().messages).toEqual([userMessage('first-condition')])
})

test('delegated asset reads return original image bytes within the granted drama', async () => {
  const session = await createSession()
  const scope = { dramaId: 'shared', userId: 'alice', sessionId: session.id }
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF2QAAAAASUVORK5CYII=', 'base64')
  const { assetId } = await storeAsset({ db: system.db, storage: system.storage }, {
    dramaId: scope.dramaId, type: 'set_image', mimeType: 'image/png', buffer: png,
  })
  const headers = { [AGENT_DELEGATION_HEADER]: sign('app-api', scope) }

  const response = await system.inject({ url: `${drama}/agent/assets/${assetId}`, headers })
  expect(response.statusCode).toBe(200)
  expect(response.headers['content-type']).toBe('image/png')
  expect(response.rawPayload).toEqual(png)
  expect((await system.inject({ url: `/api/dramas/other/agent/assets/${assetId}`, headers })).statusCode).toBe(403)
})

test('remote chat generates a target storyboard image with an uploaded reference', async () => {
  const session = await createSession()
  const scope = { dramaId: 'shared', userId: 'alice', sessionId: session.id }
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF2QAAAAASUVORK5CYII=', 'base64')
  const form = new FormData()
  form.append('file', new Blob([png], { type: 'image/png' }), 'reference.png')
  const upload = await fetch(`${systemOrigin}${drama}/agent/sessions/${session.id}/attachments`, {
    method: 'POST', headers: alice, body: form,
  })
  expect(upload.status).toBe(201)
  const { attachment } = await upload.json()
  const input = {
    shotId: 'shot_remote_reference', sceneId: 'scene_remote_reference', prompt: 'View across the harbor',
    characterIds: [], attachmentReferences: [{ attachmentId: attachment.id, purpose: 'Camera angle' }],
  }
  const llm = vi.spyOn(model, 'doStream').mockResolvedValueOnce({
    stream: simulateReadableStream<StreamPart>({ chunks: [
      { type: 'tool-call', toolCallId: 'generate', toolName: 'generate_storyboard_image', input: JSON.stringify(input) },
      { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage },
    ] }),
  })
  const previousConfig = system.imageGen
  system.imageGen = {
    defaultProvider: 'storyboard-test',
    providers: new Map([['storyboard-test', {
      id: 'storyboard-test',
      capabilities: {
        modes: ['image_to_image'], maxReferences: 2, sizeHandling: 'arbitrary', execution: 'sync',
        supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
      },
      generate: async () => ({ kind: 'completed', images: [{ mimeType: 'image/png', data: png }] }),
    }]]),
  }
  try {
    const response = await system.inject({
      method: 'POST', url: `${drama}/agent/chat`, headers: alice,
      payload: { sessionId: session.id, messages: [{
        id: 'uploaded-storyboard-reference', role: 'user', parts: [
          { type: 'text', text: 'Use this reference to generate the shot image.' },
          { type: 'file', url: attachment.downloadUrl, mediaType: 'image/png', filename: 'reference.png' },
        ],
      }] },
    })
    expect(response.statusCode).toBe(200)
    expect(response.body).toContain('"status":"queued"')
    expect(response.body).not.toContain('tool-output-error')
    expect(JSON.stringify(llm.mock.calls[0]?.[0].prompt)).toContain(attachment.id)
    const foreignSession = await createSession()
    const rejected = await system.inject({
      method: 'POST', url: `${drama}/agent/sessions/${foreignSession.id}/storyboard-image-jobs`,
      headers: { [AGENT_DELEGATION_HEADER]: sign('app-api', scope) }, payload: {},
    })
    expect(rejected.statusCode).toBe(403)
  } finally {
    system.imageGen = previousConfig
    llm.mockRestore()
  }
})

function mcpRequest(path: string, method: string, params?: object, token?: string, headers?: HeadersInit) {
  return fetch(`${systemOrigin}${path}`, {
    method: 'POST',
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
}

async function cliMcpToken(sessionId: string, ...options: string[]) {
  const keyFile = join(directory, 'private.pem')
  await writeFile(keyFile, keys.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  return execFileSync(process.execPath, [
    '--import', 'tsx', '--env-file-if-exists=.env', 'src/agent/mcp-token.ts', 'shared', sessionId, 'alice', ...options,
  ], {
    cwd: fileURLToPath(new URL('../../server', import.meta.url)),
    env: { ...process.env, AGENT_DELEGATION_PRIVATE_KEY_FILE: keyFile },
    encoding: 'utf8',
    timeout: 10_000,
  }).trim()
}

test('MCP lists registered tools and executes validated writes through the existing HTTP routes', async () => {
  const { id: sessionId } = await createSession()
  const path = `${drama}/agent/sessions/${sessionId}/mcp`
  const token = await cliMcpToken(sessionId)
  const initialize = await mcpRequest(path, 'initialize', {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'integration-test', version: '1' },
  }, token)
  expect(initialize.status).toBe(200)
  expect(initialize.headers.get('mcp-session-id')).toBeNull()
  expect((await initialize.json()).result.capabilities).toHaveProperty('tools')
  const client = new Client({ name: 'integration-test', version: '1' })
  const transport = new StreamableHTTPClientTransport(new URL(path, systemOrigin), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  })
  await client.connect(transport)
  try {
    const tools = (await client.listTools()).tools
    expect(tools).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'list_props', annotations: { readOnlyHint: true } }),
      expect.objectContaining({ name: 'upsert_prop', inputSchema: expect.objectContaining({ type: 'object' }) }),
      expect.objectContaining({ name: 'replace_entity_image', annotations: { readOnlyHint: false } }),
      expect.objectContaining({ name: 'read_script' }),
      expect.objectContaining({ name: 'create_episode', annotations: { readOnlyHint: false } }),
      expect.objectContaining({ name: 'update_episode', annotations: { readOnlyHint: false } }),
      expect.objectContaining({ name: 'delete_episode', annotations: { readOnlyHint: false } }),
      expect.objectContaining({ name: 'read_episode_outlines', annotations: { readOnlyHint: true } }),
      expect.objectContaining({ name: 'update_episode_outline', annotations: { readOnlyHint: false } }),
      expect.objectContaining({ name: 'delete_episode_outline', annotations: { readOnlyHint: false } }),
    ]))
    expect(tools.map(({ name }) => name)).not.toContain('manage_script_task')
    expect(tools.map(({ name }) => name)).not.toContain('read_interactive_flow')
    expect(await client.callTool({ name: 'upsert_prop', arguments: { name: 42 } })).toMatchObject({ isError: true })
    const created = await client.callTool({ name: 'upsert_prop', arguments: { name: 'MCP lantern' } })
    expect(created).toMatchObject({ structuredContent: { prop: { id: expect.any(String), name: 'MCP lantern' } } })
    const { prop } = created.structuredContent as { prop: { id: string } }
    const { assetId } = await storeAsset({ db: system.db, storage: system.storage }, {
      dramaId: 'shared', type: 'prop_image', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'),
    })
    expect(await client.callTool({
      name: 'replace_entity_image', arguments: { entityId: prop.id, slot: 'prop', assetId },
    })).toMatchObject({ structuredContent: { assetId, entityId: prop.id } })
    expect(await client.callTool({ name: 'create_episode', arguments: { title: '   ' } })).toMatchObject({ isError: true })
    const episode = await client.callTool({ name: 'create_episode', arguments: { title: 'Le départ' } })
    expect(episode).toMatchObject({ structuredContent: { episodeId: expect.any(String), title: 'Le départ' } })
    const added = await client.callTool({ name: 'create_episode', arguments: { title: 'Le retour' } })
    const addedId = (added.structuredContent as { episodeId: string }).episodeId
    expect(await client.callTool({
      name: 'update_episode', arguments: { episodeId: addedId, title: 'Le retour final' },
    })).toMatchObject({ structuredContent: { episodeId: addedId, title: 'Le retour final' } })
    expect(await client.callTool({
      name: 'update_episode_outline',
      arguments: { episodeId: addedId, synopsis: 'Un retour difficile.', durationMinutes: 42 },
    })).toMatchObject({
      structuredContent: { episodeId: addedId, title: 'Le retour final', synopsis: 'Un retour difficile.', durationMinutes: 42 },
    })
    expect(await client.callTool({
      name: 'read_episode_outlines', arguments: { episodeId: addedId },
    })).toMatchObject({
      structuredContent: {
        outlines: [expect.objectContaining({ episodeId: addedId, synopsis: 'Un retour difficile.', durationMinutes: 42 })],
      },
    })
    expect(await client.callTool({
      name: 'delete_episode_outline', arguments: { episodeId: addedId },
    })).toMatchObject({ structuredContent: { episodeId: addedId, deleted: true } })
    expect(await client.callTool({ name: 'read_script', arguments: {} })).toMatchObject({
      structuredContent: {
        episodes: expect.arrayContaining([
          expect.objectContaining(episode.structuredContent as object),
          expect.objectContaining({ episodeId: addedId, title: 'Le retour final' }),
        ]),
      },
    })
    expect(await client.callTool({
      name: 'delete_episode', arguments: { episodeId: (episode.structuredContent as { episodeId: string }).episodeId },
    })).toMatchObject({
      structuredContent: { deleted: true, title: 'Le départ' },
    })
  } finally {
    await client.close()
  }
  const props = await system.inject({ url: `${drama}/props`, headers: alice })
  expect(props.json().props).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'MCP lantern' })]))
  const messages = await system.inject({ url: `${drama}/agent/sessions/${sessionId}/messages`, headers: alice })
  expect(messages.json().messages).toEqual([])
}, 20_000)

test('MCP interactive film, storyboard, and production tools reuse project permissions', async () => {
  const created = await system.inject({
    method: 'POST', url: '/api/dramas', headers: alice, payload: { name: 'The ferry', medium: 'interactive' },
  })
  expect(created.statusCode).toBe(201)
  const projectId = created.json().id as string
  await system.db.insert(dramaMembers).values({ dramaId: projectId, userId: 'viewer', role: 'viewer', createdAt: 1 })
  const sessions = new AgentSessionsStore(system.db)
  async function binding(userId: string) {
    const { id: sessionId } = await sessions.create(projectId, userId)
    const path = `/api/dramas/${projectId}/agent/sessions/${sessionId}/mcp`
    const token = sign('mcp-client', { dramaId: projectId, userId, sessionId })
    return {
      list: async () => (await (await mcpRequest(path, 'tools/list', {}, token)).json()).result.tools,
      call: async (name: string, args: object) =>
        (await (await mcpRequest(path, 'tools/call', { name, arguments: args }, token)).json()).result,
    }
  }
  const owner = await binding('alice')
  const viewer = await binding('viewer')
  expect(await owner.list()).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'read_interactive_flow', annotations: { readOnlyHint: true } }),
    expect.objectContaining({ name: 'create_interactive_node', annotations: { readOnlyHint: false } }),
    expect.objectContaining({ name: 'create_production_roll', annotations: { readOnlyHint: false } }),
    expect.objectContaining({ name: 'move_storyboard_shot', annotations: { readOnlyHint: false } }),
    expect.objectContaining({ name: 'move_production_shot', annotations: { readOnlyHint: false } }),
  ]))
  const graph = await viewer.call('read_interactive_flow', {})
  const flowId = graph.structuredContent.flows[0].id as string
  expect(await viewer.call('create_interactive_node', { flowId, name: 'Blocked' })).toMatchObject({ isError: true })
  const result = await owner.call('create_interactive_node', { flowId, name: 'Deck' })
  expect(result).toMatchObject({
    structuredContent: { flowId, nodeId: expect.any(String), sceneId: expect.any(String), media: { kind: 'video' } },
  })
  const { nodeId, sceneId } = result.structuredContent as { nodeId: string; sceneId: string }
  const script = await viewer.call('read_script', { sceneId })
  const [{ episodeId }] = script.structuredContent.episodes as [{ episodeId: string }]
  const createdShots = await owner.call('create_storyboard_shots', {
    episodeId, sceneId, shots: [{ description: 'Ferry approaches' }, { description: 'Deckhand turns' }],
  })
  expect(createdShots).toMatchObject({ structuredContent: { shotIds: [expect.any(String), expect.any(String)] } })
  const [firstShot, secondShot] = createdShots.structuredContent.shotIds as [string, string]
  const moveShot = { shotId: secondShot, targetShotId: firstShot, edge: 'before' }
  expect(await viewer.call('move_storyboard_shot', moveShot)).toMatchObject({ isError: true })
  expect(await owner.call('move_storyboard_shot', { ...moveShot, edge: 'left' })).toMatchObject({ isError: true })
  expect(await owner.call('move_storyboard_shot', moveShot)).toMatchObject({
    structuredContent: { shotId: secondShot, sceneId, moved: true, order: 0 },
  })
  expect(await viewer.call('get_shots_by_scene', { sceneId })).toMatchObject({
    structuredContent: { shots: [{ id: secondShot, order: 0 }, { id: firstShot, order: 1 }] },
  })
  expect(await viewer.call('create_production_roll', { sceneId })).toMatchObject({ isError: true })
  const roll = await owner.call('create_production_roll', { sceneId, name: 'Ferry deck' })
  expect(roll).toMatchObject({ structuredContent: { rollId: expect.any(String), sceneId, name: 'Ferry deck' } })
  expect(await viewer.call('get_production_rolls_by_scene', { sceneId })).toMatchObject({
    structuredContent: { rolls: [{ rollId: roll.structuredContent.rollId, name: 'Ferry deck', shots: [{ text: '' }] }] },
  })
  const rollId = roll.structuredContent.rollId as string
  const createdProductionShots = await owner.call('create_production_shots', {
    rollId,
    shots: [{ description: 'Ferry approaches', durationMs: 3000 }, { description: 'Deckhand turns', durationMs: 2000 }],
  })
  expect(createdProductionShots).toMatchObject({
    structuredContent: { shotIds: [expect.any(String), expect.any(String)] },
  })
  const [firstProductionShot, secondProductionShot] = createdProductionShots.structuredContent.shotIds as [string, string]
  const moveProductionShot = { shotId: secondProductionShot, targetShotId: firstProductionShot, edge: 'before', rollId }
  expect(await viewer.call('move_production_shot', moveProductionShot)).toMatchObject({ isError: true })
  expect(await owner.call('move_production_shot', { ...moveProductionShot, edge: 'left' })).toMatchObject({ isError: true })
  expect(await owner.call('move_production_shot', moveProductionShot)).toMatchObject({
    structuredContent: { shotId: secondProductionShot, rollId, sceneId, moved: true, order: 0 },
  })
  expect(await viewer.call('get_production_rolls_by_scene', { sceneId })).toMatchObject({
    structuredContent: {
      rolls: [{
        rollId,
        shots: [
          { id: secondProductionShot, order: 0 },
          { id: firstProductionShot, order: 1 },
        ],
      }],
    },
  })
  const { assetId } = await storeAsset({ db: system.db, storage: system.storage }, {
    dramaId: projectId, type: 'production_video', mimeType: 'video/mp4', buffer: Buffer.from('video'),
  })
  const { assetId: foreignAssetId } = await storeAsset({ db: system.db, storage: system.storage }, {
    dramaId: 'shared', type: 'production_video', mimeType: 'video/mp4', buffer: Buffer.from('another video'),
  })
  expect(await owner.call('update_interactive_node', {
    ref: { flowId, nodeId }, patch: { media: { kind: 'video', assetId: foreignAssetId } },
  })).toMatchObject({ isError: true })
  const updated = await owner.call('update_interactive_node', {
    ref: { flowId, nodeId }, patch: { media: { kind: 'video', assetId } },
  })
  expect(updated).toMatchObject({ structuredContent: { media: { kind: 'video', assetId } } })
  expect(await viewer.call('read_interactive_flow', { flowId })).toMatchObject({
    structuredContent: { flows: [{ id: flowId, nodes: [{ id: nodeId, media: { kind: 'video', assetId } }] }] },
  })
}, 20_000)

test('MCP requires a purpose-bound grant and enforces session ownership and viewer permissions', async () => {
  const { id: sessionId } = await createSession()
  const scope = { dramaId: 'shared', userId: 'alice', sessionId }
  const path = `${drama}/agent/sessions/${sessionId}/mcp`
  const token = sign('mcp-client', scope)
  expect((await mcpRequest(path, 'tools/list')).status).toBe(401)
  expect((await mcpRequest(path, 'tools/list', {}, sign('app-api', scope))).status).toBe(401)
  expect((await mcpRequest(path, 'tools/list', {}, sign('mcp-client', scope, Date.now() - 3_600_000))).status).toBe(401)
  expect((await mcpRequest(path.replace('/shared/', '/other/'), 'tools/list', {}, token)).status).toBe(403)
  expect((await mcpRequest(path.replace(sessionId, 'other-session'), 'tools/list', {}, token)).status).toBe(403)
  expect((await mcpRequest(path, 'tools/list', {}, sign('mcp-client', { ...scope, userId: 'bob' }))).status).toBe(404)
  expect((await mcpRequest(path, 'tools/list', {}, token, { origin: 'https://external.example' })).status).toBe(403)
  expect((await system.inject({
    url: `${drama}/props`, headers: { [AGENT_DELEGATION_HEADER]: token },
  })).statusCode).toBe(401)
  expect((await system.inject({
    url: `${drama}/agent/sessions/${sessionId}/messages`,
    headers: { [AGENT_DELEGATION_HEADER]: sign('mcp-app-api', scope) },
  })).statusCode).toBe(403)
  const internal = await fetch(`${workerOrigin}/internal/agent/mcp`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: '{}',
  })
  expect(internal.status).toBe(401)

  const { id: viewerSessionId } = await new AgentSessionsStore(system.db).create('shared', 'viewer')
  const viewerPath = `${drama}/agent/sessions/${viewerSessionId}/mcp`
  const viewerToken = sign('mcp-client', { dramaId: 'shared', userId: 'viewer', sessionId: viewerSessionId })
  const read = await mcpRequest(viewerPath, 'tools/call', { name: 'list_props' }, viewerToken)
  expect((await read.json()).result.structuredContent).toMatchObject({ props: expect.any(Array) })
  const write = await mcpRequest(viewerPath, 'tools/call', { name: 'upsert_prop', arguments: { name: 'Blocked' } }, viewerToken)
  expect((await write.json()).result.isError).toBe(true)
  const episode = await mcpRequest(viewerPath, 'tools/call', { name: 'create_episode', arguments: { title: 'Blocked' } }, viewerToken)
  expect((await episode.json()).result.isError).toBe(true)
  const updateEpisode = await mcpRequest(viewerPath, 'tools/call', {
    name: 'update_episode', arguments: { episodeId: 'episode_1', title: 'Blocked' },
  }, viewerToken)
  expect((await updateEpisode.json()).result.isError).toBe(true)
  const deleteEpisode = await mcpRequest(viewerPath, 'tools/call', {
    name: 'delete_episode', arguments: { episodeId: 'episode_1' },
  }, viewerToken)
  expect((await deleteEpisode.json()).result.isError).toBe(true)
  const updateOutline = await mcpRequest(viewerPath, 'tools/call', {
    name: 'update_episode_outline', arguments: { episodeId: 'episode_1', synopsis: 'Blocked' },
  }, viewerToken)
  expect((await updateOutline.json()).result.isError).toBe(true)
  const deleteOutline = await mcpRequest(viewerPath, 'tools/call', {
    name: 'delete_episode_outline', arguments: { episodeId: 'episode_1' },
  }, viewerToken)
  expect((await deleteOutline.json()).result.isError).toBe(true)
})

test('an MCP SDK client shares one automatic refresh across concurrent calls', async () => {
  const { id: sessionId } = await createSession()
  const mcpUrl = new URL(`${drama}/agent/sessions/${sessionId}/mcp`, systemOrigin)
  const issued = await issueMcpCredentials(mcpUrl, async (input, init) => {
    const headers = new Headers(init?.headers)
    headers.set('x-test-user', 'alice')
    return fetch(input, { ...init, headers })
  })
  const rotations: McpCredentials[] = []
  const authorizedFetch = createMcpCredentialFetch({
    mcpUrl,
    credentials: issued,
    onCredentialsChanged: async credentials => { rotations.push(credentials) },
  })
  const client = new Client({ name: 'automatic-refresh-test', version: '1' })
  const transport = new StreamableHTTPClientTransport(mcpUrl, { fetch: authorizedFetch })
  const clock = vi.spyOn(Date, 'now')
  await client.connect(transport)
  try {
    expect(rotations).toHaveLength(0)
    clock.mockReturnValue(issued.accessTokenExpiresAt + 1)
    const [tools, result] = await Promise.all([
      client.listTools(),
      client.callTool({ name: 'list_props' }),
    ])
    expect(tools.tools).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'list_props' })]))
    expect(result).toMatchObject({ structuredContent: { props: expect.any(Array) } })
    expect(rotations).toHaveLength(1)
    expect(rotations[0]?.refreshToken).not.toBe(issued.refreshToken)
    await expect(authorizedFetch(new URL('/api/health', mcpUrl))).rejects.toThrow('configured MCP endpoint')
  } finally {
    clock.mockRestore()
    await client.close()
  }
})

test('an MCP SDK client discovers OAuth, confirms a session, and refreshes before continuing tool calls', async () => {
  const { id: sessionId } = await new AgentSessionsStore(system.db).create('shared', 'viewer')
  const resource = new URL(`${drama}/agent/sessions/${sessionId}/mcp`, publicOrigin)
  const redirectUrl = 'http://127.0.0.1:49152/callback'
  const identity = { 'x-test-user': 'viewer' }
  const sdkFetch: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    expect(url.origin).toBe(publicOrigin)
    return fetch(new URL(url.pathname + url.search, systemOrigin), init)
  }
  let registration: OAuthClientInformationMixed | undefined
  let tokens: OAuthTokens | undefined
  let authorizationUrl: URL | undefined
  let verifier = ''
  const authProvider: OAuthClientProvider = {
    redirectUrl,
    clientMetadata: {
      client_name: 'DreamHorse integration test',
      redirect_uris: [redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_method: 'none',
    },
    state: () => 'sdk-client-state',
    clientInformation: () => registration,
    saveClientInformation: (value) => { registration = value },
    tokens: () => tokens,
    saveTokens: (value) => { tokens = value },
    redirectToAuthorization: (url) => { authorizationUrl = url },
    saveCodeVerifier: (value) => { verifier = value },
    codeVerifier: () => verifier,
  }
  const initial = new StreamableHTTPClientTransport(resource, { authProvider, fetch: sdkFetch })
  const firstClient = new Client({ name: 'oauth-test', version: '1' })
  await expect(firstClient.connect(initial)).rejects.toBeInstanceOf(UnauthorizedError)
  expect(authorizationUrl?.searchParams.get('resource')).toBe(resource.href)

  const approval = await sdkFetch(authorizationUrl!, { headers: identity })
  expect(approval.status).toBe(200)
  const ticket = /name="ticket" value="([^"]+)"/.exec(await approval.text())?.[1]
  expect(ticket).toBeTruthy()
  const confirmation = await sdkFetch(new URL('/oauth/authorize', publicOrigin), {
    method: 'POST', redirect: 'manual', headers: { ...identity, origin: publicOrigin },
    body: new URLSearchParams({ ticket: ticket!, decision: 'allow' }),
  })
  expect(confirmation.status).toBe(303)
  const callback = new URL(confirmation.headers.get('location')!)
  expect(callback.searchParams.get('state')).toBe('sdk-client-state')
  await initial.finishAuth(callback.searchParams.get('code')!)
  const refreshToken = tokens?.refresh_token
  expect(refreshToken).toBeTruthy()

  const client = new Client({ name: 'oauth-test', version: '1' })
  const transport = new StreamableHTTPClientTransport(resource, { authProvider, fetch: sdkFetch })
  await client.connect(transport)
  const clock = vi.spyOn(Date, 'now')
  try {
    expect((await client.listTools()).tools).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'list_props' })]))
    expect(await client.callTool({ name: 'upsert_prop', arguments: { name: 'Blocked OAuth write' } }))
      .toMatchObject({ isError: true })
    clock.mockReturnValue(Date.now() + 16 * 60_000)
    expect(await client.callTool({ name: 'list_props' })).toMatchObject({ structuredContent: { props: expect.any(Array) } })
    expect(tokens?.refresh_token).toBeTruthy()
    expect(tokens?.refresh_token).not.toBe(refreshToken)
  } finally {
    clock.mockRestore()
    await client.close()
  }
})

test('MCP modeling uses a scoped headless host only for active editors', async () => {
  const { id: sessionId } = await createSession()
  const scope = { dramaId: 'shared', userId: 'alice', sessionId }
  const token = await cliMcpToken(sessionId, '--camera-editor')
  const path = `${drama}/agent/sessions/${sessionId}/mcp`
  const list = async (url = path, bearer = token) =>
    (await (await mcpRequest(url, 'tools/list', {}, bearer)).json()).result.tools
  const edit = expect.objectContaining({ name: 'edit_camera_studio_stage', annotations: { readOnlyHint: false } })
  expect(await list()).not.toContainEqual(edit)
  const context = { type: 'inspectContext', sceneId: 'stage', region: 'viewport', mode: 'object',
    tool: null, selectionCount: 0, busy: false, operators: [], topologyOperations: ['bevel'],
    modeling: { version: 1, backend: 'wasm', primitives: ['box'], operations: ['append'],
      modifiers: ['meshEdit'], limits: { bevelSegments: 32 } } }
  const host = vi.fn().mockResolvedValue(context)
  const bind = vi.fn(() => host)
  mcpCamera = bind
  try {
    expect(await list(path, await cliMcpToken(sessionId))).not.toContainEqual(edit)
    const tools = await list()
    expect(tools).toContainEqual(edit)
    expect(tools).toContainEqual(expect.objectContaining({ name: 'inspect_camera_studio_context', annotations: { readOnlyHint: true } }))
    expect(tools.map(({ name }: { name: string }) => name).filter((name: string) => name.includes('camera_studio')).sort())
      .toEqual(['add_camera_studio_camera', 'edit_camera_studio_stage', 'get_camera_studio_action',
        'get_camera_studio_camera_path', 'inspect_camera_studio', 'inspect_camera_studio_context',
        'inspect_camera_studio_model', 'list_camera_studio_resources', 'measure_camera_studio_seat_contact',
        'update_camera_studio_camera', 'validate_camera_studio_pipe'])
    const call = async (name: string, args: object) =>
      (await (await mcpRequest(path, 'tools/call', { name, arguments: args }, token)).json()).result
    expect(await call('inspect_camera_studio_context', { sceneId: 'stage' })).toMatchObject({ structuredContent: context })
    expect(host.mock.calls[0]?.[0]).toEqual({ type: 'inspectContext', sceneId: 'stage' })
    expect(bind).toHaveBeenLastCalledWith(scope, expect.objectContaining({ aborted: true }))
    const operation = { type: 'editTopology', objectId: 'model:Table', expectedGeneration: 2,
      expectedInputHash: 'hash', ops: [{ op: 'bevel', edges: [2, 4], amount: 0.1, segments: 4, profile: 0.5 }] }
    const input = { sceneId: 'stage', expectedRevision: 5, operation }
    host.mockResolvedValueOnce({ type: 'editStage', sceneId: 'stage', revision: 6, operation: { ...operation,
      generation: 3, inputHash: 'changed', stats: { vertices: 16, edges: 24, faces: 10, triangles: 28 } } })
    expect(await call('edit_camera_studio_stage', input)).toMatchObject({ structuredContent: { revision: 6, operation: { generation: 3 } } })
    expect(await call('edit_camera_studio_stage', { ...input, operation: { ...operation, expectedGeneration: undefined } }))
      .toMatchObject({ isError: true })
    expect(host).toHaveBeenCalledTimes(2)
    const viewer = await new AgentSessionsStore(system.db).create('shared', 'viewer')
    const viewerToken = sign('mcp-client', { ...scope, userId: 'viewer', sessionId: viewer.id, scopes: ['drama:write'] })
    expect(await list(path.replace(sessionId, viewer.id), viewerToken)).not.toContainEqual(edit)
    const readOnly = sign('mcp-client', { ...scope, scopes: ['drama:read'] })
    expect(await list(path, readOnly)).not.toContainEqual(edit)
    // Unknown tools must stay unavailable even when clients skip discovery.
    for (const [url, bearer] of [[path, readOnly], [path.replace(sessionId, viewer.id), viewerToken]] as const) {
      const response = await mcpRequest(url, 'tools/call', { name: 'edit_camera_studio_stage', arguments: input }, bearer)
      expect((await response.json()).error.code).toBe(-32602)
    }
    expect(host).toHaveBeenCalledTimes(2)
    const forged = sign('mcp-client', { ...scope, mcpCameraEditor: true })
    expect((await mcpRequest(path, 'tools/list', {}, forged)).status).toBe(401)
    for (const [service, api] of [[[], ['drama:write']], [['drama:write'], []]] as const) {
      const response = await worker.inject({
        method: 'POST', url: '/internal/agent/mcp',
        headers: {
          [AGENT_DELEGATION_HEADER]: sign('mcp', { ...scope, mcpCameraEditor: true, scopes: [...service] }),
          [AGENT_API_DELEGATION_HEADER]: sign('mcp-app-api', { ...scope, scopes: [...api] }),
        },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      })
      expect(response.statusCode).toBe(401)
    }
    expect(bind).toHaveBeenCalledTimes(4)
  } finally {
    mcpCamera = undefined
  }
})
