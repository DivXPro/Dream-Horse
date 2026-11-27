import { createPublicKey } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildAgentService } from '@dreamloom/agent-service/runtime'
import { afterEach, expect, test, vi } from 'vitest'
import type { AgentProcessSetup } from '../src/agent-process.js'
import { startDesktopRuntime, type DesktopRuntime } from '../src/runtime.js'

const fallbackKey = 'fallback-opencode-key'
const imageVideoKey = 'other-ark-key'
const customId = 'custom-51515151-5151-4151-8151-515151515151'
const settingsUrl = '/api/settings/providers'
const workerRequests: { url: string; headers: unknown; body: unknown }[] = []
let directory: string | undefined
let desktop: DesktopRuntime | undefined

class UtilityAgent extends EventEmitter {
  private service?: ReturnType<typeof buildAgentService>
  ready?: Promise<void>
  setup?: AgentProcessSetup

  constructor(readonly env: Record<string, string>) {
    super()
    queueMicrotask(() => this.emit('spawn'))
  }

  postMessage(setup: AgentProcessSetup) {
    this.setup = setup
    this.ready = this.start(setup)
  }

  kill() {
    void this.exit(0)
    return true
  }

  async exit(code: number) {
    await this.ready
    await this.service?.close()
    this.emit('exit', code)
  }

  private async start(setup: AgentProcessSetup) {
    this.service = buildAgentService({
      systemOrigin: () => new URL(setup.systemOrigin),
      delegationPublicKey: createPublicKey(setup.delegationPublicKey),
      providers: 'system',
    })
    this.service.addHook('preHandler', async (request) => {
      workerRequests.push({ url: request.url, headers: request.headers, body: request.body })
    })
    const origin = await this.service.listen({ host: '127.0.0.1', port: 0 })
    this.emit('message', { port: Number(new URL(origin).port) })
  }
}

