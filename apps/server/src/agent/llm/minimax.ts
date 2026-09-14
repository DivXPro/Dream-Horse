import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { LanguageModel } from 'ai'
import type { AgentLlmProvider } from './types.js'

export const MINIMAX_DEFAULT_BASE_URL = 'https://api.minimaxi.com/v1'
export const MINIMAX_DEFAULT_MODEL = 'MiniMax-M2'

export function createMiniMaxLlmProvider(opts: {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
}): AgentLlmProvider {
  const factory = createOpenAICompatible({
    name: 'minimax',
    baseURL: opts.baseUrl ?? MINIMAX_DEFAULT_BASE_URL,
    apiKey: opts.apiKey,
  })
  const defaultModel = opts.defaultModel ?? MINIMAX_DEFAULT_MODEL
  return {
    id: 'minimax',
    capabilities: { models: [defaultModel], toolCalling: true },
    model(modelId?: string): LanguageModel {
      return factory.chatModel(modelId ?? defaultModel)
    },
  }
}
