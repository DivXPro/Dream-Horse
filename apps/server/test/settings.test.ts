import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { generateText } from 'ai'
import { buildServer } from '../src/server.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { createImageGenProvidersFromEnv } from '../src/imagegen/index.js'
import { createVideoGenProvidersFromEnv } from '../src/videogen/index.js'
import { createAgentLlmProvidersFromEnv } from '@dreamloom/agent-runtime'
import { providerSettings, sets } from '../src/db/schema.js'
import { decryptSettings, encryptSettings } from '../src/settings/crypto.js'
import { storeAsset } from '../src/storage/assets.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const KEY = Buffer.alloc(32, 7)
const dirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dreamloom-settings-'))
  dirs.push(dir)
  return dir
}

function env(extra: Record<string, string> = {}): Record<string, string> {
  return {
    OPENAI_API_KEY: 'env-openai-key',
    IMAGE_GEN_DEFAULT_PROVIDER: 'openai',
    ...extra,
  }
}

async function makeApp(
  options: { dbPath?: string; env?: Record<string, string>; dir?: string } = {},
) {
  const dir = options.dir ?? tempDir()
  const providerEnv = options.env ?? env()
  return buildServer({
    dbPath: options.dbPath ?? ':memory:',
    assetStorage: createLocalObjectStorage(dir),
    providerEnv,
    providerSettingsKey: KEY,
    imageGen: createImageGenProvidersFromEnv(providerEnv),
    videoGen: createVideoGenProvidersFromEnv(providerEnv),
    agentLlm: createAgentLlmProvidersFromEnv(providerEnv),
  })
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('custom provider probes', () => {
  const url = '/api/settings/providers/custom/probe'
  const providerId = 'custom-4e827889-e987-4235-a351-059852ccd180'

  test('lists OpenAI-compatible models using draft credentials without saving the configuration', async () => {
    const app = await makeApp({ env: {} })
    const upstream = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ data: [
      { id: 'chat-one' }, { id: 'chat-two', name: 'Chat Two' }, { id: 'chat-one' }, { id: false },
    ] }))
    vi.stubGlobal('fetch', upstream)
    try {
      const result = await app.inject({ method: 'POST', url, payload: {
        action: 'models', protocol: 'openai', baseUrl: 'https://proxy.example/openai/v1/', apiKey: 'draft-openai-key',
      } })
      expect(result.statusCode).toBe(200)
      expect(result.headers['cache-control']).toBe('no-store')
      expect(result.json()).toEqual({ status: 'ready', models: [
        { id: 'chat-one', name: 'chat-one' }, { id: 'chat-two', name: 'Chat Two' },
      ] })
      expect(upstream).toHaveBeenCalledTimes(1)
      expect(upstream).toHaveBeenCalledWith('https://proxy.example/openai/v1/models', expect.objectContaining({
        method: 'GET', redirect: 'error',
      }))
      expect(new Headers(upstream.mock.calls[0]?.[1]?.headers).get('authorization')).toBe('Bearer draft-openai-key')
      expect(result.body).not.toContain('draft-openai-key')
      expect(await app.db.select().from(providerSettings)).toEqual([])
    } finally {
      vi.unstubAllGlobals()
      await app.close()
    }
  })

  test('follows OpenAI-compatible cursors past five pages and reads alternate catalog formats', async () => {
    const app = await makeApp({ env: {} })
    const upstream = vi.fn(async (target: string) => {
      const cursor = new URL(target).searchParams.get('after_id')
      const page = cursor ? Number(cursor.split('-')[1]) + 1 : 1
      if (page === 7) return Response.json([{ id: 'model-7', display_name: 'Seventh' }])
      return Response.json({ models: [{ name: `model-${page}` }], has_more: true, last_id: `model-${page}` })
    })
    vi.stubGlobal('fetch', upstream)
    try {
      const result = await app.inject({ method: 'POST', url, payload: {
        action: 'models', protocol: 'openai', baseUrl: 'https://proxy.example/v1', apiKey: 'draft-key',
      } })
      expect(result.json()).toEqual({ status: 'ready', models: [
        ...Array.from({ length: 6 }, (_, i) => ({ id: `model-${i + 1}`, name: `model-${i + 1}` })),
        { id: 'model-7', name: 'Seventh' },
      ] })
      expect(upstream).toHaveBeenCalledTimes(7)
    } finally {
      vi.unstubAllGlobals()
      await app.close()
    }
  })

  test('tries the versioned catalog for a bare gateway and flags broken pagination', async () => {
    const app = await makeApp({ env: {} })
    const upstream = vi.fn(async (target: string) => {
      if (target === 'https://proxy.example/models') return new Response(null, { status: 404 })
      return Response.json({ data: [{ id: 'first' }], has_more: true, last_id: 'first' })
    })
    vi.stubGlobal('fetch', upstream)
    try {
      const result = await app.inject({ method: 'POST', url, payload: {
        action: 'models', protocol: 'openai', baseUrl: 'https://proxy.example', apiKey: 'draft-key',
      } })
      expect(result.json()).toEqual({ status: 'incomplete' })
      expect(upstream.mock.calls.map(([target]) => target)).toEqual([
        'https://proxy.example/models',
        'https://proxy.example/v1/models',
        'https://proxy.example/v1/models?after_id=first&limit=100',
      ])
    } finally {
      vi.unstubAllGlobals()
      await app.close()
    }
  })

  test('discovers Anthropic models using pagination and tests the first model in the absence of a model ID', async () => {
    const app = await makeApp({ env: {} })
    const upstream = vi.fn(async (target: string, _init?: RequestInit) => {
      const request = new URL(target)
      if (request.pathname.endsWith('/messages')) {
        return Response.json({ type: 'message', content: [{ type: 'text', text: 'OK' }] })
      }
      if (request.searchParams.get('after_id') === 'claude-one') {
        return Response.json({ data: [{ id: 'claude-two', display_name: 'Claude Two' }], has_more: false })
      }
      return Response.json({ data: [{ id: 'claude-one', display_name: 'Claude One' }], has_more: true, last_id: 'claude-one' })
    })
    vi.stubGlobal('fetch', upstream)
    try {
      const result = await app.inject({ method: 'POST', url, payload: {
        action: 'test', protocol: 'anthropic', baseUrl: 'https://proxy.example/claude/', apiKey: 'draft-anthropic-key',
      } })
      expect(result.statusCode).toBe(200)
      expect(result.json()).toEqual({ status: 'ready', model: 'claude-one', models: [
        { id: 'claude-one', name: 'Claude One' }, { id: 'claude-two', name: 'Claude Two' },
      ] })
      expect(upstream.mock.calls.map(([target, init]) => [target, init?.method])).toEqual([
        ['https://proxy.example/claude/v1/models', 'GET'],
        ['https://proxy.example/claude/v1/models?after_id=claude-one&limit=100', 'GET'],
        ['https://proxy.example/claude/v1/messages', 'POST'],
      ])
      for (const [, init] of upstream.mock.calls) {
        const headers = new Headers(init?.headers)
        expect(headers.get('x-api-key')).toBe('draft-anthropic-key')
        expect(headers.get('anthropic-version')).toBe('2023-06-01')
        expect(init?.redirect).toBe('error')
      }
      expect(JSON.parse(String(upstream.mock.calls[2]?.[1]?.body))).toMatchObject({ model: 'claude-one', max_tokens: 16 })

      upstream
        .mockResolvedValueOnce(Response.json({ data: [{ id: 'unavailable' }, { id: 'claude-two' }] }))
        .mockResolvedValueOnce(new Response(null, { status: 404 }))
      const failedTest = await app.inject({ method: 'POST', url, payload: {
        action: 'test', protocol: 'anthropic', baseUrl: 'https://proxy.example/claude', apiKey: 'draft-anthropic-key',
      } })
      expect(failedTest.json()).toEqual({ status: 'error', models: [
        { id: 'unavailable', name: 'unavailable' }, { id: 'claude-two', name: 'claude-two' },
      ] })
      expect(await app.db.select().from(providerSettings)).toEqual([])
    } finally {
      vi.unstubAllGlobals()
      await app.close()
    }
  })

  test('tests a manual model without a catalog and distinguishes catalog and connection errors', async () => {
    const app = await makeApp({ env: {} })
    const upstream = vi.fn(async (target: string, init?: RequestInit) => {
      if (new Headers(init?.headers).get('authorization') === 'Bearer rejected-key') {
        return new Response('rejected-key must not leak in the response', { status: 401 })
      }
      if (target.endsWith('/models')) return new Response(null, { status: 404 })
      return Response.json({ choices: [{ message: { content: 'OK' } }] })
    })
    vi.stubGlobal('fetch', upstream)
    try {
      const draft = { protocol: 'openai', baseUrl: 'https://proxy.example/v1', apiKey: 'draft-key' }
      const result = await app.inject({ method: 'POST', url, payload: { ...draft, action: 'test', model: 'unlisted-model' } })
      expect(result.json()).toEqual({ status: 'ready', model: 'unlisted-model' })
      expect(upstream).toHaveBeenCalledTimes(1)
      expect(upstream.mock.calls[0]?.[0]).toBe('https://proxy.example/v1/chat/completions')
      expect((await app.inject({ method: 'POST', url, payload: { ...draft, action: 'models' } })).json())
        .toEqual({ status: 'unsupported' })
      expect((await app.inject({ method: 'POST', url, payload: { ...draft, action: 'test' } })).json())
        .toEqual({ status: 'needsModel' })

      const unauthorized = await app.inject({ method: 'POST', url, payload: { ...draft, action: 'models', apiKey: 'rejected-key' } })
      expect(unauthorized.json()).toEqual({ status: 'unauthorized' })
      expect(unauthorized.body).not.toContain('rejected-key')
      upstream.mockRejectedValueOnce(new Error('private upstream error'))
      const unreachable = await app.inject({ method: 'POST', url, payload: { ...draft, action: 'models' } })
      expect(unreachable.json()).toEqual({ status: 'unreachable' })
    } finally {
      vi.unstubAllGlobals()
      await app.close()
    }
  })

  test('reuses a saved key only for its matching protocol and normalized Base URL', async () => {
    const app = await makeApp({ env: {} })
    const upstream = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ data: [{ id: 'claude-one' }] }))
    vi.stubGlobal('fetch', upstream)
    try {
      const saved = await app.inject({ method: 'PUT', url: '/api/settings/providers', payload: {
        agentLlm: { providers: { [providerId]: {
          added: true, label: 'Local Anthropic', protocol: 'anthropic', baseUrl: 'http://localhost:8000/api/v1/',
          model: 'claude-one', apiKey: 'saved-anthropic-key',
        } } },
      } })
      expect(saved.statusCode).toBe(200)
      const draft = { action: 'models', protocol: 'anthropic', baseUrl: 'http://localhost:8000/api', providerId }
      const reused = await app.inject({ method: 'POST', url, payload: draft })
      expect(reused.json()).toMatchObject({ status: 'ready' })
      expect(reused.body).not.toContain('saved-anthropic-key')
      expect(new Headers(upstream.mock.calls[0]?.[1]?.headers).get('x-api-key')).toBe('saved-anthropic-key')
      for (const edit of [{ baseUrl: 'http://localhost:8000/other' }, { baseUrl: 'https://new.example/api' }, { protocol: 'openai' }]) {
        const rejected = await app.inject({ method: 'POST', url, payload: { ...draft, ...edit } })
        expect(rejected.json()).toEqual({ status: 'keyRequired' })
      }
      expect(upstream).toHaveBeenCalledTimes(1)
      const changed = await app.inject({ method: 'POST', url, payload: { ...draft, baseUrl: 'https://new.example/api', apiKey: 'new-key' } })
      expect(changed.json()).toMatchObject({ status: 'ready' })
      expect(new Headers(upstream.mock.calls[1]?.[1]?.headers).get('x-api-key')).toBe('new-key')
      expect((await app.inject({ method: 'POST', url, payload: { ...draft, apiKey: '••••••••••••' } })).statusCode).toBe(400)
      expect((await app.inject({ method: 'POST', url, payload: { ...draft, baseUrl: 'https://user:pass@proxy.example/v1' } })).statusCode).toBe(400)
      expect(upstream).toHaveBeenCalledTimes(2)
      expect(await app.db.select().from(providerSettings)).toHaveLength(1)
    } finally {
      vi.unstubAllGlobals()
      await app.close()
    }
  })
})

