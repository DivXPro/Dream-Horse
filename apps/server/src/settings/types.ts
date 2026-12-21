import type { AgentLocale } from '@dreamloom/agent-runtime/i18n/locale'
import type { LocalizedText } from '@dreamloom/agent-runtime/i18n/localized'
import { GOOGLE_LLM_BASE_URL, GOOGLE_LLM_MODELS } from '@dreamloom/agent-runtime/agent/llm/google'
import { MAGPIE_DEFAULT_BASE_URL, MAGPIE_DEFAULT_MODEL } from '@dreamloom/agent-runtime/agent/llm/magpie'
import { OPENCODE_GO_DEFAULT_BASE_URL, OPENCODE_GO_DEFAULT_MODEL } from '@dreamloom/agent-runtime/agent/llm/opencode-go'
import { HIGGSFIELD_BASE_URL } from '../higgsfield/client.js'
import { HIGGSFIELD_IMAGE_MODELS, HIGGSFIELD_VIDEO_MODELS } from '../higgsfield/models.js'
import { GOOGLE_IMAGE_MODELS } from '../imagegen/providers/imagen.js'
import type { ImageGenModelDefaultKind, ImageGenModelDefaults, ImageGenModelSelection } from '../imagegen/types.js'
import {
  GOOGLE_VIDEO_MODELS,
  HAPPYWAN_VIDEO_MODELS,
  KLING_VIDEO_MODELS,
  MINIMAX_VIDEO_MODELS,
  PIXVERSE_VIDEO_MODELS,
  RUNWAY_VIDEO_MODELS,
  SEEDANCE_VIDEO_MODELS,
} from '../videogen/models.js'

export type ProviderModuleKey = 'agentLlm' | 'imageGen' | 'videoGen'
export type CustomProviderProtocol = 'openai' | 'anthropic'
export type MediaSupplier = { id: string; label: string }

/**
 * Module name per language: the settings UI renders its own copy (so a language
 * switch repaints instantly), but the server still needs a label for
 * request-scoped messages such as the invalid-default-provider error. Provider
 * labels are brand names, single-language and free of vendor annotations —
 * otherwise they would be the only Chinese text left on an English page.
 */

export type ProviderCatalogEntry = {
  id: string
  label: string
  envKey: string
  /** Additional env vars that may carry the same credential. */
  envKeyAliases?: string[]
  envBase?: string
  /** Additional base-url env vars used when envBase is unset. */
  envBaseFallbacks?: string[]
  envModel?: string
  defaultBaseUrl?: string
  defaultModel?: string
  modelCatalog?: { protocol: CustomProviderProtocol; officialBaseUrl?: string }
  models?: readonly { id: string; label: string }[]
  supplier?: MediaSupplier
}

export type ProviderModuleCatalog = {
  label: LocalizedText
  defaultProviderEnv: string
  publicBaseUrlEnv?: string
  providers: ProviderCatalogEntry[]
}

/** Operator-editable overrides. Absent means "inherit env/default". */
export type ProviderOverride = {
  /** Explicit membership in the settings list. False removes the provider and clears its overrides. */
  added?: boolean
  protocol?: CustomProviderProtocol
  label?: string
  enabled?: boolean
  apiKey?: string | null
  baseUrl?: string | null
  model?: string | null
  modelIds?: string[]
  disabledModels?: string[]
  /** Custom Agent providers explicitly opt in to native image input. */
  supportsImageInput?: boolean
}

export type ProviderModuleSettings = {
  defaultProvider?: string | null
  publicBaseUrl?: string | null
  higgsfieldUploads?: boolean
  modelDefaults?: Partial<Record<ImageGenModelDefaultKind, ImageGenModelSelection | null>>
  providers?: Record<string, ProviderOverride>
}

export type ProviderSettings = {
  agentLlm?: ProviderModuleSettings
  imageGen?: ProviderModuleSettings
  videoGen?: ProviderModuleSettings
  higgsfield?: { apiKey?: string; baseUrl?: string }
}

export type ProviderKeySource = 'settings' | 'env' | 'none'

