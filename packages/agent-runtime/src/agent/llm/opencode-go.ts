import { randomUUID } from 'node:crypto'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { llmSessionId } from './session-id.js'
import type { AgentLlmProvider } from './types.js'

export const OPENCODE_GO_DEFAULT_BASE_URL = 'https://opencode.ai/inference/go/openai/v1'
export const OPENCODE_GO_DEFAULT_MODEL = 'deepseek-v4.1-flash'

export function createOpenCodeGoLlmProvider(options: {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
}): AgentLlmProvider {
  const defaultModel = options.defaultModel ?? OPENCODE_GO_DEFAULT_MODEL
  return {
    id: 'opencode-go',
    capabilities: { models: [defaultModel], toolCalling: true },
    model(modelId = defaultModel, scope) {
      const sessionId = scope ? llmSessionId(scope) : randomUUID()
      return createOpenAICompatible({
        name: 'opencode-go',
        apiKey: options.apiKey,
        baseURL: options.baseUrl ?? OPENCODE_GO_DEFAULT_BASE_URL,
        headers: {
          'user-agent': 'DreamHorse',
          'x-opencode-session': `ses_${sessionId}`,
        },
      }).chatModel(modelId)
    },
  }
}
