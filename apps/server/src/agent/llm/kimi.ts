import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { LanguageModel } from 'ai'
import type { AgentLlmProvider } from './types.js'

export const KIMI_DEFAULT_BASE_URL = 'https://api.moonshot.cn/v1'
export const KIMI_DEFAULT_MODEL = 'kimi-k2.6'

/**
 * Moonshot Kimi exposes an OpenAI-compatible Chat Completions API. The
 * mainland endpoint is the default; set KIMI_BASE_URL to
 * https://api.moonshot.ai/v1 for the international platform.
 */
export function createKimiLlmProvider(opts: {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
}): AgentLlmProvider {
  const factory = createOpenAICompatible({
    name: 'kimi',
    baseURL: opts.baseUrl ?? KIMI_DEFAULT_BASE_URL,
    apiKey: opts.apiKey,
  })
  const defaultModel = opts.defaultModel ?? KIMI_DEFAULT_MODEL
  return {
    id: 'kimi',
    capabilities: { models: [defaultModel], toolCalling: true },
    model(modelId?: string): LanguageModel {
      return factory.chatModel(modelId ?? defaultModel)
    },
  }
}
