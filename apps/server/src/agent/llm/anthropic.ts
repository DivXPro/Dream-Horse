import { createAnthropic } from '@ai-sdk/anthropic'
import type { LanguageModel } from 'ai'
import type { AgentLlmProvider } from './types.js'

export const ANTHROPIC_DEFAULT_MODEL = 'claude-sonnet-5'

export function createAnthropicLlmProvider(opts: {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
}): AgentLlmProvider {
  const factory = createAnthropic({
    apiKey: opts.apiKey,
    ...(opts.baseUrl ? { baseURL: opts.baseUrl } : {}),
  })
  const defaultModel = opts.defaultModel ?? ANTHROPIC_DEFAULT_MODEL
  return {
    id: 'anthropic',
    capabilities: { models: [defaultModel], toolCalling: true },
    model(modelId?: string): LanguageModel {
      return factory(modelId ?? defaultModel)
    },
  }
}