export type ProviderSettingsView = {
  id: string
  label: string
  protocol?: CustomProviderProtocol
  envKey: string
  envKeyAliases: string[]
  modelCatalog?: true
  /** Whether this provider belongs to the operator's settings list. */
  added: boolean
  hasKey: boolean
  keySource: ProviderKeySource
  /** This provider can run without a credential on this machine. */
  authOptional?: boolean
  enabled: boolean
  effectiveEnabled: boolean
  baseUrl: string | null
  model: string | null
  defaultBaseUrl: string | null
  defaultModel: string | null
  models?: { id: string; label: string; enabled: boolean; supportsEdit?: boolean }[]
  supportsImageInput?: boolean
  supplier?: MediaSupplier
}

export type ProviderModuleView = {
  defaultProvider: string | null
  publicBaseUrl: string | null
  higgsfieldUploads?: boolean
  modelDefaults?: ImageGenModelDefaults
  providers: ProviderSettingsView[]
}

export type ProviderSettingsResponse = {
  modules: Record<ProviderModuleKey, ProviderModuleView>
  warnings: string[]
}

export const PROVIDER_MODULES: ProviderModuleKey[] = ['agentLlm', 'imageGen', 'videoGen']

const higgsfieldConnection = {
  id: 'higgsfield',
  label: 'Higgsfield',
  envKey: 'HF_CREDENTIALS',
  envKeyAliases: ['HF_KEY', 'HF_API_KEY_ID', 'HF_API_KEY_SECRET'],
  envBase: 'HF_API_BASE',
  defaultBaseUrl: HIGGSFIELD_BASE_URL,
}

const volcengine: MediaSupplier = { id: 'volcengine', label: 'Volcengine' }
const google: MediaSupplier = { id: 'google', label: 'Google' }
const googleCredential = { envKey: 'GOOGLE_API_KEY', envKeyAliases: ['GEMINI_API_KEY'] }
const kling: MediaSupplier = { id: 'kling', label: 'Kling' }
const minimax: MediaSupplier = { id: 'minimax', label: 'MiniMax' }
const alibaba: MediaSupplier = { id: 'alibaba', label: 'Alibaba Cloud' }
const pixverse: MediaSupplier = { id: 'pixverse', label: 'PixVerse' }
const runway: MediaSupplier = { id: 'runway', label: 'Runway' }