async function startDesktop() {
  directory = await mkdtemp(join(tmpdir(), 'dreamloom-desktop-model-settings-'))
  const webDistDir = join(directory, 'web')
  await mkdir(webDistDir)
  const children: UtilityAgent[] = []
  const runtime = await startDesktopRuntime({
    userDataDir: join(directory, 'data'),
    resourcesDir: fileURLToPath(new URL('../../server', import.meta.url)),
    webDistDir,
    env: {
      AGENT_LLM_DEFAULT_PROVIDER: 'opencode-go',
      OPENCODE_GO_API_KEY: fallbackKey,
      OPENCODE_GO_BASE_URL: 'https://fallback.example/v1',
      AGENT_OPENCODE_GO_MODEL: 'fallback-model',
      OPENAI_API_KEY: undefined,
      AGENT_OPENAI_BASE_URL: undefined,
      AGENT_OPENAI_MODEL: undefined,
      DEEPSEEK_API_KEY: undefined,
      ANTHROPIC_API_KEY: undefined,
      KIMI_API_KEY: undefined,
      KIMI_CODE_API_KEY: undefined,
      MOONSHOT_API_KEY: undefined,
      MAGPIE_ENABLED: '0',
      ARK_API_KEY: imageVideoKey,
      AGENT_DELEGATION_PRIVATE_KEY_FILE: '/private/signer.pem',
      OCR_AUTO_INSTALL: '0',
      AGENT_ATTACHMENT_MAX_PER_MESSAGE: '3',
    },
    forkAgent: (env) => {
      const child = new UtilityAgent(env)
      children.push(child)
      return child
    },
  })
  desktop = runtime
  await children[0]?.ready
  const normalFetch = globalThis.fetch
  function request(path: string, method = 'GET', body?: unknown) {
    return normalFetch(`${runtime.origin}${path}`, {
      method,
      headers: {
        'x-dreamloom-local-token': runtime.token,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  }
  const result = await request('/api/dramas', 'POST', { name: 'Model settings', medium: 'film' })
  expect(result.status).toBe(201)
  const { id } = await result.json()
  return { request, agentUrl: `/api/dramas/${id}/agent`, children, runtime }
}

function interceptUpstream() {
  const normalFetch = globalThis.fetch
  const modelRequests: { host: string; model: string; key: string | null; session: string | null }[] = []
  vi.stubGlobal('fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const { hostname: host, pathname } = new URL(String(input))
    if (!host.endsWith('.example')) return normalFetch(input, init)
    expect(pathname).toBe('/v1/chat/completions')
    const { model, stream } = JSON.parse(String(init?.body))
    const headers = new Headers(init?.headers)
    modelRequests.push({ host, model, key: headers.get('authorization'), session: headers.get('x-opencode-session') })
    if (!stream) {
      return Promise.resolve(Response.json({
        id: 'title', object: 'chat.completion', created: 1, model,
        choices: [{ index: 0, message: { role: 'assistant', content: `${model} title` }, finish_reason: 'stop' }],
      }))
    }
    const chunks = [
      { id: 'chat', choices: [{ index: 0, delta: { content: `${model} reply` }, finish_reason: null }] },
      { id: 'chat', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
    ].map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')
    return Promise.resolve(new Response(`${chunks}data: [DONE]\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    }))
  })
  return modelRequests
}

afterEach(async () => {
  try {
    await desktop?.close()
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true })
    workerRequests.length = 0
    vi.unstubAllGlobals()
  }
})

test('applies saved provider edits to the next turn and title across worker replacement and provider removal', async () => {
  const { request, agentUrl, children, runtime } = await startDesktop()
  const modelRequests = interceptUpstream()
  async function save(agentLlm: unknown) {
    const response = await request(settingsUrl, 'PUT', { agentLlm })
    expect(response.status).toBe(200)
    return response.text()
  }
  async function chat(sessionId: string, id: string) {
    return request(`${agentUrl}/chat`, 'POST', {
      sessionId,
      messages: [{ id, role: 'user', parts: [{ type: 'text', text: 'Continue the scene' }] }],
      builtinProvider: {
        id: 'openai', apiKey: 'client-supplied-key', baseUrl: 'https://client.example/v1', model: 'client-model',
      },
    })
  }

  const original = await request(`${agentUrl}/sessions`, 'POST')
  expect(original.status).toBe(200)
  const { session } = await original.json()
  expect(session).toMatchObject({ provider: 'opencode-go', model: 'fallback-model' })
  const initial = await chat(session.id, 'initial')
  expect(initial.status).toBe(200)
  expect(await initial.text()).toContain('fallback-model reply')

  expect(await save({
    defaultProvider: 'openai',
    providers: { openai: { apiKey: 'first-chat-key', baseUrl: 'https://first.example/v1', model: 'first-model' } },
  })).not.toContain('first-chat-key')
  const first = await chat(session.id, 'first')
  expect(first.status).toBe(200)
  expect(await first.text()).toContain('first-model reply')
  const catalog = await request(`${agentUrl}/providers`)
  expect(catalog.status).toBe(200)
  const catalogBody = await catalog.text()
  expect(catalogBody).not.toContain('first-chat-key')
  expect(JSON.parse(catalogBody)).toMatchObject({
    defaultProvider: 'openai',
    providers: expect.arrayContaining([expect.objectContaining({
      id: 'openai', capabilities: { models: ['first-model'], toolCalling: true, nativeFileMediaTypes: expect.arrayContaining(['image/png']) },
    })]),
  })
  const created = await request(`${agentUrl}/sessions`, 'POST')
  expect((await created.json()).session).toMatchObject({ provider: 'openai', model: 'first-model' })

  await save({ providers: { openai: { apiKey: 'updated-chat-key', baseUrl: 'https://updated.example/v1', model: 'updated-model' } } })
  const updated = await chat(session.id, 'updated')
  expect(updated.status).toBe(200)
  expect(await updated.text()).toContain('updated-model reply')
  await children[0]!.exit(1)
  expect(await (await request(`${agentUrl}/providers`)).json()).toMatchObject({ defaultProvider: 'openai' })
  await vi.waitFor(() => expect(children).toHaveLength(2), { timeout: 2_000 })
  await children[1]!.ready
  const restarted = await chat(session.id, 'restarted')
  expect(restarted.status).toBe(200)
  expect(await restarted.text()).toContain('updated-model reply')
  const title = await request(`${agentUrl}/sessions/${session.id}/title`, 'POST')
  expect((await title.json()).session).toMatchObject({ title: 'updated-model title', provider: 'opencode-go', model: 'fallback-model' })

  await save({
    defaultProvider: customId,
    providers: { [customId]: {
      added: true, label: 'Custom proxy', protocol: 'openai',
      apiKey: 'custom-chat-key', baseUrl: 'https://custom.example/v1', model: 'custom-model',
    } },
  })
  const custom = await chat(session.id, 'custom')
  expect(custom.status).toBe(200)
  expect(await custom.text()).toContain('custom-model reply')

  await save({ providers: { [customId]: { added: false }, openai: { added: false } } })
  expect(await (await request(`${agentUrl}/providers`)).json()).toMatchObject({
    defaultProvider: 'opencode-go',
    providers: [expect.objectContaining({ id: 'opencode-go' })],
  })
  const fallback = await chat(session.id, 'fallback')
  expect(fallback.status).toBe(200)
  expect(await fallback.text()).toContain('fallback-model reply')
  await save({ providers: { 'opencode-go': { added: false } } })
  const unconfigured = await chat(session.id, 'unconfigured')
  expect(unconfigured.status).toBe(400)
  expect(await unconfigured.json()).toMatchObject({ error: { code: 'PROVIDER_NOT_CONFIGURED' } })

  const fallbackSession = expect.stringMatching(/^ses_/)
  expect(modelRequests).toEqual([
    { host: 'fallback.example', model: 'fallback-model', key: `Bearer ${fallbackKey}`, session: fallbackSession },
    { host: 'first.example', model: 'first-model', key: 'Bearer first-chat-key', session: null },
    { host: 'updated.example', model: 'updated-model', key: 'Bearer updated-chat-key', session: null },
    { host: 'updated.example', model: 'updated-model', key: 'Bearer updated-chat-key', session: null },
    { host: 'updated.example', model: 'updated-model', key: 'Bearer updated-chat-key', session: null },
    { host: 'custom.example', model: 'custom-model', key: 'Bearer custom-chat-key', session: null },
    { host: 'fallback.example', model: 'fallback-model', key: `Bearer ${fallbackKey}`, session: fallbackSession },
  ])
  expect(modelRequests.at(-1)?.session).toBe(modelRequests[0]?.session)
  for (const request of workerRequests) {
    expect(request.url).toMatch(/^\/internal\/agent\/(chat|title)$/)
    expect(request.headers).not.toHaveProperty('x-dreamloom-local-token')
    const payload = JSON.stringify(request.body) ?? ''
    expect(payload).not.toContain(imageVideoKey)
    expect(payload).not.toContain('client-supplied-key')
    expect(payload).not.toContain(runtime.token)
    if (payload.includes('updated-chat-key') || payload.includes('custom-chat-key') || payload.includes('first-chat-key')) {
      expect(payload).not.toContain(fallbackKey)
    }
  }
})

test('uses a nondefault provider selected in a desktop chat session until it is removed', async () => {
  const { request, agentUrl } = await startDesktop()
  const modelRequests = interceptUpstream()
  const saved = await request(settingsUrl, 'PUT', { agentLlm: {
    providers: { openai: { apiKey: 'selected-key', baseUrl: 'https://selected.example/v1', model: 'selected-model' } },
  } })
  expect(saved.status).toBe(200)
  const created = await request(`${agentUrl}/sessions`, 'POST', {
    modelSelection: { provider: 'openai', model: 'selected-model' },
  })
  expect(created.status).toBe(200)
  const { session } = await created.json()
  const chat = (id: string) => request(`${agentUrl}/chat`, 'POST', {
    sessionId: session.id,
    messages: [{ id, role: 'user', parts: [{ type: 'text', text: 'Continue the scene' }] }],
  })
  const response = await chat('selected-turn')
  expect(response.status).toBe(200)
  expect(await response.text()).toContain('selected-model reply')

  const removed = await request(settingsUrl, 'PUT', { agentLlm: { providers: { openai: { added: false } } } })
  expect(removed.status).toBe(200)
  const unavailable = await chat('unavailable-turn')
  expect(unavailable.status).toBe(400)
  expect(await unavailable.json()).toMatchObject({ error: { code: 'AGENT_MODEL_UNAVAILABLE' } })
  expect(modelRequests).toEqual([
    { host: 'selected.example', model: 'selected-model', key: 'Bearer selected-key', session: null },
  ])
})

test('starts the Agent utility process with OCR and attachment options and keeps store credentials at the host', async () => {
  const { children, runtime } = await startDesktop()
  const [child] = children
  expect(child?.env).toMatchObject({ OCR_AUTO_INSTALL: '0', AGENT_ATTACHMENT_MAX_PER_MESSAGE: '3' })
  expect(child?.env).not.toHaveProperty('OPENCODE_GO_API_KEY')
  expect(child?.env).not.toHaveProperty('ARK_API_KEY')
  expect(child?.env).not.toHaveProperty('AGENT_DELEGATION_PRIVATE_KEY_FILE')
  expect(child?.setup).toEqual({
    systemOrigin: runtime.origin,
    dataDir: expect.any(String),
    skillsDir: expect.any(String),
    delegationPublicKey: expect.stringContaining('BEGIN PUBLIC KEY'),
  })
})
