export type ProviderModuleKey = 'agentLlm' | 'imageGen' | 'videoGen'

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
}

export type ProviderModuleCatalog = {
  label: string
  description: string
  defaultProviderEnv: string
  publicBaseUrlEnv?: string
  providers: ProviderCatalogEntry[]
}

/** Operator-editable overrides. Absent means "inherit env/default". */
export type ProviderOverride = {
  enabled?: boolean
  apiKey?: string | null
  baseUrl?: string | null
  model?: string | null
}

export type ProviderModuleSettings = {
  defaultProvider?: string | null
  publicBaseUrl?: string | null
  providers?: Record<string, ProviderOverride>
}

export type ProviderSettings = {
  agentLlm?: ProviderModuleSettings
  imageGen?: ProviderModuleSettings
  videoGen?: ProviderModuleSettings
}

export type ProviderKeySource = 'settings' | 'env' | 'none'

export type ProviderSettingsView = {
  id: string
  label: string
  envKey: string
  envKeyAliases: string[]
  hasKey: boolean
  keySource: ProviderKeySource
  enabled: boolean
  effectiveEnabled: boolean
  baseUrl: string | null
  model: string | null
  defaultBaseUrl: string | null
  defaultModel: string | null
}

export type ProviderModuleView = {
  label: string
  description: string
  defaultProvider: string | null
  publicBaseUrl: string | null
  providers: ProviderSettingsView[]
}

export type ProviderSettingsResponse = {
  modules: Record<ProviderModuleKey, ProviderModuleView>
  warnings: string[]
}

export const PROVIDER_MODULES: ProviderModuleKey[] = ['agentLlm', 'imageGen', 'videoGen']

export const PROVIDER_CATALOG: Record<ProviderModuleKey, ProviderModuleCatalog> = {
  agentLlm: {
    label: 'Agent 大模型',
    description: 'Dream Loom（织梦机）对话、分镜规划和图片/视频 Agent 使用的大模型。',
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
      },
      {
        id: 'openai',
        label: 'OpenAI',
        envKey: 'OPENAI_API_KEY',
        envBase: 'AGENT_OPENAI_BASE_URL',
        envModel: 'AGENT_OPENAI_MODEL',
        defaultBaseUrl: 'https://api.openai.com/v1',
        defaultModel: 'gpt-5',
      },
      {
        id: 'anthropic',
        label: 'Anthropic',
        envKey: 'ANTHROPIC_API_KEY',
        envBase: 'ANTHROPIC_BASE_URL',
        envModel: 'AGENT_ANTHROPIC_MODEL',
        defaultModel: 'claude-sonnet-5',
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
      },
    ],
  },
  imageGen: {
    label: '图片生成',
    description: '角色、场景、分镜和道具图片生成使用的服务。',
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
        label: 'Seedream（火山方舟）',
        envKey: 'ARK_API_KEY',
        envBase: 'ARK_BASE_URL',
        defaultBaseUrl: 'https://ark.cn-beijing.volces.com',
        defaultModel: 'doubao-seedream-4-0-250828',
      },
      {
        id: 'imagen',
        label: 'Gemini / Imagen',
        envKey: 'GOOGLE_API_KEY',
        envBase: 'GOOGLE_IMAGE_BASE_URL',
        defaultBaseUrl: 'https://generativelanguage.googleapis.com',
        defaultModel: 'gemini-3.1-flash-image',
      },
      {
        id: 'kling',
        label: 'Kling（官方）',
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
        envKey: 'MINIMAX_API_KEY',
        envBase: 'MINIMAX_BASE_URL',
        defaultBaseUrl: 'https://api.minimax.io',
        defaultModel: 'image-01',
      },
    ],
  },
  videoGen: {
    label: '视频生成',
    description: '分镜视频、多关键帧和参考素材生成使用的服务。',
    defaultProviderEnv: 'VIDEO_GEN_DEFAULT_PROVIDER',
    publicBaseUrlEnv: 'VIDEO_GEN_PUBLIC_BASE_URL',
    providers: [
      {
        id: 'seedance',
        label: 'Seedance 2.5（火山方舟）',
        envKey: 'ARK_API_KEY',
        envBase: 'ARK_BASE_URL',
        defaultBaseUrl: 'https://ark.cn-beijing.volces.com',
        defaultModel: 'doubao-seedance-2-5-260628',
      },
      {
        id: 'kling-video',
        label: 'Kling 4.0',
        envKey: 'KLING_API_KEY',
        envBase: 'KLING_VIDEO_BASE_URL',
        defaultBaseUrl: 'https://api-beijing.klingai.com',
      },
      {
        id: 'veo',
        label: 'Veo 3.1',
        envKey: 'GOOGLE_API_KEY',
        envBase: 'GOOGLE_VIDEO_BASE_URL',
        defaultBaseUrl: 'https://generativelanguage.googleapis.com',
        defaultModel: 'veo-3.1-generate-preview',
      },
      {
        id: 'minimax-video',
        label: 'MiniMax H3',
        envKey: 'MINIMAX_API_KEY',
        envBase: 'MINIMAX_BASE_URL',
        defaultBaseUrl: 'https://api.minimax.io',
        defaultModel: 'MiniMax-H3',
      },
    ],
  },
}

export function catalogEntry(module: ProviderModuleKey, id: string): ProviderCatalogEntry | undefined {
  return PROVIDER_CATALOG[module].providers.find((entry) => entry.id === id)
}
