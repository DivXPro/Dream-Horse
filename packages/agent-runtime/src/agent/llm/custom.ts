import { z } from 'zod'
import { createAnthropicLlmProvider } from './anthropic.js'
import { createOpenAILlmProvider } from './openai.js'
import type { AgentLlmProvider } from './types.js'

export const customAgentLlmProviderSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  protocol: z.enum(['openai', 'anthropic']),
  baseUrl: z.string().min(1),
  apiKey: z.string().min(1),
  model: z.string().min(1),
})

export type CustomAgentLlmProviderConfig = z.infer<typeof customAgentLlmProviderSchema>

export function normalizeCustomAgentBaseUrl(config: Pick<CustomAgentLlmProviderConfig, 'baseUrl' | 'protocol'>): string {
  const url = new URL(config.baseUrl)
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) {
    throw new Error('Custom Agent provider Base URL must be HTTP(S) without credentials, a query or a fragment')
  }
  const path = url.pathname.replace(/\/+$/, '')
  if (config.protocol === 'anthropic' && !path.endsWith('/v1')) url.pathname = `${path}/v1`
  return url.href.replace(/\/+$/, '')
}

const fetchWithoutRedirects: typeof fetch = (input, init) => fetch(input, { ...init, redirect: 'error' })

export function createCustomAgentLlmProvider(config: CustomAgentLlmProviderConfig): AgentLlmProvider {
  const options = {
    apiKey: config.apiKey,
    baseUrl: normalizeCustomAgentBaseUrl(config),
    defaultModel: config.model,
    fetch: fetchWithoutRedirects,
  }
  const provider = config.protocol === 'openai'
    ? createOpenAILlmProvider(options)
    : createAnthropicLlmProvider(options)
  return {
    ...provider,
    id: config.id,
    label: config.label,
    // Compatible gateways may expose text-only models. Keep attachment handling
    // on the existing OCR path until the actual model capabilities are known.
    capabilities: { models: provider.capabilities.models, toolCalling: true },
  }
}
