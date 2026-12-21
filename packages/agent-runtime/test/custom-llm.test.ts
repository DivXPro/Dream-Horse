import { generateText } from 'ai'
import { afterEach, expect, test, vi } from 'vitest'
import { createAgentLlmProvidersFromEnv } from '../src/index.js'

afterEach(() => vi.unstubAllGlobals())

test('uses Chat Completions with a custom OpenAI provider ahead of implicit Magpie', async () => {
  const fetchFn = vi.fn(async (_url: unknown, _init?: RequestInit) => Response.json({
    id: 'reply',
    object: 'chat.completion',
    created: 1,
    model: 'proxy-model',
    choices: [{ index: 0, message: { role: 'assistant', content: 'OpenAI proxy response' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  }))
  vi.stubGlobal('fetch', fetchFn)

  const config = createAgentLlmProvidersFromEnv({ MAGPIE_ENABLED: '1' }, [{
    id: 'custom-openai',
    label: 'Local gateway',
    protocol: 'openai',
    baseUrl: 'https://proxy.example/openai/v1/',
    apiKey: 'openai-test-key',
    model: 'proxy-model',
  }])
  expect(config.defaultProvider).toBe('custom-openai')
  const provider = config.providers.get('custom-openai')!
  expect(provider).toMatchObject({
    id: 'custom-openai',
    label: 'Local gateway',
    capabilities: { models: ['proxy-model'], toolCalling: true },
  })
  expect((await generateText({ model: provider.model(), prompt: 'Hello' })).text).toBe('OpenAI proxy response')
  expect(fetchFn).toHaveBeenCalledTimes(1)
  const [url, request] = fetchFn.mock.calls[0]!
  expect(url).toBe('https://proxy.example/openai/v1/chat/completions')
  expect(new Headers(request?.headers).get('authorization')).toBe('Bearer openai-test-key')
  expect(request?.redirect).toBe('error')
  expect(JSON.parse(String(request?.body)).model).toBe('proxy-model')
})

test.each([
  'https://proxy.example/anthropic',
  'https://proxy.example/anthropic/v1/',
])('uses Messages with a custom Anthropic provider at %s', async (baseUrl) => {
  const fetchFn = vi.fn(async (_url: unknown, _init?: RequestInit) => Response.json({
    id: 'reply',
    type: 'message',
    role: 'assistant',
    model: 'proxy-claude',
    content: [{ type: 'text', text: 'Anthropic proxy response' }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  }))
  vi.stubGlobal('fetch', fetchFn)

  const config = createAgentLlmProvidersFromEnv({
    DEEPSEEK_API_KEY: 'deepseek-test-key',
    AGENT_LLM_DEFAULT_PROVIDER: 'custom-anthropic',
  }, [{
    id: 'custom-anthropic',
    label: 'Anthropic gateway',
    protocol: 'anthropic',
    baseUrl,
    apiKey: 'anthropic-test-key',
    model: 'proxy-claude',
  }])
  expect(config.defaultProvider).toBe('custom-anthropic')
  const provider = config.providers.get('custom-anthropic')!
  expect((await generateText({ model: provider.model(), prompt: 'Hello' })).text).toBe('Anthropic proxy response')
  expect(fetchFn).toHaveBeenCalledTimes(1)
  const [url, request] = fetchFn.mock.calls[0]!
  expect(url).toBe('https://proxy.example/anthropic/v1/messages')
  expect(new Headers(request?.headers).get('x-api-key')).toBe('anthropic-test-key')
  expect(request?.redirect).toBe('error')
  expect(JSON.parse(String(request?.body)).model).toBe('proxy-claude')
})

test('custom providers expose native image input only when explicitly enabled', () => {
  const config = createAgentLlmProvidersFromEnv({}, [{
    id: 'custom-text',
    label: 'Text gateway',
    protocol: 'openai',
    baseUrl: 'https://text.example/v1',
    apiKey: 'text-key',
    model: 'text-model',
  }, {
    id: 'custom-vision',
    label: 'Vision gateway',
    protocol: 'anthropic',
    baseUrl: 'https://vision.example/v1',
    apiKey: 'vision-key',
    model: 'vision-model',
    supportsImageInput: true,
  }])

  expect(config.providers.get('custom-text')?.capabilities.nativeFileMediaTypes).toBeUndefined()
  expect(config.providers.get('custom-vision')?.capabilities.nativeFileMediaTypes).toEqual([
    'image/png', 'image/jpeg', 'image/gif', 'image/webp',
  ])
})