describe('built-in Agent provider catalogs', () => {
  test.each([
    ['kimi', 'KIMI_CODE_API_KEY', 'https://api.kimi.com/coding/v1/models', 'authorization', 'Bearer catalog-key'],
    ['deepseek', 'DEEPSEEK_API_KEY', 'https://api.deepseek.com/v1/models', 'authorization', 'Bearer catalog-key'],
    ['openai', 'OPENAI_API_KEY', 'https://api.openai.com/v1/models', 'authorization', 'Bearer catalog-key'],
    ['anthropic', 'ANTHROPIC_API_KEY', 'https://api.anthropic.com/v1/models', 'x-api-key', 'catalog-key'],
    ['opencode-go', 'OPENCODE_GO_API_KEY', 'https://opencode.ai/inference/go/v1/models', 'authorization', 'Bearer catalog-key'],
  ])('lists %s models with its configured credential and provider endpoint', async (id, keyName, endpoint, header, auth) => {
    const app = await makeApp({ env: { [keyName]: 'catalog-key' } })
    const upstream = vi.fn(async (_target: string, _init?: RequestInit) => Response.json({ data: [{ id: 'chat-model' }] }))
    vi.stubGlobal('fetch', upstream)
    try {
      const settings = await app.inject({ url: '/api/settings/providers' })
      const provider = settings.json().modules.agentLlm.providers.find((entry: { id: string }) => entry.id === id)
      expect(provider.modelCatalog).toBe(true)
      const url = `/api/settings/providers/agent-llm/${id}/catalog`
      const request = (payload: object) => app.inject({ method: 'POST', url, payload })
      const result = await request({ baseUrl: provider.baseUrl })
      expect(result.json()).toEqual({ status: 'ready', models: [{ id: 'chat-model', name: 'chat-model' }] })
      expect(upstream.mock.calls[0]?.[0]).toBe(endpoint)
      expect(new Headers(upstream.mock.calls[0]?.[1]?.headers).get(header)).toBe(auth)
      expect((await request({ baseUrl: 'https://other.example/v1' })).json()).toEqual({ status: 'keyRequired' })
      expect(upstream).toHaveBeenCalledTimes(1)
      expect((await request({ baseUrl: 'https://other.example/v1', apiKey: 'draft-key' })).json()).toMatchObject({ status: 'ready' })
      expect(upstream.mock.calls[1]?.[0]).toBe('https://other.example/v1/models')
      expect(await app.db.select().from(providerSettings)).toEqual([])
    } finally {
      vi.unstubAllGlobals()
      await app.close()
    }
  })
})

