import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { LanguageModel } from 'ai'
import type { AgentLlmProvider } from './types.js'

export const OPENAI_DEFAULT_BASE_URL = 'https://api.openai.com/v1'
export const OPENAI_DEFAULT_MODEL = 'gpt-5'

export function createOpenAILlmProvider(opts: {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
  fetch?: typeof fetch
}): AgentLlmProvider {
  const factory = createOpenAICompatible({
    name: 'openai',
    baseURL: opts.baseUrl ?? OPENAI_DEFAULT_BASE_URL,
    apiKey: opts.apiKey,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  })
  const defaultModel = opts.defaultModel ?? OPENAI_DEFAULT_MODEL
  return {
    id: 'openai',
    capabilities: {
      models: [defaultModel],
      toolCalling: true,
      nativeFileMediaTypes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
    },
    model(modelId?: string): LanguageModel {
      return factory.chatModel(modelId ?? defaultModel)
    },
  }
}
