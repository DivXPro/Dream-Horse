import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { createImageGenProvidersFromEnv } from '../src/imagegen/index.js'
import { createVideoGenProvidersFromEnv } from '../src/videogen/index.js'
import { createAgentLlmProvidersFromEnv } from '../src/agent/llm/index.js'
import { providerSettings } from '../src/db/schema.js'
import { decryptSettings } from '../src/settings/crypto.js'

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

describe('provider settings', () => {
  test('GET masks keys and reports the env fallback', async () => {
    const app = await makeApp()
    try {
      const res = await app.inject({ method: 'GET', url: '/api/settings/providers' })
      expect(res.statusCode).toBe(200)
      expect(res.body).not.toContain('env-openai-key')
      const body = res.json()
      const openai = body.modules.imageGen.providers.find((p: { id: string }) => p.id === 'openai')
      expect(openai).toMatchObject({ hasKey: true, keySource: 'env', effectiveEnabled: true })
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
      expect(seedream).toMatchObject({ hasKey: true, keySource: 'settings' })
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
        'Veo 3.1',
        'MiniMax H3',
      ])
      expect(res.body).not.toContain('火山方舟')
    } finally {
      await app.close()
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
