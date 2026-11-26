import { createAnthropicLlmProvider } from './anthropic.js'
import { createCustomAgentLlmProvider } from './custom.js'
import type { CustomAgentLlmProviderConfig } from './custom.js'
import { createDeepSeekLlmProvider } from './deepseek.js'
import { createKimiLlmProvider } from './kimi.js'
import {
  createMagpieLlmProvider,
  isMagpieEnabled,
  magpieApiKeyFor,
} from './magpie.js'
import { createOpenCodeGoLlmProvider } from './opencode-go.js'
import { createOpenAILlmProvider } from './openai.js'
import type { AgentLlmEnvConfig, AgentLlmProvider } from './types.js'

export type { AgentLlmEnvConfig, AgentLlmProvider } from './types.js'

/**
 * Enable agent LLM providers from env. Providers require an API key, except
 * for loopback Magpie. With none configured, chat replies PROVIDER_NOT_CONFIGURED.
 *
 *   AGENT_LLM_DEFAULT_PROVIDER = deepseek | openai | anthropic | kimi | opencode-go | magpie
 *   DEEPSEEK_API_KEY  (+ DEEPSEEK_BASE_URL, AGENT_DEEPSEEK_MODEL)
 *   OPENAI_API_KEY    (+ AGENT_OPENAI_BASE_URL, AGENT_OPENAI_MODEL)
 *   ANTHROPIC_API_KEY (+ ANTHROPIC_BASE_URL, AGENT_ANTHROPIC_MODEL)
 *   KIMI_API_KEY      (+ KIMI_BASE_URL, AGENT_KIMI_MODEL; Kimi Code endpoint)
 *   KIMI_CODE_API_KEY / MOONSHOT_API_KEY are accepted as aliases.
 *   OPENCODE_GO_API_KEY (+ OPENCODE_GO_BASE_URL, AGENT_OPENCODE_GO_MODEL)
 *   MAGPIE_ENABLED=1 (+ MAGPIE_BASE_URL, AGENT_MAGPIE_MODEL; MAGPIE_API_KEY for remote gateways)
 *
 * Without AGENT_LLM_DEFAULT_PROVIDER the fallback default follows
 * registration order — DeepSeek first, as the primary agent model.
 */
export function createAgentLlmProvidersFromEnv(
  env: Record<string, string | undefined>,
  customProviders: readonly CustomAgentLlmProviderConfig[] = [],
): AgentLlmEnvConfig {
  const providers = new Map<string, AgentLlmProvider>()

  if (env['DEEPSEEK_API_KEY']) {
    providers.set('deepseek', createDeepSeekLlmProvider({
      apiKey: env['DEEPSEEK_API_KEY'],
      ...(env['DEEPSEEK_BASE_URL'] ? { baseUrl: env['DEEPSEEK_BASE_URL'] } : {}),
      ...(env['AGENT_DEEPSEEK_MODEL'] ? { defaultModel: env['AGENT_DEEPSEEK_MODEL'] } : {}),
    }))
  }
  const openaiBase = env['AGENT_OPENAI_BASE_URL']
  if (env['OPENAI_API_KEY']) {
    providers.set('openai', createOpenAILlmProvider({
      apiKey: env['OPENAI_API_KEY'],
      ...(openaiBase ? { baseUrl: openaiBase } : {}),
      ...(env['AGENT_OPENAI_MODEL'] ? { defaultModel: env['AGENT_OPENAI_MODEL'] } : {}),
    }))
  }
  if (env['ANTHROPIC_API_KEY']) {
    providers.set('anthropic', createAnthropicLlmProvider({
      apiKey: env['ANTHROPIC_API_KEY'],
      ...(env['ANTHROPIC_BASE_URL'] ? { baseUrl: env['ANTHROPIC_BASE_URL'] } : {}),
      ...(env['AGENT_ANTHROPIC_MODEL'] ? { defaultModel: env['AGENT_ANTHROPIC_MODEL'] } : {}),
    }))
  }
  const kimiKey = env['KIMI_API_KEY'] ?? env['KIMI_CODE_API_KEY'] ?? env['MOONSHOT_API_KEY']
  if (kimiKey) {
    providers.set('kimi', createKimiLlmProvider({
      apiKey: kimiKey,
      ...(env['KIMI_BASE_URL'] ? { baseUrl: env['KIMI_BASE_URL'] } : {}),
      ...(env['AGENT_KIMI_MODEL'] ? { defaultModel: env['AGENT_KIMI_MODEL'] } : {}),
    }))
  }
  if (env['OPENCODE_GO_API_KEY']) {
    providers.set('opencode-go', createOpenCodeGoLlmProvider({
      apiKey: env['OPENCODE_GO_API_KEY'],
      ...(env['OPENCODE_GO_BASE_URL'] ? { baseUrl: env['OPENCODE_GO_BASE_URL'] } : {}),
      ...(env['AGENT_OPENCODE_GO_MODEL'] ? { defaultModel: env['AGENT_OPENCODE_GO_MODEL'] } : {}),
    }))
  }
  for (const config of customProviders) {
    providers.set(config.id, createCustomAgentLlmProvider(config))
  }
  const magpieBaseUrl = env['MAGPIE_BASE_URL']
  const magpieApiKey = magpieApiKeyFor(magpieBaseUrl, env['MAGPIE_API_KEY'])
  if (isMagpieEnabled(env) && magpieApiKey) {
    providers.set('magpie', createMagpieLlmProvider({
      apiKey: magpieApiKey,
      ...(magpieBaseUrl ? { baseUrl: magpieBaseUrl } : {}),
      ...(env['AGENT_MAGPIE_MODEL'] ? { defaultModel: env['AGENT_MAGPIE_MODEL'] } : {}),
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
