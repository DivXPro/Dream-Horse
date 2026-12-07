import { z } from 'zod'
import { createAnthropicLlmProvider } from './anthropic.js'
import { createCustomAgentLlmProvider } from './custom.js'
import type { CustomAgentLlmProviderConfig } from './custom.js'
import { createDeepSeekLlmProvider } from './deepseek.js'
import { createGoogleLlmProvider } from './google.js'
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

const primaryBuiltinIds = ['deepseek', 'openai', 'anthropic', 'kimi', 'opencode-go', 'google'] as const
const builtinIdSchema = z.enum([...primaryBuiltinIds, 'magpie'])
export const builtinAgentLlmProviderSchema = z.object({
  id: builtinIdSchema,
  apiKey: z.string().min(1),
  baseUrl: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
})
export type BuiltinAgentLlmProviderConfig = z.infer<typeof builtinAgentLlmProviderSchema>

const builtins = {
  deepseek: {
    create: createDeepSeekLlmProvider,
    apiKeyEnv: 'DEEPSEEK_API_KEY', baseUrlEnv: 'DEEPSEEK_BASE_URL', modelEnv: 'AGENT_DEEPSEEK_MODEL',
  },
  openai: {
    create: createOpenAILlmProvider,
    apiKeyEnv: 'OPENAI_API_KEY', baseUrlEnv: 'AGENT_OPENAI_BASE_URL', modelEnv: 'AGENT_OPENAI_MODEL',
  },
  anthropic: {
    create: createAnthropicLlmProvider,
    apiKeyEnv: 'ANTHROPIC_API_KEY', baseUrlEnv: 'ANTHROPIC_BASE_URL', modelEnv: 'AGENT_ANTHROPIC_MODEL',
  },
  kimi: {
    create: createKimiLlmProvider,
    apiKeyEnv: 'KIMI_API_KEY', baseUrlEnv: 'KIMI_BASE_URL', modelEnv: 'AGENT_KIMI_MODEL',
  },
  'opencode-go': {
    create: createOpenCodeGoLlmProvider,
    apiKeyEnv: 'OPENCODE_GO_API_KEY', baseUrlEnv: 'OPENCODE_GO_BASE_URL', modelEnv: 'AGENT_OPENCODE_GO_MODEL',
  },
  google: {
    create: createGoogleLlmProvider,
    apiKeyEnv: 'GOOGLE_API_KEY', baseUrlEnv: 'GOOGLE_LLM_BASE_URL', modelEnv: 'AGENT_GOOGLE_MODEL',
  },
  magpie: {
    create: createMagpieLlmProvider,
    apiKeyEnv: 'MAGPIE_API_KEY', baseUrlEnv: 'MAGPIE_BASE_URL', modelEnv: 'AGENT_MAGPIE_MODEL',
  },
}

export function builtinAgentLlmProviderConfigFromEnv(
  id: string,
  env: Record<string, string | undefined>,
): BuiltinAgentLlmProviderConfig | undefined {
  const builtin = builtinIdSchema.safeParse(id)
  if (!builtin.success) return undefined
  const entry = builtins[builtin.data]
  const baseUrl = env[entry.baseUrlEnv]
  const model = env[entry.modelEnv]
  let apiKey = env[entry.apiKeyEnv]
  if (id === 'kimi') apiKey ??= env['KIMI_CODE_API_KEY'] ?? env['MOONSHOT_API_KEY']
  if (id === 'google') apiKey ||= env['GEMINI_API_KEY']
  if (id === 'magpie') {
    if (!isMagpieEnabled(env)) return undefined
    apiKey = magpieApiKeyFor(baseUrl, apiKey)
  }
  if (!apiKey) return undefined
  return { id: builtin.data, apiKey, ...(baseUrl ? { baseUrl } : {}), ...(model ? { model } : {}) }
}

export function createBuiltinAgentLlmProvider(config: BuiltinAgentLlmProviderConfig): AgentLlmProvider {
  return builtins[config.id].create({
    apiKey: config.apiKey,
    ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
    ...(config.model ? { defaultModel: config.model } : {}),
  })
}

/**
 * Enable agent LLM providers from env. Providers require an API key, except
 * for loopback Magpie. With none configured, chat replies PROVIDER_NOT_CONFIGURED.
 *
 *   AGENT_LLM_DEFAULT_PROVIDER = deepseek | openai | anthropic | kimi | opencode-go | google | magpie
 *   DEEPSEEK_API_KEY  (+ DEEPSEEK_BASE_URL, AGENT_DEEPSEEK_MODEL)
 *   OPENAI_API_KEY    (+ AGENT_OPENAI_BASE_URL, AGENT_OPENAI_MODEL)
 *   ANTHROPIC_API_KEY (+ ANTHROPIC_BASE_URL, AGENT_ANTHROPIC_MODEL)
 *   KIMI_API_KEY      (+ KIMI_BASE_URL, AGENT_KIMI_MODEL; Kimi Code endpoint)
 *   KIMI_CODE_API_KEY / MOONSHOT_API_KEY are accepted as aliases.
 *   OPENCODE_GO_API_KEY (+ OPENCODE_GO_BASE_URL, AGENT_OPENCODE_GO_MODEL)
 *   GOOGLE_API_KEY / GEMINI_API_KEY (+ GOOGLE_LLM_BASE_URL, AGENT_GOOGLE_MODEL)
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

  function registerBuiltin(id: BuiltinAgentLlmProviderConfig['id']) {
    const config = builtinAgentLlmProviderConfigFromEnv(id, env)
    if (config) providers.set(id, createBuiltinAgentLlmProvider(config))
  }

  for (const id of primaryBuiltinIds) registerBuiltin(id)
  for (const config of customProviders) {
    providers.set(config.id, createCustomAgentLlmProvider(config))
  }
  registerBuiltin('magpie')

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
