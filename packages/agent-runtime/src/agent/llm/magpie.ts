import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { llmSessionId } from './session-id.js'
import type { AgentLlmProvider } from './types.js'

export const MAGPIE_DEFAULT_BASE_URL = 'http://127.0.0.1:3425/v1'
export const MAGPIE_DEFAULT_MODEL = 'group/deepseek-flash'
const MAGPIE_LOCAL_KEY = 'magpie-dreamloom'

export function isMagpieEnabled(env: Record<string, string | undefined>): boolean {
  return env['MAGPIE_ENABLED'] === '1'
}

export function isMagpieLoopbackBaseUrl(baseUrl?: string | null): boolean {
  try {
    const { hostname, protocol } = new URL(baseUrl || MAGPIE_DEFAULT_BASE_URL)
    return (protocol === 'http:' || protocol === 'https:') &&
      (hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]')
  } catch {
    return false
  }
}

export function magpieApiKeyFor(baseUrl: string | undefined, configured?: string): string | undefined {
  return configured || (isMagpieLoopbackBaseUrl(baseUrl) ? MAGPIE_LOCAL_KEY : undefined)
}

export function createMagpieLlmProvider(options: {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
}): AgentLlmProvider {
  const defaultModel = options.defaultModel ?? MAGPIE_DEFAULT_MODEL
  return {
    id: 'magpie',
    capabilities: { models: [defaultModel], toolCalling: true },
    model(modelId = defaultModel, scope) {
      return createOpenAICompatible({
        name: 'magpie',
        apiKey: options.apiKey,
        baseURL: options.baseUrl ?? MAGPIE_DEFAULT_BASE_URL,
        ...(scope ? { headers: { 'x-magpie-session': llmSessionId(scope) } } : {}),
        fetch: (input, init) => {
          const headers = new Headers(init?.headers)
          headers.set('user-agent', 'DreamHorse')
          return fetch(input, { ...init, headers })
        },
      }).chatModel(modelId)
    },
  }
}