export const PROVIDER_CATALOG: Record<ProviderModuleKey, ProviderModuleCatalog> = {
  agentLlm: {
    label: { 'zh-CN': 'Agent 大模型', en: 'Agent LLM', ja: 'Agent モデル', ru: 'Модель Agent' },
    defaultProviderEnv: 'AGENT_LLM_DEFAULT_PROVIDER',
    providers: [
      {
        id: 'deepseek',
        label: 'DeepSeek',
        envKey: 'DEEPSEEK_API_KEY',
        envBase: 'DEEPSEEK_BASE_URL',
        envModel: 'AGENT_DEEPSEEK_MODEL',
        defaultBaseUrl: 'https://api.deepseek.com/v1',
        defaultModel: 'deepseek-flash',
        modelCatalog: { protocol: 'openai' },
      },
      {
        id: 'openai',
        label: 'OpenAI',
        envKey: 'OPENAI_API_KEY',
        envBase: 'AGENT_OPENAI_BASE_URL',
        envModel: 'AGENT_OPENAI_MODEL',
        defaultBaseUrl: 'https://api.openai.com/v1',
        defaultModel: 'gpt-5',
        modelCatalog: { protocol: 'openai' },
      },
      {
        id: 'anthropic',
        label: 'Anthropic',
        envKey: 'ANTHROPIC_API_KEY',
        envBase: 'ANTHROPIC_BASE_URL',
        envModel: 'AGENT_ANTHROPIC_MODEL',
        defaultBaseUrl: 'https://api.anthropic.com/v1',
        defaultModel: 'claude-sonnet-5',
        modelCatalog: { protocol: 'anthropic' },
      },
      {
        id: 'kimi',
        label: 'Kimi Code',
        envKey: 'KIMI_API_KEY',
        envKeyAliases: ['KIMI_CODE_API_KEY', 'MOONSHOT_API_KEY'],
        envBase: 'KIMI_BASE_URL',
        envModel: 'AGENT_KIMI_MODEL',
        defaultBaseUrl: 'https://api.kimi.com/coding',
        defaultModel: 'k3.1-pro',
        modelCatalog: { protocol: 'openai' },
      },
      {
        id: 'opencode-go',
        label: 'OpenCode Go',
        envKey: 'OPENCODE_GO_API_KEY',
        envBase: 'OPENCODE_GO_BASE_URL',
        envModel: 'AGENT_OPENCODE_GO_MODEL',
        defaultBaseUrl: OPENCODE_GO_DEFAULT_BASE_URL,
        defaultModel: OPENCODE_GO_DEFAULT_MODEL,
        modelCatalog: { protocol: 'openai', officialBaseUrl: 'https://opencode.ai/inference/go/v1' },
      },
      {
        id: 'google',
        label: 'Google Gemini',
        ...googleCredential,
        envBase: 'GOOGLE_LLM_BASE_URL',
        envModel: 'AGENT_GOOGLE_MODEL',
        defaultBaseUrl: GOOGLE_LLM_BASE_URL,
        defaultModel: GOOGLE_LLM_MODELS[0].id,
        models: GOOGLE_LLM_MODELS,
      },
      {
        id: 'magpie',
        label: 'Magpie',
        envKey: 'MAGPIE_API_KEY',
        envBase: 'MAGPIE_BASE_URL',
        envModel: 'AGENT_MAGPIE_MODEL',
        defaultBaseUrl: MAGPIE_DEFAULT_BASE_URL,
        defaultModel: MAGPIE_DEFAULT_MODEL,
      },
    ],
  },
  imageGen: {
    label: { 'zh-CN': '图片生成', en: 'Image Generation', ja: '画像生成', ru: 'Генерация изображений' },
    defaultProviderEnv: 'IMAGE_GEN_DEFAULT_PROVIDER',
    publicBaseUrlEnv: 'IMAGE_GEN_PUBLIC_BASE_URL',
    providers: [
      {
        id: 'openai',
        label: 'OpenAI',
        envKey: 'OPENAI_API_KEY',
        envBase: 'OPENAI_BASE_URL',
        envModel: 'OPENAI_IMAGE_MODEL',
        defaultBaseUrl: 'https://api.openai.com',
        defaultModel: 'gpt-image-2.5-sunburst',
      },
      {
        id: 'seedream',
        label: 'Seedream',
        supplier: volcengine,
        envKey: 'ARK_API_KEY',
        envBase: 'ARK_BASE_URL',
        defaultBaseUrl: 'https://ark.cn-beijing.volces.com',
        defaultModel: 'doubao-seedream-4-0-250828',
      },
      {
        id: 'imagen',
        label: 'Nano Banana',
        supplier: google,
        ...googleCredential,
        envBase: 'GOOGLE_IMAGE_BASE_URL',
        defaultBaseUrl: 'https://generativelanguage.googleapis.com',
        defaultModel: GOOGLE_IMAGE_MODELS[0].id,
        models: GOOGLE_IMAGE_MODELS,
      },
      {
        id: 'kling',
        label: 'Kling',
        supplier: kling,
        envKey: 'KLING_API_KEY',
        envBase: 'KLING_IMAGE_BASE_URL',
        envBaseFallbacks: ['KLING_VIDEO_BASE_URL'],
        envModel: 'KLING_IMAGE_MODEL',
        defaultBaseUrl: 'https://api-beijing.klingai.com',
        defaultModel: 'kling-v3-omni',
      },
      {
        id: 'minimax',
        label: 'MiniMax',
        supplier: minimax,
        envKey: 'MINIMAX_API_KEY',
        envBase: 'MINIMAX_BASE_URL',
        defaultBaseUrl: 'https://api.minimax.io',
        defaultModel: 'image-01',
      },
      {
        ...higgsfieldConnection,
        envModel: 'HF_IMAGE_MODEL',
        defaultModel: HIGGSFIELD_IMAGE_MODELS[0].id,
        models: HIGGSFIELD_IMAGE_MODELS,
      },
    ],
  },
  videoGen: {
    label: { 'zh-CN': '视频生成', en: 'Video Generation', ja: '動画生成', ru: 'Генерация видео' },
    defaultProviderEnv: 'VIDEO_GEN_DEFAULT_PROVIDER',
    publicBaseUrlEnv: 'VIDEO_GEN_PUBLIC_BASE_URL',
    providers: [
      {
        id: 'seedance',
        label: 'Seedance 2.5',
        supplier: volcengine,
        envKey: 'ARK_API_KEY',
        envBase: 'ARK_BASE_URL',
        defaultBaseUrl: 'https://ark.cn-beijing.volces.com',
        defaultModel: SEEDANCE_VIDEO_MODELS[0].id,
        models: SEEDANCE_VIDEO_MODELS,
      },
      {
        id: 'kling-video',
        label: 'Kling 4.0',
        supplier: kling,
        envKey: 'KLING_API_KEY',
        envBase: 'KLING_VIDEO_BASE_URL',
        defaultBaseUrl: 'https://api-beijing.klingai.com',
        defaultModel: KLING_VIDEO_MODELS[0].id,
        models: KLING_VIDEO_MODELS,
      },
      {
        id: 'veo',
        label: GOOGLE_VIDEO_MODELS[0].label,
        supplier: google,
        ...googleCredential,
        envBase: 'GOOGLE_VIDEO_BASE_URL',
        defaultBaseUrl: 'https://generativelanguage.googleapis.com',
        defaultModel: GOOGLE_VIDEO_MODELS[0].id,
        models: GOOGLE_VIDEO_MODELS,
      },
      {
        id: 'minimax-video',
        label: 'MiniMax H3',
        supplier: minimax,
        envKey: 'MINIMAX_API_KEY',
        envBase: 'MINIMAX_BASE_URL',
        defaultBaseUrl: 'https://api.minimax.io',
        defaultModel: MINIMAX_VIDEO_MODELS[0].id,
        models: MINIMAX_VIDEO_MODELS,
      },
      {
        id: 'happywan',
        label: 'HappyWan',
        supplier: alibaba,
        envKey: 'DASHSCOPE_API_KEY',
        envBase: 'HAPPYWAN_BASE_URL',
        envBaseFallbacks: ['DASHSCOPE_BASE_URL'],
        defaultModel: HAPPYWAN_VIDEO_MODELS[0].id,
        models: HAPPYWAN_VIDEO_MODELS,
      },
      {
        id: 'pixverse',
        label: 'PixVerse',
        supplier: pixverse,
        envKey: 'PIXVERSE_API_KEY',
        envBase: 'PIXVERSE_BASE_URL',
        defaultBaseUrl: 'https://app-api.pixverse.ai',
        defaultModel: PIXVERSE_VIDEO_MODELS[0].id,
        models: PIXVERSE_VIDEO_MODELS,
      },
      {
        id: 'runway',
        label: 'Runway',
        supplier: runway,
        envKey: 'RUNWAY_API_KEY',
        envKeyAliases: ['RUNWAYML_API_SECRET'],
        envBase: 'RUNWAY_BASE_URL',
        defaultBaseUrl: 'https://api.dev.runwayml.com',
        defaultModel: RUNWAY_VIDEO_MODELS[0].id,
        models: RUNWAY_VIDEO_MODELS,
      },
      {
        ...higgsfieldConnection,
        envModel: 'HF_VIDEO_MODEL',
        defaultModel: HIGGSFIELD_VIDEO_MODELS[0].id,
        models: HIGGSFIELD_VIDEO_MODELS,
      },
    ],
  },
}

export function catalogEntry(module: ProviderModuleKey, id: string): ProviderCatalogEntry | undefined {
  return PROVIDER_CATALOG[module].providers.find((entry) => entry.id === id)
}

export function mediaSupplier(entry: ProviderCatalogEntry): MediaSupplier {
  return entry.supplier ?? { id: entry.id, label: entry.label }
}
