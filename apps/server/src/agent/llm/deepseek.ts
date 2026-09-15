import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { LanguageModel } from 'ai'
import type { AgentLlmProvider } from './types.js'

export const DEEPSEEK_DEFAULT_BASE_URL = 'https://api.deepseek.com/v1'
export const DEEPSEEK_DEFAULT_MODEL = 'deepseek-flash'

export function createDeepSeekLlmProvider(opts: {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
}): AgentLlmProvider {
  const factory = createOpenAICompatible({
    name: 'deepseek',
    baseURL: opts.baseUrl ?? DEEPSEEK_DEFAULT_BASE_URL,
    apiKey: opts.apiKey,
  })
  const defaultModel = opts.defaultModel ?? DEEPSEEK_DEFAULT_MODEL
  return {
    id: 'deepseek',
    capabilities: { models: [defaultModel], toolCalling: true },
    model(modelId?: string): LanguageModel {
      return factory.chatModel(modelId ?? defaultModel)
    },
  }
}
