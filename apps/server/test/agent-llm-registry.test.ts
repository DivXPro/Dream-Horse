import { describe, expect, test } from 'vitest'
import { generateText, stepCountIs, tool } from 'ai'
import { z } from 'zod'
import { createAgentLlmProvidersFromEnv } from '@dreamloom/agent-runtime'
import { createGoogleLlmProvider } from '@dreamloom/agent-runtime/agent/llm/google'
import { normalizeKimiBaseUrl } from '@dreamloom/agent-runtime/agent/llm/kimi'

describe('createAgentLlmProvidersFromEnv', () => {
  test('no keys → empty registry, no default', () => {
    const cfg = createAgentLlmProvidersFromEnv({})
    expect(cfg.providers.size).toBe(0)
    expect(cfg.defaultProvider).toBeUndefined()
  })

  test('each key enables exactly its provider, deepseek first as primary', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      KIMI_API_KEY: 'k',
      ANTHROPIC_API_KEY: 'b',
      OPENAI_API_KEY: 'o',
      DEEPSEEK_API_KEY: 'c',
    })
    expect([...cfg.providers.keys()]).toEqual(['deepseek', 'openai', 'anthropic', 'kimi'])
    expect(cfg.defaultProvider).toBe('deepseek')
  })

  test('without deepseek key the fallback default follows registration order', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      KIMI_API_KEY: 'k',
      ANTHROPIC_API_KEY: 'b',
      OPENAI_API_KEY: 'o',
    })
    expect(cfg.defaultProvider).toBe('openai')
  })

  test('AGENT_LLM_DEFAULT_PROVIDER overrides the default', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      ANTHROPIC_API_KEY: 'b',
      KIMI_API_KEY: 'k',
      AGENT_LLM_DEFAULT_PROVIDER: 'anthropic',
    })
    expect(cfg.defaultProvider).toBe('anthropic')
  })

  test('default provider without its key throws', () => {
    expect(() =>
      createAgentLlmProvidersFromEnv({ AGENT_LLM_DEFAULT_PROVIDER: 'kimi' }),
    ).toThrow(/AGENT_LLM_DEFAULT_PROVIDER/)
  })

  test('Gemini API key enables Google with the configured model followed by the built-in catalog', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      GEMINI_API_KEY: 'gemini-key',
      AGENT_GOOGLE_MODEL: 'gemini-4-carbon',
      AGENT_LLM_DEFAULT_PROVIDER: 'google',
    })
    expect(cfg.defaultProvider).toBe('google')
    expect(cfg.providers.get('google')?.capabilities).toMatchObject({
      models: ['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen'],
      toolCalling: true,
    })
  })

  test('Google sends native tool calls and replays the Gemini thought signature on the tool result turn', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const signature = 'dGhvdWdodC1zaWduYXR1cmU='
    const provider = createGoogleLlmProvider({
      apiKey: 'test-key',
      baseUrl: 'https://gemini.example/v1beta',
      fetch: async (url, init) => {
        calls.push({ url: String(url), ...(init ? { init } : {}) })
        const parts = calls.length === 1
          ? [{ functionCall: { name: 'lookup', args: { name: 'Seaside' } }, thoughtSignature: signature }]
          : [{ text: 'Found Seaside.' }]
        return Response.json({
          candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, totalTokenCount: 14 },
        })
      },
    })
    const result = await generateText({
      model: provider.model(),
      prompt: 'Find Seaside.',
      stopWhen: stepCountIs(2),
      tools: {
        lookup: tool({
          inputSchema: z.object({ name: z.string() }),
          execute: async ({ name }) => ({ found: name }),
        }),
      },
    })
    expect(result.text).toBe('Found Seaside.')
    expect(calls[0]?.url).toBe('https://gemini.example/v1beta/models/gemini-4-neon:generateContent')
    expect(new Headers(calls[0]?.init?.headers).get('x-goog-api-key')).toBe('test-key')
    const body = JSON.parse(String(calls[1]?.init?.body))
    expect(body.contents).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'model', parts: expect.arrayContaining([
        expect.objectContaining({
          functionCall: expect.objectContaining({ name: 'lookup', args: { name: 'Seaside' } }),
          thoughtSignature: signature,
        }),
      ]) }),
      expect.objectContaining({ parts: expect.arrayContaining([
        expect.objectContaining({ functionResponse: expect.objectContaining({ name: 'lookup' }) }),
      ]) }),
    ]))
  })

  test('OpenCode Go supports a model override and preserves the existing fallback order', () => {
    const defaults = createAgentLlmProvidersFromEnv({ OPENCODE_GO_API_KEY: 'go-key' })
    expect(defaults.defaultProvider).toBe('opencode-go')
    expect(defaults.providers.get('opencode-go')?.capabilities).toEqual({
      models: ['deepseek-v4.1-flash'],
      toolCalling: true,
    })

    const custom = createAgentLlmProvidersFromEnv({
      DEEPSEEK_API_KEY: 'deepseek-key',
      OPENCODE_GO_API_KEY: 'go-key',
      AGENT_OPENCODE_GO_MODEL: 'glm-5.3-flash',
    })
    expect(custom.defaultProvider).toBe('deepseek')
    expect(custom.providers.get('opencode-go')?.capabilities.models).toEqual(['glm-5.3-flash'])
  })

  test('Magpie requires the local gateway capability and defaults to the DeepSeek Flash routing group', () => {
    expect(createAgentLlmProvidersFromEnv({ MAGPIE_API_KEY: 'magpie-dreamloom' }).providers.has('magpie')).toBe(false)

    const defaults = createAgentLlmProvidersFromEnv({ MAGPIE_ENABLED: '1' })
    expect(defaults.defaultProvider).toBe('magpie')
    expect(defaults.providers.get('magpie')?.capabilities).toEqual({
      models: ['group/deepseek-flash'],
      toolCalling: true,
    })

    const custom = createAgentLlmProvidersFromEnv({
      OPENCODE_GO_API_KEY: 'go-key',
      MAGPIE_ENABLED: '1',
      MAGPIE_API_KEY: 'magpie-dreamloom',
      AGENT_MAGPIE_MODEL: 'group/other-models',
    })
    expect(custom.defaultProvider).toBe('opencode-go')
    expect(custom.providers.get('magpie')?.capabilities.models).toEqual(['group/other-models'])

    expect(createAgentLlmProvidersFromEnv({
      MAGPIE_ENABLED: '1',
      MAGPIE_BASE_URL: 'https://magpie.example/v1',
    }).providers.has('magpie')).toBe(false)
  })

  test('Kimi Code base URL gets exactly one /v1 suffix', () => {
    expect(normalizeKimiBaseUrl('https://api.kimi.com/coding')).toBe('https://api.kimi.com/coding/v1')
    expect(normalizeKimiBaseUrl('https://api.kimi.com/coding/')).toBe('https://api.kimi.com/coding/v1')
    expect(normalizeKimiBaseUrl('https://api.kimi.com/coding/v1')).toBe('https://api.kimi.com/coding/v1')
    expect(normalizeKimiBaseUrl('https://api.moonshot.cn/anthropic')).toBe(
      'https://api.moonshot.cn/anthropic/v1',
    )
  })

  test('Kimi defaults to k3.1-pro with image input', () => {
    const cfg = createAgentLlmProvidersFromEnv({ KIMI_API_KEY: 'a' })
    expect(cfg.providers.get('kimi')?.capabilities).toMatchObject({
      models: ['k3.1-pro'],
      toolCalling: true,
    })
    expect(cfg.providers.get('kimi')?.capabilities.nativeFileMediaTypes).toContain('image/png')
    expect(cfg.providers.get('kimi')?.providerOptions).toEqual({ anthropic: { effort: 'high' } })
  })

  test('custom Kimi model reaches capabilities; MOONSHOT_API_KEY is accepted', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      MOONSHOT_API_KEY: 'a',
      AGENT_KIMI_MODEL: 'k3.1-pro[1m]',
    })
    expect(cfg.providers.get('kimi')?.capabilities.models).toEqual(['k3.1-pro[1m]'])
  })

  test('OpenAI defaults to gpt-5, AGENT_OPENAI_MODEL overrides', () => {
    const cfg = createAgentLlmProvidersFromEnv({ OPENAI_API_KEY: 'a' })
    expect(cfg.providers.get('openai')?.capabilities).toMatchObject({
      models: ['gpt-5'],
      toolCalling: true,
    })
    const custom = createAgentLlmProvidersFromEnv({
      OPENAI_API_KEY: 'a',
      AGENT_OPENAI_MODEL: 'gpt-5.1',
    })
    expect(custom.providers.get('openai')?.capabilities.models).toEqual(['gpt-5.1'])
  })

  test('deepseek defaults to deepseek-flash, AGENT_DEEPSEEK_MODEL overrides', () => {
    const cfg = createAgentLlmProvidersFromEnv({ DEEPSEEK_API_KEY: 'a' })
    expect(cfg.providers.get('deepseek')?.capabilities).toEqual({
      models: ['deepseek-flash'],
      toolCalling: true,
    })
    const custom = createAgentLlmProvidersFromEnv({
      DEEPSEEK_API_KEY: 'a',
      AGENT_DEEPSEEK_MODEL: 'deepseek-v4-pro',
    })
    expect(custom.providers.get('deepseek')?.capabilities.models).toEqual(['deepseek-v4-pro'])
  })
})
