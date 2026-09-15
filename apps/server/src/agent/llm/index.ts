import { createAnthropicLlmProvider } from './anthropic.js'
import { createDeepSeekLlmProvider } from './deepseek.js'
import { createMiniMaxLlmProvider } from './minimax.js'
import type { AgentLlmEnvConfig, AgentLlmProvider } from './types.js'

export type { AgentLlmEnvConfig, AgentLlmProvider } from './types.js'

/**
 * Enable agent LLM providers from env. A provider appears only when its API
 * key is set — the server boots fine with none configured (the chat route
 * then replies PROVIDER_NOT_CONFIGURED).
 *
 *   AGENT_LLM_DEFAULT_PROVIDER = deepseek | minimax | anthropic
 *   DEEPSEEK_API_KEY   (+ DEEPSEEK_BASE_URL, AGENT_DEEPSEEK_MODEL)
 *   MINIMAX_API_KEY    (+ MINIMAX_BASE_URL, AGENT_MINIMAX_MODEL)
 *   ANTHROPIC_API_KEY  (+ ANTHROPIC_BASE_URL, AGENT_ANTHROPIC_MODEL)
 *
 * Without AGENT_LLM_DEFAULT_PROVIDER the fallback default follows
 * registration order — DeepSeek first, as the primary agent model.
 */
export function createAgentLlmProvidersFromEnv(
  env: Record<string, string | undefined>,
): AgentLlmEnvConfig {
  const providers = new Map<string, AgentLlmProvider>()

  if (env['DEEPSEEK_API_KEY']) {
    providers.set('deepseek', createDeepSeekLlmProvider({
      apiKey: env['DEEPSEEK_API_KEY'],
      ...(env['DEEPSEEK_BASE_URL'] ? { baseUrl: env['DEEPSEEK_BASE_URL'] } : {}),
      ...(env['AGENT_DEEPSEEK_MODEL'] ? { defaultModel: env['AGENT_DEEPSEEK_MODEL'] } : {}),
    }))
  }
  if (env['MINIMAX_API_KEY']) {
    providers.set('minimax', createMiniMaxLlmProvider({
      apiKey: env['MINIMAX_API_KEY'],
      ...(env['MINIMAX_BASE_URL'] ? { baseUrl: env['MINIMAX_BASE_URL'] } : {}),
      ...(env['AGENT_MINIMAX_MODEL'] ? { defaultModel: env['AGENT_MINIMAX_MODEL'] } : {}),
    }))
  }
  if (env['ANTHROPIC_API_KEY']) {
    providers.set('anthropic', createAnthropicLlmProvider({
      apiKey: env['ANTHROPIC_API_KEY'],
      ...(env['ANTHROPIC_BASE_URL'] ? { baseUrl: env['ANTHROPIC_BASE_URL'] } : {}),
      ...(env['AGENT_ANTHROPIC_MODEL'] ? { defaultModel: env['AGENT_ANTHROPIC_MODEL'] } : {}),
    }))
  }

  const defaultProvider = env['AGENT_LLM_DEFAULT_PROVIDER']
  if (defaultProvider !== undefined && defaultProvider !== '') {
    if (!providers.has(defaultProvider)) {
      throw new Error(
        `AGENT_LLM_DEFAULT_PROVIDER "${defaultProvider}" has no API key configured (or is not a known provider)`,
      )
    }
    return { providers, defaultProvider }
  }
  const first = providers.keys().next().value
  return { providers, ...(first ? { defaultProvider: first } : {}) }
}