describe('provider settings', () => {
  test('exposes Google across all three modules and applies model controls independently', async () => {
    const app = await makeApp({ env: env({ GEMINI_API_KEY: 'gemini-test-key' }) })
    try {
      const dramaId = 'google-model-settings'
      const settingsUrl = '/api/settings/providers'
      const videoUrl = `/api/dramas/${dramaId}/video-gen`
      await registerTestDramas(app, [dramaId])
      const settings = await app.inject(settingsUrl)
      expect(settings.body).not.toContain('gemini-test-key')
      expect(settings.json().modules.imageGen.providers).toContainEqual(expect.objectContaining({
        id: 'imagen', keySource: 'env', model: 'gemini-nano-banana-2.1',
        models: expect.arrayContaining([expect.objectContaining({ id: 'gemini-3-pro-image', enabled: true })]),
      }))
      expect((await app.inject(`${videoUrl}/providers`)).json().providers).toContainEqual(expect.objectContaining({
        id: 'veo', defaultModel: 'gemini-omni-1.2-flash',
        modelAliases: expect.objectContaining({ 'veo-3.1-generate-preview': 'gemini-omni-1.2-flash' }),
      }))
      const frame = await storeAsset(app, {
        dramaId, type: 'storyboard_shot', buffer: Buffer.from('frame'), mimeType: 'image/png',
      })
      const preflight = await app.inject({
        method: 'POST', url: `${videoUrl}/preflight`,
        payload: {
          provider: 'veo', model: 'veo-3.1-generate-preview', prompt: 'Seaside', durationSec: 5,
          mode: 'image_to_video', firstFrameAssetId: frame.assetId,
        },
      })
      expect(preflight.statusCode, preflight.body).toBe(200)
      const updated = await app.inject({
        method: 'PUT', url: settingsUrl,
        payload: {
          agentLlm: { providers: { google: { disabledModels: ['gemini-4-neon'] } } },
          videoGen: { providers: { veo: { enabled: false } } },
        },
      })
      expect(updated.statusCode, updated.body).toBe(200)
      expect(updated.json().modules.agentLlm.providers).toContainEqual(expect.objectContaining({
        id: 'google', model: 'gemini-4-carbon', models: [
          { id: 'gemini-4-neon', label: 'Gemini 4 Neon', enabled: false },
          { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', enabled: true },
          { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', enabled: true },
        ],
      }))
      expect(app.agentLlm.providers.get('google')?.capabilities.models).toEqual(['gemini-4-carbon', 'gemini-4-hydrogen'])
      expect(app.imageGen.providers.has('imagen')).toBe(true)
      expect(app.videoGen.providers.has('veo')).toBe(false)
    } finally {
      await app.close()
    }
  })

  test('advertises the registered and enabled language models in Chat in default order', async () => {
    const directory = tempDir()
    const options = { dir: directory, dbPath: join(directory, 'app.db'), env: env({ AGENT_OPENAI_MODEL: 'chat-one' }) }
    const settingsUrl = '/api/settings/providers'
    const dramaId = 'language-model-settings'
    const providersUrl = `/api/dramas/${dramaId}/agent/providers`
    const first = await makeApp(options)
    try {
      await registerTestDramas(first, [dramaId])
      const enabled = await first.inject({
        method: 'PUT',
        url: settingsUrl,
        payload: { agentLlm: { defaultProvider: 'openai', providers: {
          openai: { model: 'chat-two', modelIds: ['chat-one', 'chat-two', 'chat-three'], disabledModels: ['chat-three'] },
        } } },
      })
      expect(enabled.statusCode).toBe(200)
      expect(enabled.json().modules.agentLlm.providers).toContainEqual(expect.objectContaining({
        id: 'openai', model: 'chat-two', models: [
          { id: 'chat-one', label: 'chat-one', enabled: true },
          { id: 'chat-two', label: 'chat-two', enabled: true },
          { id: 'chat-three', label: 'chat-three', enabled: false },
        ],
      }))
      expect((await first.inject(providersUrl)).json().providers).toContainEqual(expect.objectContaining({
        id: 'openai', capabilities: expect.objectContaining({ models: ['chat-two', 'chat-one'] }),
      }))

      const disabled = await first.inject({
        method: 'PUT', url: settingsUrl,
        payload: { agentLlm: { providers: { openai: { disabledModels: ['chat-two', 'chat-three'] } } } },
      })
      expect(disabled.statusCode).toBe(200)
      expect((await first.inject(providersUrl)).json().providers).toContainEqual(expect.objectContaining({
        id: 'openai', capabilities: expect.objectContaining({ models: ['chat-one'] }),
      }))
      const unavailable = await first.inject({
        method: 'POST', url: `/api/dramas/${dramaId}/agent/sessions`,
        payload: { modelSelection: { provider: 'openai', model: 'chat-two' } },
      })
      expect(unavailable.json().error.code).toBe('AGENT_MODEL_UNAVAILABLE')
    } finally {
      await first.close()
    }

    const restored = await makeApp(options)
    try {
      expect((await restored.inject(providersUrl)).json().providers).toContainEqual(expect.objectContaining({
        id: 'openai', capabilities: expect.objectContaining({ models: ['chat-one'] }),
      }))
    } finally {
      await restored.close()
    }
  })

  test('groups supported multimedia models by supplier and excludes disabled video models from new requests', async () => {
    const app = await makeApp({ env: env({ KLING_API_KEY: 'kling-key', VIDEO_GEN_DEFAULT_PROVIDER: 'kling-video' }) })
    try {
      const dramaId = 'media-model-settings'
      const settingsUrl = '/api/settings/providers'
      const videoUrl = `/api/dramas/${dramaId}/video-gen`
      await registerTestDramas(app, [dramaId])
      const modules = (await app.inject(settingsUrl)).json().modules
      const image = modules.imageGen.providers.find((provider: { id: string }) => provider.id === 'kling')
      const video = modules.videoGen.providers.find((provider: { id: string }) => provider.id === 'kling-video')
      expect(image.supplier).toEqual({ id: 'kling', label: 'Kling' })
      expect(video.supplier).toEqual(image.supplier)
      expect(video.models.map(({ id }: { id: string }) => id)).toEqual(['kling-4.0-flash', 'kling-4.0', 'kling-4.5-preview'])

      const saved = await app.inject({
        method: 'PUT', url: settingsUrl,
        payload: { videoGen: { providers: { 'kling-video': { model: 'kling-4.0', disabledModels: ['kling-4.0'] } } } },
      })
      expect(saved.statusCode).toBe(200)
      const catalog = (await app.inject(`${videoUrl}/providers`)).json()
      expect(catalog.providers).toContainEqual(expect.objectContaining({
        id: 'kling-video', defaultModel: 'kling-4.0-flash', models: [
          expect.objectContaining({ id: 'kling-4.0-flash', capabilities: expect.objectContaining({ resolutions: ['720p'] }) }),
          expect.objectContaining({
            id: 'kling-4.5-preview',
            capabilities: expect.objectContaining({ resolutions: ['480p', '1080p'], durationRange: [3, 45] }),
          }),
        ],
      }))
      const rejected = await app.inject({
        method: 'POST', url: `${videoUrl}/preflight`,
        payload: { provider: 'kling-video', model: 'kling-4.0', prompt: 'Seaside', durationSec: 5 },
      })
      expect(rejected.statusCode).toBe(400)

      const allOff = await app.inject({
        method: 'PUT', url: settingsUrl,
        payload: {
          videoGen: {
            providers: { 'kling-video': { disabledModels: ['kling-4.0', 'kling-4.0-flash', 'kling-4.5-preview'] } },
          },
        },
      })
      expect(allOff.statusCode).toBe(200)
      expect((await app.inject(`${videoUrl}/providers`)).json()).toMatchObject({ defaultProvider: null, providers: [] })
      expect((await app.inject(`/api/dramas/${dramaId}/image-gen/providers`)).json().providers).toContainEqual(
        expect.objectContaining({ id: 'kling' }),
      )
    } finally {
      await app.close()
    }
  })

  test('keeps saved model restrictions when the default video provider loses its key', async () => {
    const dir = tempDir()
    const options = { dir, dbPath: join(dir, 'app.db') }
    const url = '/api/settings/providers'
    const first = await makeApp({ ...options, env: env({ KLING_API_KEY: 'kling-key', AGENT_OPENAI_MODEL: 'chat-one' }) })
    try {
      const saved = await first.inject({
        method: 'PUT', url,
        payload: {
          agentLlm: { providers: { openai: { modelIds: ['chat-two'], disabledModels: ['chat-one'] } } },
          imageGen: { providers: { openai: { disabledModels: ['gpt-image-2.5-sunburst'] } } },
          videoGen: { defaultProvider: 'kling-video' },
        },
      })
      expect(saved.statusCode, saved.body).toBe(200)
    } finally {
      await first.close()
    }

    const restored = await makeApp({ ...options, env: env({ ARK_API_KEY: 'ark-key', AGENT_OPENAI_MODEL: 'chat-one' }) })
    try {
      const response = await restored.inject(url)
      expect(response.json().warnings).toEqual([])
      expect(restored.videoGen.defaultProvider).toBe('seedance')
      expect(restored.agentLlm.providers.get('openai')?.capabilities.models).toEqual(['chat-two'])
      expect(restored.imageGen.providers.has('openai')).toBe(false)
      expect(restored.imageGen.defaultProvider).toBe('seedream')
      expect((await restored.inject({
        method: 'PUT', url, payload: { imageGen: { defaultProvider: 'seedream' } },
      })).statusCode).toBe(200)
    } finally {
      await restored.close()
    }
  })

  test('advertises the configured Seedance, Higgsfield and MiniMax variants and validates their capabilities', async () => {
    const app = await makeApp({ env: env({
      ARK_API_KEY: 'ark-key', HF_CREDENTIALS: 'key:secret', VIDEO_GEN_ULTRA_MODEL_HIGGSFIELD: 'unmapped',
      MINIMAX_API_KEY: 'minimax-key', VIDEO_GEN_PUBLIC_BASE_URL: 'https://assets.example',
    }) })
    try {
      const dramaId = 'variant-settings'
      const videoUrl = `/api/dramas/${dramaId}/video-gen`
      const flash = 'doubao-seedance-2-5-flash-261115'
      const draft = 'doubao-seedance-2-5-draft'
      const latest = 'doubao-seedance-2-6-261215'
      await registerTestDramas(app, [dramaId])
      const frame = await storeAsset(app, {
        dramaId, type: 'storyboard_shot', buffer: Buffer.from('frame'), mimeType: 'image/png',
      })
      app.videoGen.mediaProbe = async () => ({ width: 1280, height: 720 })
      const catalog = (await app.inject(`${videoUrl}/providers`)).json()
      expect(catalog.providers).toContainEqual(expect.objectContaining({
        id: 'seedance', models: expect.arrayContaining([
          expect.objectContaining({
            id: 'doubao-seedance-2-5-260628',
            capabilities: expect.objectContaining({ resolutions: ['480p', '720p', '1080p', '4k'] }),
          }),
          expect.objectContaining({
            id: latest,
            capabilities: expect.objectContaining({
              resolutions: ['720p', '1080p', '4k'],
              durationRange: [4, 30],
              maxReferenceImages: 30,
              maxTotalReferences: 50,
            }),
          }),
          expect.objectContaining({
            id: draft, capabilities: expect.objectContaining({ resolutions: ['480p'] }),
          }),
          expect.objectContaining({
            id: flash, capabilities: expect.objectContaining({ resolutions: ['480p', '720p'], maxReferenceImages: 10 }),
          }),
        ]),
      }))
      expect(catalog.providers).toContainEqual(expect.objectContaining({
        id: 'higgsfield', models: expect.arrayContaining([
          expect.objectContaining({ id: 'seedance-2.5' }),
          expect.objectContaining({
            id: 'seedance-2.5-draft', capabilities: expect.objectContaining({ resolutions: ['480p'] }),
          }),
          expect.objectContaining({ id: 'kling-4.0' }),
          expect.objectContaining({ id: 'minimax-h3-highspeed' }),
          expect.objectContaining({ id: 'minimax-h3-lite' }),
          expect.objectContaining({ id: 'kling-4.0-flash', capabilities: expect.objectContaining({ resolutions: ['720p'] }) }),
          expect.objectContaining({ id: 'wan-3.0', capabilities: expect.objectContaining({ maxReferenceImages: 10 }) }),
        ]),
      }))
      expect(catalog.providers).toContainEqual(expect.objectContaining({
        id: 'minimax-video', defaultModel: 'MiniMax-H3', models: [
          expect.objectContaining({
            id: 'MiniMax-H3',
            capabilities: expect.objectContaining({ resolutions: ['480p', '768p', '2k'], maxReferenceAudios: 3 }),
          }),
          expect.objectContaining({
            id: 'MiniMax-H3-Highspeed', capabilities: expect.objectContaining({ resolutions: ['480p', '768p'] }),
          }),
          expect.objectContaining({ id: 'MiniMax-H3-Lite' }),
        ],
      }))
      for (const resolution of ['2k', '1080p', '720p']) {
        const result = await app.inject({
          method: 'POST', url: `${videoUrl}/preflight`,
          payload: {
            provider: 'minimax-video', prompt: 'Seaside', resolution,
            mode: 'image_to_video', firstFrameAssetId: frame.assetId,
          },
        })
        expect(result.statusCode, result.body).toBe(200)
      }
      const preflight = await app.inject({
        method: 'POST', url: `${videoUrl}/preflight`,
        payload: {
          provider: 'seedance', model: flash, prompt: 'Seaside', durationSec: 5, resolution: '720p',
          mode: 'image_to_video', firstFrameAssetId: frame.assetId,
        },
      })
      expect(preflight.statusCode, preflight.body).toBe(200)
      const latestPreflight = await app.inject({
        method: 'POST', url: `${videoUrl}/preflight`,
        payload: {
          provider: 'seedance', model: latest, prompt: 'Seaside', durationSec: 30, resolution: '4k',
          aspectRatio: '21:9', mode: 'image_to_video', firstFrameAssetId: frame.assetId,
        },
      })
      expect(latestPreflight.statusCode, latestPreflight.body).toBe(200)
      const unsupportedResolution = await app.inject({
        method: 'POST', url: `${videoUrl}/preflight`,
        payload: {
          provider: 'seedance', model: latest, prompt: 'Seaside', durationSec: 5, resolution: '480p',
          mode: 'image_to_video', firstFrameAssetId: frame.assetId,
        },
      })
      expect(unsupportedResolution.statusCode, unsupportedResolution.body).toBe(400)
    } finally {
      await app.close()
    }
  })

  test('applies Higgsfield model limits to defaults and rejects unsupported jobs before submission', async () => {
    const app = await makeApp({ env: env({ HF_CREDENTIALS: 'local:integration', HF_API_BASE: 'http://127.0.0.1:9' }) })
    try {
      const dramaId = 'higgsfield-model-limits'
      const base = `/api/dramas/${dramaId}`
      await registerTestDramas(app, [dramaId])
      const settings = await app.inject({
        method: 'PUT', url: '/api/settings/providers',
        payload: {
          imageGen: { providers: { higgsfield: { model: 'soul-2' } } },
          videoGen: { providers: { higgsfield: { model: 'ltx-2.5-pro' } } },
        },
      })
      expect(settings.statusCode).toBe(200)
      expect(settings.json().modules.imageGen.providers).toContainEqual(expect.objectContaining({
        id: 'higgsfield',
        models: expect.arrayContaining([expect.objectContaining({ id: 'recraft-4.1', supportsEdit: false })]),
      }))
      expect(app.imageGen.providers.get('higgsfield')?.capabilities).toMatchObject({ maxReferences: 1, outputCounts: [1, 4] })
      expect(app.videoGen.providers.get('higgsfield')?.capabilities.durationOptions).toEqual([6, 8, 10])
      const invalidEdit = await app.inject({
        method: 'PUT', url: '/api/settings/providers',
        payload: { imageGen: { modelDefaults: { edit: { provider: 'higgsfield', model: 'recraft-4.1' } } } },
      })
      expect(invalidEdit.statusCode).toBe(400)
      for (const [module, input] of [
        ['image-gen', { n: 2, targetAssetType: 'production_image' }],
        ['video-gen', { durationSec: 7 }],
        ['video-gen', { model: 'genjutsu', mode: 'image_to_video' }],
        ['video-gen', { model: 'kling-4.0-flash', resolution: '1080p' }],
      ] as const) {
        const result = await app.inject({
          method: 'POST', url: `${base}/${module}/jobs`,
          payload: { prompt: 'Seaside', provider: 'higgsfield', ...input },
        })
        expect(result.statusCode, result.body).toBe(400)
      }
    } finally {
      await app.close()
    }
  })

  test('uses separate generation and edit defaults and falls back after the edit model is disabled', async () => {
    const app = await makeApp({ env: env({ HF_CREDENTIALS: 'key:secret' }) })
    try {
      const dramaId = 'image-edit-model-defaults'
      const settingsUrl = '/api/settings/providers'
      const imageUrl = `/api/dramas/${dramaId}/image-gen`
      const generation = { provider: 'openai', model: 'gpt-image-2.5-sunburst' }
      const edit = { provider: 'higgsfield', model: 'seedream-5.0-pro' }
      await registerTestDramas(app, [dramaId])
      const saved = await app.inject({
        method: 'PUT', url: settingsUrl,
        payload: { imageGen: { modelDefaults: { generation, edit } } },
      })
      expect(saved.statusCode).toBe(200)
      expect((await app.inject(`${imageUrl}/providers`)).json().modelDefaults).toEqual({ generation, edit })

      const reference = await storeAsset(app, {
        dramaId, type: 'character_avatar', buffer: Buffer.from('portrait'), mimeType: 'image/png',
      })
      const submit = (payload: Record<string, unknown>) => app.inject({
        method: 'POST', url: `${imageUrl}/jobs`,
        payload: { prompt: 'Daylight portrait', targetAssetType: 'character_avatar', ...payload },
      })
      expect((await submit({ targetAssetType: 'production_image' })).json().job).toMatchObject(generation)
      expect((await submit({ mode: 'edit', referenceAssetIds: [reference.assetId] })).json().job).toMatchObject(edit)
      expect((await submit({ mode: 'edit', referenceAssetIds: [reference.assetId], provider: 'openai' })).json().job.provider).toBe('openai')

      const disabled = await app.inject({
        method: 'PUT', url: settingsUrl,
        payload: { imageGen: { providers: { higgsfield: { disabledModels: [edit.model] } } } },
      })
      expect(disabled.statusCode).toBe(200)
      expect((await submit({ mode: 'edit', referenceAssetIds: [reference.assetId] })).json().job.provider).toBe('openai')
      expect((await submit({ mode: 'edit', referenceAssetIds: [reference.assetId], ...edit })).statusCode).toBe(400)
    } finally {
      await app.close()
    }
  })

  test('uses the generation default for compatible jobs and falls back for multi-view generation', async () => {
    const app = await makeApp({ env: env({ MINIMAX_API_KEY: 'minimax-key' }) })
    try {
      const dramaId = 'set-model-defaults'
      const imageUrl = `/api/dramas/${dramaId}/image-gen`
      const setId = 'set_workshop'
      const selection = { provider: 'minimax', model: 'image-01' }
      await registerTestDramas(app, [dramaId])
      const addReference = (name: string) => storeAsset(app, {
        dramaId, type: 'set_image', buffer: Buffer.from(name), mimeType: 'image/png',
      })
      const [scout, top] = await Promise.all([addReference('scout'), addReference('top')])
      await app.db.insert(sets).values({
        id: setId, dramaId, name: 'Workshop', imageAssetId: scout.assetId, topViewAssetId: top.assetId,
        createdAt: 1, updatedAt: 1,
      })
      const saved = await app.inject({
        method: 'PUT', url: '/api/settings/providers',
        payload: { imageGen: { modelDefaults: { generation: selection } } },
      })
      expect(saved.statusCode, saved.body).toBe(200)
      const location = await app.inject({
        method: 'POST', url: `${imageUrl}/jobs`,
        payload: { targetAssetType: 'location_image', prompt: 'Workshop' },
      })
      expect(location.json().job).toMatchObject(selection)
      const submit = (kind: string, override = {}) => app.inject({
        method: 'POST', url: `${imageUrl}/entity-image-jobs`, payload: { entityId: setId, kind, ...override },
      })
      expect((await submit('top_view')).json().job).toMatchObject(selection)
      const multiview = await submit('multi_view')
      expect(multiview.statusCode, multiview.body).toBe(200)
      expect(multiview.json().job).toMatchObject({
        provider: 'openai',
        request: { referenceAssetIds: [scout.assetId, top.assetId] },
      })
      expect((await submit('multi_view', selection)).statusCode).toBe(400)
    } finally {
      await app.close()
    }
  })

  test('keeps untouched presets unadded and persists explicitly added providers without credentials', async () => {
    const dir = tempDir()
    const dbPath = join(dir, 'app.db')
    const options = { dir, dbPath, env: { MAGPIE_ENABLED: '1' } }
    const url = '/api/settings/providers'
    const first = await makeApp(options)
    try {
      const initial = await first.inject({ url })
      expect(initial.statusCode).toBe(200)
      expect(initial.json().modules.agentLlm.defaultProvider).toBe('magpie')
      for (const module of Object.values(initial.json().modules) as { providers: unknown[] }[]) {
        expect(module.providers).not.toHaveLength(0)
        for (const provider of module.providers) expect(provider).toMatchObject({ added: false })
      }

      const saved = await first.inject({
        method: 'PUT',
        url,
        payload: { imageGen: { providers: { openai: { added: true } } } },
      })
      expect(saved.statusCode).toBe(200)
      expect(saved.json().modules.imageGen.providers).toContainEqual(expect.objectContaining({
        id: 'openai', added: true, hasKey: false, effectiveEnabled: false,
      }))
      expect(first.imageGen.providers.has('openai')).toBe(false)
    } finally {
      await first.close()
    }

    const second = await makeApp(options)
    try {
      const restored = await second.inject({ url })
      expect(restored.statusCode).toBe(200)
      expect(restored.json().modules.imageGen.providers).toContainEqual(expect.objectContaining({
        id: 'openai', added: true, hasKey: false, effectiveEnabled: false,
      }))
      expect(restored.json().modules.agentLlm.providers).toContainEqual(expect.objectContaining({
        id: 'openai', added: false,
      }))
      expect(second.imageGen.providers.has('openai')).toBe(false)
    } finally {
      await second.close()
    }
  })

  test('rejects an invalid provider addition marker', async () => {
    const app = await makeApp({ env: {} })
    try {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/settings/providers',
        payload: { agentLlm: { providers: { deepseek: { added: 'false' } } } },
      })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe('INVALID_SETTINGS')
    } finally {
      await app.close()
    }
  })

  test('adds, edits, disables, reloads, and removes independent custom Agent providers', async () => {
    const dir = tempDir()
    const options = { dir, dbPath: join(dir, 'app.db'), env: env() }
    const url = '/api/settings/providers'
    const openai = 'custom-11111111-1111-4111-8111-111111111111'
    const anthropic = 'custom-22222222-2222-4222-8222-222222222222'

    const first = await makeApp(options)
    try {
      const save = (providers: Record<string, unknown>, defaultProvider?: string) => first.inject({
        method: 'PUT', url, payload: { agentLlm: { providers, defaultProvider } },
      })
      const added = await save({
        [openai]: {
          added: true, protocol: 'openai', label: 'Custom Chat',
          baseUrl: 'http://localhost:7654/custom/v1/', model: 'local-chat',
        },
        [anthropic]: {
          added: true, protocol: 'anthropic', label: 'Custom Messages',
          baseUrl: 'https://custom.example/v1', model: 'custom-messages', apiKey: 'private-custom-key',
          supportsImageInput: true,
        },
      }, anthropic)
      expect(added.statusCode).toBe(200)
      expect(added.body).not.toContain('private-custom-key')
      expect(added.json().modules.agentLlm.providers).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: openai, protocol: 'openai', label: 'Custom Chat',
          baseUrl: 'http://localhost:7654/custom/v1', hasKey: false, keySource: 'none',
          added: true, enabled: true, effectiveEnabled: false,
        }),
        expect.objectContaining({
          id: anthropic, protocol: 'anthropic', label: 'Custom Messages', model: 'custom-messages',
          envKey: '', hasKey: true, keySource: 'settings', added: true, effectiveEnabled: true,
          supportsImageInput: true,
        }),
      ]))
      expect(first.agentLlm.providers.has(openai)).toBe(false)
      expect(first.agentLlm.defaultProvider).toBe(anthropic)
      expect(first.agentLlm.providers.get(anthropic)?.capabilities.nativeFileMediaTypes).toContain('image/png')
      expect(first.providerSettings.defaultCustomAgentProvider()?.supportsImageInput).toBe(true)
      expect((await save({}, openai)).statusCode).toBe(400)

      const edited = await save({
        [openai]: { apiKey: 'another-private-key', label: 'Local Chat' },
        [anthropic]: { enabled: false },
      }, openai)
      expect(edited.statusCode).toBe(200)
      expect(first.agentLlm.defaultProvider).toBe(openai)
      expect(first.agentLlm.providers.get(openai)?.capabilities.models).toEqual(['local-chat'])
      expect(first.agentLlm.providers.has(anthropic)).toBe(false)

      const rows = await first.db.select().from(providerSettings)
      expect(rows[0]!.payload).not.toContain('another-private-key')
      expect(decryptSettings(KEY, rows[0]!.payload)).toHaveProperty(`agentLlm.providers.${openai}`, {
        added: true, protocol: 'openai', label: 'Local Chat',
        baseUrl: 'http://localhost:7654/custom/v1', model: 'local-chat', apiKey: 'another-private-key',
      })
      expect(decryptSettings(KEY, rows[0]!.payload)).toHaveProperty(`agentLlm.providers.${anthropic}`, expect.objectContaining({
        supportsImageInput: true,
      }))
    } finally {
      await first.close()
    }

    const second = await makeApp(options)
    try {
      const restored = await second.inject({ url })
      expect(restored.json().warnings).toEqual([])
      expect(restored.json().modules.agentLlm.defaultProvider).toBe(openai)
      expect(restored.json().modules.agentLlm.providers).toContainEqual(expect.objectContaining({
        id: anthropic, supportsImageInput: true,
      }))
      expect(second.providerSettings.defaultCustomAgentProvider()).toMatchObject({
        id: openai, protocol: 'openai', apiKey: 'another-private-key',
      })
      const removed = await second.inject({
        method: 'PUT', url, payload: { agentLlm: { providers: { [openai]: { added: false } } } },
      })
      expect(removed.statusCode).toBe(200)
      expect(removed.json().modules.agentLlm.providers).not.toContainEqual(expect.objectContaining({ id: openai }))
      expect(second.agentLlm.providers.has(openai)).toBe(false)
      expect(second.agentLlm.defaultProvider).toBe('openai')
      expect(second.providerSettings.defaultCustomAgentProvider()).toBeUndefined()
      const rows = await second.db.select().from(providerSettings)
      expect(decryptSettings(KEY, rows[0]!.payload)).not.toHaveProperty(`agentLlm.providers.${openai}`)
      const stale = await second.inject({
        method: 'PUT', url, payload: { agentLlm: { providers: { [openai]: { apiKey: 'stale-key' } } } },
      })
      expect(stale.statusCode).toBe(400)
    } finally {
      await second.close()
    }
  })

  test('rejects invalid custom provider definitions and protocol changes without saving them', async () => {
    const app = await makeApp({ env: {} })
    const url = '/api/settings/providers'
    const id = 'custom-11111111-1111-4111-8111-111111111111'
    const valid = {
      added: true, protocol: 'openai', label: 'Custom Chat',
      baseUrl: 'https://custom.example/v1', model: 'custom-chat', apiKey: 'private-custom-key',
    }
    try {
      for (const payload of [
        { imageGen: { providers: { [id]: valid } } },
        { agentLlm: { providers: { 'custom-bad': valid } } },
        { agentLlm: { providers: { [id]: { ...valid, label: '' } } } },
        { agentLlm: { providers: { [id]: { ...valid, protocol: 'other' } } } },
        { agentLlm: { providers: { [id]: { ...valid, model: null } } } },
        { agentLlm: { providers: { [id]: { ...valid, baseUrl: 'ftp://custom.example/v1' } } } },
        { agentLlm: { providers: { [id]: { ...valid, baseUrl: 'https://user:secret@custom.example/v1' } } } },
        { agentLlm: { providers: { [id]: { ...valid, baseUrl: 'https://custom.example/v1?token=x' } } } },
        { agentLlm: { providers: { [id]: { ...valid, baseUrl: 'https://custom.example/v1#x' } } } },
        { agentLlm: { providers: { [id]: { ...valid, baseUrl: 'https://custom.example/v1\n' } } } },
        { agentLlm: { providers: { [id]: { ...valid, supportsImageInput: 'yes' } } } },
        { agentLlm: { providers: { deepseek: { supportsImageInput: true } } } },
      ]) {
        expect((await app.inject({ method: 'PUT', url, payload })).statusCode).toBe(400)
      }
      expect(await app.db.select().from(providerSettings)).toEqual([])
      expect((await app.inject({ method: 'PUT', url, payload: { agentLlm: { providers: { [id]: valid } } } })).statusCode)
        .toBe(200)
      const changed = await app.inject({
        method: 'PUT', url, payload: { agentLlm: { providers: { [id]: { protocol: 'anthropic' } } } },
      })
      expect(changed.statusCode).toBe(400)
      expect(app.providerSettings.defaultCustomAgentProvider()?.protocol).toBe('openai')
    } finally {
      await app.close()
    }
  })

  test('removes a saved default provider and offers a clean preset after restart', async () => {
    const dir = tempDir()
    const options = { dir, dbPath: join(dir, 'app.db'), env: env() }
    const url = '/api/settings/providers'
    const first = await makeApp(options)
    try {
      const configured = await first.inject({
        method: 'PUT',
        url,
        payload: {
          agentLlm: {
            defaultProvider: 'anthropic',
            providers: {
              anthropic: {
                added: true,
                apiKey: 'test-key',
                baseUrl: 'https://custom.example/v1',
                model: 'custom-model',
              },
            },
          },
        },
      })
      expect(configured.statusCode).toBe(200)
      expect(first.agentLlm.defaultProvider).toBe('anthropic')

      const removed = await first.inject({
        method: 'PUT',
        url,
        payload: { agentLlm: { providers: { anthropic: { added: false } } } },
      })
      expect(removed.statusCode).toBe(200)
      expect(first.agentLlm.providers.has('anthropic')).toBe(false)
      expect(first.agentLlm.defaultProvider).toBe('openai')
      const rows = await first.db.select().from(providerSettings)
      const payload = decryptSettings(KEY, rows[0]!.payload)
      expect(payload).toHaveProperty('agentLlm.providers.anthropic', { added: false })
    } finally {
      await first.close()
    }

    const second = await makeApp(options)
    try {
      const restored = await second.inject({ url })
      expect(restored.json().warnings).toEqual([])
      expect(restored.json().modules.agentLlm.providers).toContainEqual(expect.objectContaining({
        id: 'anthropic', added: false, hasKey: false, baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-5',
      }))
      expect(second.agentLlm.defaultProvider).toBe('openai')

      const stale = await second.inject({
        method: 'PUT',
        url,
        payload: { agentLlm: { providers: { anthropic: { apiKey: 'stale-key' } } } },
      })
      expect(stale.statusCode).toBe(400)

      const readded = await second.inject({
        method: 'PUT',
        url,
        payload: { agentLlm: { providers: { anthropic: { added: true } } } },
      })
      expect(readded.statusCode).toBe(200)
      expect(readded.json().modules.agentLlm.providers).toContainEqual(expect.objectContaining({
        id: 'anthropic', added: true, hasKey: false, baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-5',
      }))
      expect(second.agentLlm.providers.has('anthropic')).toBe(false)
    } finally {
      await second.close()
    }
  })

  test('removes an environment-backed provider only from the selected module', async () => {
    const app = await makeApp({ env: env({ ARK_API_KEY: 'env-ark-key' }) })
    const url = '/api/settings/providers'
    try {
      const removed = await app.inject({
        method: 'PUT',
        url,
        payload: { imageGen: { providers: { openai: { added: false } } } },
      })
      expect(removed.statusCode).toBe(200)
      expect(removed.json().modules.imageGen.providers).toContainEqual(expect.objectContaining({
        id: 'openai', added: false, keySource: 'env', effectiveEnabled: false,
      }))
      expect(app.imageGen.providers.has('openai')).toBe(false)
      expect(app.imageGen.defaultProvider).toBe('seedream')
      expect(app.agentLlm.providers.has('openai')).toBe(true)

      const readded = await app.inject({
        method: 'PUT',
        url,
        payload: { imageGen: { providers: { openai: { added: true } } } },
      })
      expect(readded.statusCode).toBe(200)
      expect(app.imageGen.providers.has('openai')).toBe(true)
      expect(app.imageGen.defaultProvider).toBe('openai')
    } finally {
      await app.close()
    }
  })

  test.each([
    { id: 'kimi', env: { MOONSHOT_API_KEY: 'kimi-key' } },
    { id: 'magpie', env: { MAGPIE_ENABLED: '1' } },
  ])('removes $id from the runtime when it works without a primary API key', async ({ id, env }) => {
    const providerEnv: Record<string, string> = { AGENT_LLM_DEFAULT_PROVIDER: id }
    Object.assign(providerEnv, env)
    const app = await makeApp({ env: providerEnv })
    try {
      const removed = await app.inject({
        method: 'PUT',
        url: '/api/settings/providers',
        payload: { agentLlm: { providers: { [id]: { added: false } } } },
      })
      expect(removed.statusCode).toBe(200)
      expect(removed.json().modules.agentLlm.defaultProvider).toBeNull()
      expect(app.agentLlm.providers.has(id)).toBe(false)
    } finally {
      await app.close()
    }
  })

  test('preserves both concurrent additions when a queued update is rejected', async () => {
    const app = await makeApp({ env: {} })
    try {
      const updates = await Promise.allSettled([
        app.providerSettings.update({ agentLlm: { providers: { deepseek: { added: true } } } }),
        app.providerSettings.update({ agentLlm: { providers: { openai: { added: 'false' } } } }),
        app.providerSettings.update({ imageGen: { providers: { seedream: { added: true } } } }),
      ])
      expect(updates.map(({ status }) => status)).toEqual(['fulfilled', 'rejected', 'fulfilled'])

      const res = await app.inject({ url: '/api/settings/providers' })
      expect(res.statusCode).toBe(200)
      const { modules } = res.json()
      expect(modules.agentLlm.providers).toContainEqual(expect.objectContaining({ id: 'deepseek', added: true }))
      expect(modules.agentLlm.providers).toContainEqual(expect.objectContaining({ id: 'openai', added: false }))
      expect(modules.imageGen.providers).toContainEqual(expect.objectContaining({ id: 'seedream', added: true }))
    } finally {
      await app.close()
    }
  })

  test('GET masks keys and reports the env fallback', async () => {
    const app = await makeApp()
    try {
      const res = await app.inject({ method: 'GET', url: '/api/settings/providers' })
      expect(res.statusCode).toBe(200)
      expect(res.body).not.toContain('env-openai-key')
      const body = res.json()
      const openai = body.modules.imageGen.providers.find((p: { id: string }) => p.id === 'openai')
      expect(openai).toMatchObject({ added: true, hasKey: true, keySource: 'env', effectiveEnabled: true })
      expect(body.modules.imageGen.defaultProvider).toBe('openai')
    } finally {
      await app.close()
    }
  })

  test('Kimi accepts the MOONSHOT_API_KEY alias', async () => {
    const app = await makeApp({ env: env({ MOONSHOT_API_KEY: 'moonshot-key' }) })
    try {
      expect(app.agentLlm.providers.has('kimi')).toBe(true)
      const res = await app.inject({ method: 'GET', url: '/api/settings/providers' })
      const kimi = res
        .json()
        .modules.agentLlm.providers.find((p: { id: string }) => p.id === 'kimi')
      expect(kimi).toMatchObject({ hasKey: true, keySource: 'env', model: 'k3.1-pro' })
      expect(app.agentLlm.providers.get('kimi')?.capabilities.models).toEqual(['k3.1-pro'])
      expect(res.body).not.toContain('moonshot-key')
    } finally {
      await app.close()
    }
  })

  test('OpenAI image model override reaches the settings view', async () => {
    const app = await makeApp({ env: env({ OPENAI_IMAGE_MODEL: 'gpt-image-2.5-flare' }) })
    try {
      const res = await app.inject({ method: 'GET', url: '/api/settings/providers' })
      const openai = res
        .json()
        .modules.imageGen.providers.find((p: { id: string }) => p.id === 'openai')
      expect(openai).toMatchObject({ model: 'gpt-image-2.5-flare' })
    } finally {
      await app.close()
    }
  })

  test('Kling image base URL falls back to the video base URL', async () => {
    const app = await makeApp({
      env: env({
        KLING_API_KEY: 'kling-key',
        KLING_VIDEO_BASE_URL: 'https://api-singapore.klingai.com',
      }),
    })
    try {
      const res = await app.inject({ method: 'GET', url: '/api/settings/providers' })
      const kling = res
        .json()
        .modules.imageGen.providers.find((p: { id: string }) => p.id === 'kling')
      expect(kling).toMatchObject({
        hasKey: true,
        keySource: 'env',
        baseUrl: 'https://api-singapore.klingai.com',
        model: 'kling-v3-omni',
      })
    } finally {
      await app.close()
    }
  })

  test('PUT adds a key override, rebuilds providers, and encrypts the row', async () => {
    const app = await makeApp()
    try {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/settings/providers',
        payload: {
          imageGen: {
            providers: { seedream: { apiKey: 'new-ark-key' } },
          },
        },
      })
      expect(res.statusCode).toBe(200)
      expect(res.body).not.toContain('new-ark-key')
      expect(app.imageGen.providers.has('seedream')).toBe(true)
      const seedream = res
        .json()
        .modules.imageGen.providers.find((p: { id: string }) => p.id === 'seedream')
      expect(seedream).toMatchObject({ hasKey: true, keySource: 'settings' })

      const rows = await app.db.select().from(providerSettings)
      expect(rows).toHaveLength(1)
      expect(rows[0]!.payload).not.toContain('new-ark-key')
      const decrypted = decryptSettings(KEY, rows[0]!.payload) as {
        imageGen: { providers: { seedream: { apiKey: string } } }
      }
      expect(decrypted.imageGen.providers.seedream.apiKey).toBe('new-ark-key')
    } finally {
      await app.close()
    }
  })

  test('clearing the sole key override keeps a legacy provider in the settings list', async () => {
    const app = await makeApp()
    const url = '/api/settings/providers'
    try {
      const saved = await app.inject({
        method: 'PUT',
        url,
        payload: { imageGen: { providers: { seedream: { apiKey: 'saved-ark-key' } } } },
      })
      expect(saved.statusCode).toBe(200)

      const cleared = await app.inject({
        method: 'PUT',
        url,
        payload: { imageGen: { providers: { seedream: { apiKey: null } } } },
      })
      expect(cleared.statusCode).toBe(200)
      expect(cleared.json().modules.imageGen.providers).toContainEqual(expect.objectContaining({
        id: 'seedream', added: true, hasKey: false, effectiveEnabled: false,
      }))
      expect(app.imageGen.providers.has('seedream')).toBe(false)
    } finally {
      await app.close()
    }
  })

  test('disabling the default provider without a replacement is rejected', async () => {
    const app = await makeApp()
    try {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/settings/providers',
        payload: { imageGen: { providers: { openai: { enabled: false } } } },
      })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe('INVALID_SETTINGS')
      expect(app.imageGen.providers.has('openai')).toBe(true)
    } finally {
      await app.close()
    }
  })

  test('can disable one provider and switch the default', async () => {
    const app = await makeApp({ env: env({ ARK_API_KEY: 'env-ark-key' }) })
    try {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/settings/providers',
        payload: {
          imageGen: {
            defaultProvider: 'seedream',
            providers: { openai: { enabled: false } },
          },
        },
      })
      expect(res.statusCode).toBe(200)
      expect(app.imageGen.providers.has('openai')).toBe(false)
      expect(app.imageGen.providers.has('seedream')).toBe(true)
      expect(app.imageGen.defaultProvider).toBe('seedream')
    } finally {
      await app.close()
    }
  })

  test('hot-reloads agent and video provider registries', async () => {
    const app = await makeApp()
    try {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/settings/providers',
        payload: {
          agentLlm: { providers: { anthropic: { apiKey: 'anthropic-key' } } },
          videoGen: { providers: { seedance: { apiKey: 'seedance-key' } } },
        },
      })
      expect(res.statusCode).toBe(200)
      expect(app.agentLlm.providers.has('anthropic')).toBe(true)
      expect(app.videoGen.providers.has('seedance')).toBe(true)
    } finally {
      await app.close()
    }
  })

  test('configures OpenCode Go in settings and streams with a stable session header', async () => {
    const app = await makeApp()
    const upstream = vi.fn(async (_url: string, _init?: RequestInit) => {
      const chunks = [
        { id: 'go-reply', choices: [{ index: 0, delta: { content: 'OpenCode Go reply' }, finish_reason: null }] },
        { id: 'go-reply', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      ]
      return new Response(chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      })
    })
    try {
      const settingsUrl = '/api/settings/providers'
      const initial = await app.inject({ url: settingsUrl })
      expect(initial.json().modules.agentLlm.providers).toContainEqual(expect.objectContaining({
        id: 'opencode-go',
        label: 'OpenCode Go',
        hasKey: false,
        defaultBaseUrl: 'https://opencode.ai/inference/go/openai/v1',
        defaultModel: 'deepseek-v4.1-flash',
      }))

      const saved = await app.inject({
        method: 'PUT',
        url: settingsUrl,
        payload: {
          agentLlm: {
            defaultProvider: 'opencode-go',
            providers: { 'opencode-go': { apiKey: 'saved-go-key', model: 'glm-5.3-flash' } },
          },
        },
      })
      expect(saved.statusCode).toBe(200)
      expect(saved.body).not.toContain('saved-go-key')
      expect(saved.json().modules.agentLlm.defaultProvider).toBe('opencode-go')
      expect(saved.json().modules.agentLlm.providers).toContainEqual(expect.objectContaining({
        id: 'opencode-go', effectiveEnabled: true, keySource: 'settings', model: 'glm-5.3-flash',
      }))

      const dramaId = 'open-code-go'
      await registerTestDramas(app, [dramaId])
      const agentUrl = `/api/dramas/${dramaId}/agent`
      const createSession = async () => (await app.inject({
        method: 'POST', url: `${agentUrl}/sessions`, payload: {},
      })).json().session.id as string
      const sessionId = await createSession()
      const otherSessionId = await createSession()
      vi.stubGlobal('fetch', upstream)
      for (const [index, id] of [sessionId, sessionId, otherSessionId].entries()) {
        const chat = await app.inject({
          method: 'POST',
          url: `${agentUrl}/chat`,
          payload: { sessionId: id, messages: [{
            id: `go-message-${index}`, role: 'user', parts: [{ type: 'text', text: 'Hi' }],
          }] },
        })
        expect(chat.statusCode).toBe(200)
        expect(chat.body).toContain('OpenCode Go reply')
        expect(chat.body).toContain('"type":"finish"')
      }

      expect(upstream).toHaveBeenCalledTimes(3)
      const sessionHeaders = upstream.mock.calls.map(([url, init]) => {
        expect(url).toBe('https://opencode.ai/inference/go/openai/v1/chat/completions')
        expect(JSON.parse(String(init?.body))).toMatchObject({
          model: 'glm-5.3-flash', stream: true, tools: expect.any(Array),
        })
        const headers = new Headers(init?.headers)
        expect(headers.get('authorization')).toBe('Bearer saved-go-key')
        expect(headers.get('user-agent')).toMatch(/DreamHorse/)
        return headers.get('x-opencode-session')
      })
      expect(sessionHeaders[0]).toMatch(/^ses_/)
      expect(sessionHeaders[1]).toBe(sessionHeaders[0])
      expect(sessionHeaders[2]).toMatch(/^ses_/)
      expect(sessionHeaders[2]).not.toBe(sessionHeaders[0])
    } finally {
      vi.unstubAllGlobals()
      await app.close()
    }
  })

  test('configures Magpie independently and routes requests to its gateway', async () => {
    const app = await makeApp({ env: env({ MAGPIE_ENABLED: '1' }) })
    const upstream = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({
        id: 'magpie-reply',
        choices: [{ message: { role: 'assistant', content: 'Magpie reply' }, finish_reason: 'stop' }],
      }))
    try {
      const settingsUrl = '/api/settings/providers'
      const initial = await app.inject({ url: settingsUrl })
      expect(initial.json().modules.agentLlm.providers).toContainEqual(expect.objectContaining({
        id: 'magpie',
        label: 'Magpie',
        hasKey: false,
        defaultBaseUrl: 'http://127.0.0.1:3425/v1',
        defaultModel: 'group/deepseek-flash',
      }))

      const saved = await app.inject({
        method: 'PUT',
        url: settingsUrl,
        payload: {
          agentLlm: {
            defaultProvider: 'magpie',
            providers: { magpie: {
              apiKey: 'test-gateway-key',
              baseUrl: 'http://magpie.example:3425/v1',
            } },
          },
        },
      })
      expect(saved.statusCode).toBe(200)
      expect(saved.body).not.toContain('test-gateway-key')
      expect(app.agentLlm.defaultProvider).toBe('magpie')
      expect(app.agentLlm.providers.get('openai')?.capabilities.models).toEqual(['gpt-5'])

      vi.stubGlobal('fetch', upstream)
      const model = app.agentLlm.providers.get('magpie')!.model(undefined, {
        dramaId: 'drama', userId: 'user', sessionId: 'session',
      })
      const result = await generateText({ model, prompt: 'Hi' })
      expect(result.text).toBe('Magpie reply')
      expect(upstream).toHaveBeenCalledTimes(1)
      const [url, init] = upstream.mock.calls[0]!
      expect(url).toBe('http://magpie.example:3425/v1/chat/completions')
      expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'group/deepseek-flash' })
      const headers = new Headers(init?.headers)
      expect(headers.get('authorization')).toBe('Bearer test-gateway-key')
      expect(headers.get('user-agent')).toMatch(/^DreamHorse\b/)
      expect(headers.get('x-magpie-session')).toMatch(/^[0-9a-f]{64}$/)
    } finally {
      vi.unstubAllGlobals()
      await app.close()
    }
  })

  test('local Magpie is usable without a key, while a remote gateway still requires one', async () => {
    const app = await makeApp({ env: env({ MAGPIE_ENABLED: '1', MAGPIE_BASE_URL: '' }) })
    const upstream = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({
        id: 'magpie-local-reply',
        choices: [{ message: { role: 'assistant', content: 'Local Magpie reply' }, finish_reason: 'stop' }],
      }))
    try {
      const settingsUrl = '/api/settings/providers'
      const initial = await app.inject({ url: settingsUrl })
      expect(initial.json().modules.agentLlm.providers).toContainEqual(expect.objectContaining({
        id: 'magpie',
        added: false,
        hasKey: false,
        keySource: 'none',
        effectiveEnabled: true,
        authOptional: true,
        baseUrl: 'http://127.0.0.1:3425/v1',
      }))

      const saved = await app.inject({
        method: 'PUT',
        url: settingsUrl,
        payload: { agentLlm: { defaultProvider: 'magpie' } },
      })
      expect(saved.statusCode).toBe(200)
      expect(saved.json().modules.agentLlm.defaultProvider).toBe('magpie')
      expect(saved.json().modules.agentLlm.providers).toContainEqual(expect.objectContaining({
        id: 'magpie', added: true,
      }))
      expect(app.agentLlm.defaultProvider).toBe('magpie')
      expect(app.agentLlm.providers.has('magpie')).toBe(true)

      vi.stubGlobal('fetch', upstream)
      const model = app.agentLlm.providers.get('magpie')!.model(undefined, {
        dramaId: 'drama', userId: 'user', sessionId: 'session',
      })
      expect((await generateText({ model, prompt: 'Hi' })).text).toBe('Local Magpie reply')
      const headers = new Headers(upstream.mock.calls[0]?.[1]?.headers)
      expect(headers.get('authorization')).toBe('Bearer magpie-dreamloom')

      const remoteWithoutKey = await app.inject({
        method: 'PUT',
        url: settingsUrl,
        payload: { agentLlm: { providers: { magpie: {
          baseUrl: 'https://magpie.example/v1',
        } } } },
      })
      expect(remoteWithoutKey.statusCode).toBe(400)
      expect(app.agentLlm.defaultProvider).toBe('magpie')
      expect(app.agentLlm.providers.has('magpie')).toBe(true)

      const disableDefault = await app.inject({
        method: 'PUT',
        url: settingsUrl,
        payload: { agentLlm: { providers: { magpie: { enabled: false } } } },
      })
      expect(disableDefault.statusCode).toBe(400)

      const disabled = await app.inject({
        method: 'PUT',
        url: settingsUrl,
        payload: { agentLlm: {
          defaultProvider: 'openai',
          providers: { magpie: { enabled: false } },
        } },
      })
      expect(disabled.statusCode).toBe(200)
      expect(app.agentLlm.providers.has('magpie')).toBe(false)
    } finally {
      vi.unstubAllGlobals()
      await app.close()
    }
  })

  test('discovers Magpie and lists models and routing groups without changing the registry', async () => {
    const app = await makeApp({ env: env({ MAGPIE_ENABLED: '1' }) })
    const providers = app.agentLlm.providers
    const upstream = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.endsWith('/api/hello')) return Response.json({ name: 'magpie', version: 'test' })
      return Response.json({ data: [
        { id: 'group/deepseek-flash' },
        { id: 'deepseek/deepseek-flash', name: 'DeepSeek Flash' },
        { id: 'group/deepseek-flash' },
        { name: 'No model ID' },
      ] })
    })
    try {
      vi.stubGlobal('fetch', upstream)
      const catalog = await app.inject({ url: '/api/settings/providers/magpie/catalog' })
      expect(catalog.statusCode).toBe(200)
      expect(catalog.json()).toEqual({
        status: 'ready',
        models: [
          { id: 'group/deepseek-flash', name: 'group/deepseek-flash' },
          { id: 'deepseek/deepseek-flash', name: 'DeepSeek Flash' },
        ],
      })
      expect(upstream.mock.calls.map(([url]) => url)).toEqual([
        'http://127.0.0.1:3425/api/hello',
        'http://127.0.0.1:3425/v1/models',
      ])
      expect(new Headers(upstream.mock.calls[1]?.[1]?.headers).get('authorization')).toBe('Bearer magpie-dreamloom')
      expect(app.agentLlm.providers).toBe(providers)

      upstream.mockRejectedValueOnce(new TypeError('fetch failed'))
      const unreachable = await app.inject({ url: '/api/settings/providers/magpie/catalog' })
      expect(unreachable.json()).toEqual({ status: 'unreachable', models: [] })
    } finally {
      vi.unstubAllGlobals()
      await app.close()
    }
  })

  test('hides Magpie settings and discovery when the local gateway capability is disabled', async () => {
    const app = await makeApp({ env: env({ MAGPIE_API_KEY: 'unused-magpie-key' }) })
    try {
      const settingsUrl = '/api/settings/providers'
      const settings = await app.inject({ url: settingsUrl })
      expect(settings.json().modules.agentLlm.providers).not.toContainEqual(expect.objectContaining({ id: 'magpie' }))
      expect((await app.inject({ url: `${settingsUrl}/magpie/catalog` })).statusCode).toBe(404)
      const update = await app.inject({
        method: 'PUT',
        url: settingsUrl,
        payload: { agentLlm: { providers: { magpie: { apiKey: 'key' } } } },
      })
      expect(update.statusCode).toBe(400)
    } finally {
      await app.close()
    }
  })

  test('settings survive a restart and override env', async () => {
    const dir = tempDir()
    const dbPath = join(dir, 'app.db')
    const first = await makeApp({ dir, dbPath })
    try {
      const res = await first.inject({
        method: 'PUT',
        url: '/api/settings/providers',
        payload: {
          imageGen: {
            defaultProvider: 'seedream',
            providers: { seedream: { apiKey: 'persisted-ark-key' } },
          },
        },
      })
      expect(res.statusCode).toBe(200)
    } finally {
      await first.close()
    }

    const second = await makeApp({ dir, dbPath })
    try {
      expect(second.imageGen.providers.has('seedream')).toBe(true)
      expect(second.imageGen.defaultProvider).toBe('seedream')
      const res = await second.inject({ method: 'GET', url: '/api/settings/providers' })
      expect(res.body).not.toContain('persisted-ark-key')
      const seedream = res
        .json()
        .modules.imageGen.providers.find((p: { id: string }) => p.id === 'seedream')
      expect(seedream).toMatchObject({ added: true, hasKey: true, keySource: 'settings' })
    } finally {
      await second.close()
    }
  })

  test('ships brand-only provider labels (no Chinese annotations in the payload)', async () => {
    // 模块标题/描述由 web 语言包负责(切语言即时生效),payload 不再带一份;
    // 服务商名是品牌名,必须与界面语言无关,且不带中文括号注。
    const app = await makeApp()
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/settings/providers',
        headers: { 'accept-language': 'en-US,en;q=0.9' },
      })
      const body = res.json()
      expect(body.modules.imageGen).not.toHaveProperty('label')
      expect(body.modules.imageGen).not.toHaveProperty('description')
      const seedream = body.modules.imageGen.providers.find((p: { id: string }) => p.id === 'seedream')
      expect(seedream.label).toBe('Seedream')
      expect(body.modules.videoGen.providers.map((p: { label: string }) => p.label)).toEqual([
        'Seedance 2.5',
        'Kling 4.0',
        'Gemini Omni 1.2 Flash',
        'MiniMax H3',
        'HappyWan',
        'PixVerse',
        'Runway',
        'Higgsfield',
      ])
      expect(res.body).not.toContain('火山方舟')
    } finally {
      await app.close()
    }
  })

  test('rejects new LibTV settings and no longer exposes its authorization routes', async () => {
    const app = await makeApp()
    try {
      const result = await app.inject({
        method: 'PUT',
        url: '/api/settings/providers',
        payload: { videoGen: { providers: { libtv: { added: true } } } },
      })
      expect(result.statusCode).toBe(400)
      expect(app.hasRoute({ method: 'POST', url: '/api/settings/providers/libtv/authorize' })).toBe(false)
      expect(app.hasRoute({ method: 'GET', url: '/api/settings/providers/libtv/callback' })).toBe(false)
      expect(app.hasRoute({ method: 'GET', url: '/api/settings/providers/libtv/projects' })).toBe(false)
      expect(app.hasRoute({ method: 'DELETE', url: '/api/settings/providers/libtv/connection' })).toBe(false)
    } finally {
      await app.close()
    }
  })

  test('ignores saved LibTV settings and falls back to available providers on restart', async () => {
    const dir = tempDir()
    const options = {
      dir, dbPath: join(dir, 'app.db'),
      env: env({ ARK_API_KEY: 'ark-key', IMAGE_GEN_DEFAULT_PROVIDER: 'libtv', VIDEO_GEN_DEFAULT_PROVIDER: 'libtv' }),
    }
    const projectId = '95336c8227484b99a408e3a32341c9ff'
    const first = await makeApp(options)
    try {
      await first.db.insert(providerSettings).values({
        id: 'global', dramaId: 'local', userId: LOCAL_USER_ID, updatedAt: Date.now(),
        payload: encryptSettings(KEY, {
          libtv: { apiKey: 'legacy-libtv-token', projectId },
          imageGen: {
            defaultProvider: 'libtv',
            modelDefaults: { edit: { provider: 'libtv', model: 'doubao-seedream-5-5' } },
            providers: { libtv: { added: true }, openai: { added: true, apiKey: 'saved-openai-key' } },
          },
          videoGen: {
            defaultProvider: 'libtv',
            providers: { libtv: { added: true, model: 'magi-2', apiKey: 'legacy-libtv-token', projectId } },
          },
        }),
      })
    } finally {
      await first.close()
    }
    const restored = await makeApp(options)
    try {
      const view = await restored.inject('/api/settings/providers')
      const { modules, warnings } = view.json()
      expect(warnings).toEqual([])
      expect(view.body).not.toMatch(/libtv/i)
      expect(modules.imageGen.providers).toContainEqual(expect.objectContaining({ id: 'openai', keySource: 'settings' }))
      expect(modules.imageGen.modelDefaults).toEqual({})
      expect(restored.imageGen.defaultProvider).toBe('openai')
      expect(restored.videoGen.defaultProvider).toBe('seedance')
      expect(restored.videoGen.referencePublisher).toBeUndefined()
    } finally {
      await restored.close()
    }
  })

  test('default-provider validation error follows the request language', async () => {
    const app = await makeApp()
    try {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/settings/providers',
        headers: { 'accept-language': 'en' },
        payload: { imageGen: { providers: { openai: { enabled: false } } } },
      })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.message).toBe(
        'Image Generation: the default provider "openai" is disabled or has no API key',
      )
    } finally {
      await app.close()
    }
  })

  test('unreadable saved settings warn in the request language', async () => {
    const dir = tempDir()
    const dbPath = join(dir, 'app.db')
    const first = await makeApp({ dir, dbPath })
    try {
      await first.inject({
        method: 'PUT',
        url: '/api/settings/providers',
        payload: { imageGen: { providers: { openai: { apiKey: 'broken-key' } } } },
      })
      // 用另一把 key 重启:payload 解不开 → 警告 + 回落到环境变量。
      await first.close()
      const otherKey = Buffer.alloc(32, 9)
      const second = await buildServer({
        dbPath,
        assetStorage: createLocalObjectStorage(dir),
        providerEnv: env(),
        providerSettingsKey: otherKey,
        imageGen: createImageGenProvidersFromEnv(env()),
        videoGen: createVideoGenProvidersFromEnv(env()),
        agentLlm: createAgentLlmProvidersFromEnv(env()),
      })
      try {
        const zh = await second.inject({ method: 'GET', url: '/api/settings/providers' })
        expect(zh.json().warnings[0]).toContain('无法读取已保存的 API 设置')

        const en = await second.inject({
          method: 'GET',
          url: '/api/settings/providers',
          headers: { 'accept-language': 'en' },
        })
        expect(en.json().warnings[0]).toContain('Could not read the saved API settings')
      } finally {
        await second.close()
      }
    } finally {
      await first.close()
    }
  })

  test('rejects non-http base URLs and unknown providers', async () => {
    const app = await makeApp()
    try {
      const badUrl = await app.inject({
        method: 'PUT',
        url: '/api/settings/providers',
        payload: { imageGen: { providers: { openai: { baseUrl: 'ftp://example.com' } } } },
      })
      expect(badUrl.statusCode).toBe(400)

      const unknown = await app.inject({
        method: 'PUT',
        url: '/api/settings/providers',
        payload: { imageGen: { providers: { nope: { apiKey: 'x' } } } },
      })
      expect(unknown.statusCode).toBe(400)
    } finally {
      await app.close()
    }
  })
})
