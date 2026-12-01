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

type MagpieModel = { id: string; name: string; supportsImageInput?: true }

export type MagpieModelCatalog = {
  status: 'ready' | 'unauthorized' | 'error'
  models: MagpieModel[]
}

export async function readMagpieModels(baseUrl: string, apiKey?: string, signal?: AbortSignal): Promise<MagpieModelCatalog> {
  try {
    const url = new URL(baseUrl)
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/models`
    const key = magpieApiKeyFor(baseUrl, apiKey)
    const timeout = AbortSignal.timeout(2_500)
    const response = await fetch(url.toString(), {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: 'error',
      headers: {
        'user-agent': 'DreamHorse',
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
    })
    if (response.status === 401 || response.status === 403) return { status: 'unauthorized', models: [] }
    if (!response.ok) return { status: 'error', models: [] }
    const body = await response.json() as {
      data?: { id?: unknown; name?: unknown; modalities?: { input?: unknown } }[]
    } | null
    if (!Array.isArray(body?.data)) return { status: 'error', models: [] }
    const models = new Map<string, MagpieModel>()
    for (const model of body.data) {
      const id = model?.id
      if (typeof id !== 'string' || !id || id.length > 200 || models.has(id)) continue
      const name = typeof model.name === 'string' && model.name.trim() ? model.name.trim() : id
      const input = model.modalities?.input
      models.set(id, { id, name, ...(Array.isArray(input) && input.includes('image') ? { supportsImageInput: true } : {}) })
    }
    return { status: 'ready', models: [...models.values()] }
  } catch {
    return { status: 'error', models: [] }
  }
}

export function createMagpieLlmProvider(options: {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
}): AgentLlmProvider {
  const defaultModel = options.defaultModel ?? MAGPIE_DEFAULT_MODEL
  const baseUrl = options.baseUrl ?? MAGPIE_DEFAULT_BASE_URL
  return {
    id: 'magpie',
    capabilities: { models: [defaultModel], toolCalling: true },
    async nativeFileMediaTypesForModel(modelId = defaultModel, signal) {
      const { models } = await readMagpieModels(baseUrl, options.apiKey, signal)
      return models.some(({ id, supportsImageInput }) => id === modelId && supportsImageInput)
        ? ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
        : []
    },
    model(modelId = defaultModel, scope) {
      return createOpenAICompatible({
        name: 'magpie',
        apiKey: options.apiKey,
        baseURL: baseUrl,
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
