import type { AgentLlmEnvConfig } from '@dreamloom/agent-runtime'
import { enabledModelCatalog } from '../higgsfield/models.js'
import type { ImageGenEnvConfig } from '../imagegen/index.js'
import { IMAGE_GEN_MODEL_DEFAULT_KINDS, type ImageGenProvider } from '../imagegen/types.js'
import { proModelForProvider } from '../videogen/models.js'
import type { VideoGenEnvConfig } from '../videogen/index.js'
import type { VideoGenProvider } from '../videogen/types.js'
import { catalogEntry, type ProviderCatalogEntry, type ProviderModuleSettings, type ProviderOverride } from './types.js'

type Env = Record<string, string | undefined>
type MediaModule = 'imageGen' | 'videoGen'
type CatalogModel = { id: string; label: string }

export function mediaModels(
  module: MediaModule, entry: ProviderCatalogEntry, env: Env, ...configuredIds: (string | null | undefined)[]
) {
  const models: CatalogModel[] = entry.models ? [...entry.models] : []
  if (entry.defaultModel && !models.some(({ id }) => id === entry.defaultModel)) {
    models.push({ id: entry.defaultModel, label: entry.defaultModel })
  }
  if (entry.envModel && !entry.models) {
    for (const id of [env[entry.envModel], ...configuredIds]) {
      if (id && !models.some((model) => model.id === id)) models.push({ id, label: id })
    }
  }
  const pro = module === 'videoGen' && entry.id !== 'higgsfield' && entry.id !== 'kling-video' && entry.id !== 'veo'
    ? proModelForProvider(entry.id, env)
    : undefined
  if (pro && !models.some(({ id }) => id === pro)) {
    models.push({ id: pro, label: pro })
  }
  return models
}

export function languageModels(
  preferred: string | null | undefined, override: ProviderOverride | undefined, catalog: readonly CatalogModel[] = [],
) {
  const ids = new Set([...(override?.modelIds ?? []), ...catalog.map(({ id }) => id)])
  if (preferred) ids.add(preferred)
  const labels = new Map(catalog.map(({ id, label }) => [id, label]))
  return [...ids].map((id) => ({ id, label: labels.get(id) ?? id, enabled: !override?.disabledModels?.includes(id) }))
}

function availableConfig<T extends { providers: Map<string, unknown>; defaultProvider?: string }>(
  config: T, providers: T['providers'],
): T {
  const next = { ...config, providers }
  const fallback = providers.keys().next().value
  if (config.defaultProvider && providers.has(config.defaultProvider)) return next
  if (fallback) next.defaultProvider = fallback
  else delete next.defaultProvider
  return next
}

export function configureLanguageModels(config: AgentLlmEnvConfig, settings: ProviderModuleSettings | undefined) {
  const providers: AgentLlmEnvConfig['providers'] = new Map()
  for (const [id, provider] of config.providers) {
    const override = settings?.providers?.[id]
    if (!override?.modelIds && !override?.disabledModels) {
      providers.set(id, provider)
      continue
    }
    const preferred = provider.capabilities.models[0]
    const ids = languageModels(preferred, override, catalogEntry('agentLlm', id)?.models)
      .filter(({ enabled }) => enabled).map(({ id }) => id)
    const defaultModel = preferred && ids.includes(preferred) ? preferred : ids[0]
    if (!defaultModel) continue
    providers.set(id, {
      ...provider,
      capabilities: { ...provider.capabilities, models: [defaultModel, ...ids.filter((id) => id !== defaultModel)] },
      model: (modelId = defaultModel, scope) => provider.model(modelId, scope),
    })
  }
  return availableConfig(config, providers)
}

function availableMediaProviders<T extends ImageGenProvider | VideoGenProvider>(
  module: MediaModule, jobProviders: Map<string, T>, settings: ProviderModuleSettings | undefined, env: Env,
) {
  const providers = new Map<string, T>()
  for (const [id, provider] of jobProviders) {
    const entry = catalogEntry(module, id)
    if (!entry) {
      providers.set(id, provider)
      continue
    }
    const override = settings?.providers?.[id]
    const envModel = entry.envModel ? env[entry.envModel] : undefined
    const preferred = override?.model ?? envModel ?? provider.defaultModel ?? entry.defaultModel
    const supported = mediaModels(module, entry, env, override?.model ?? provider.defaultModel)
    const { models, defaultModel } = enabledModelCatalog(supported, override?.disabledModels ?? [], preferred)
    if (!defaultModel) continue
    const pro = module === 'videoGen' ? proModelForProvider(id, env) : undefined
    providers.set(id, {
      ...provider,
      models,
      defaultModel,
      ...(provider.capabilitiesFor ? { capabilities: provider.capabilitiesFor(defaultModel) } : {}),
      ...(pro && models.some(({ id }) => id === pro) ? { proModel: pro } : {}),
    })
  }
  return providers
}

export function configureImages(config: ImageGenEnvConfig, settings: ProviderModuleSettings | undefined, env: Env) {
  const jobProviders = config.providers
  const providers = availableMediaProviders('imageGen', jobProviders, settings, env)
  const modelDefaults: NonNullable<ImageGenEnvConfig['modelDefaults']> = {}
  for (const kind of IMAGE_GEN_MODEL_DEFAULT_KINDS) {
    const selection = settings?.modelDefaults?.[kind]
    if (!selection) continue
    const provider = providers.get(selection.provider)
    if (!provider?.models?.some(({ id }) => id === selection.model)) continue
    const caps = provider.capabilitiesFor?.(selection.model) ?? provider.capabilities
    if (kind === 'edit' && !caps.modes.includes('edit')) continue
    modelDefaults[kind] = selection
  }
  return availableConfig({ ...config, jobProviders, modelDefaults }, providers)
}

export function configureVideos(config: VideoGenEnvConfig, settings: ProviderModuleSettings | undefined, env: Env) {
  const jobProviders = config.providers
  const providers = availableMediaProviders('videoGen', jobProviders, settings, env)
  return availableConfig({ ...config, jobProviders }, providers)
}
