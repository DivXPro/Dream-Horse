import type { ImageModelSelection } from '@dreamloom/script-core'
import type {
  ImageGenCapabilitiesDto,
  ImageGenModelDto,
  ImageGenProviderDto,
} from './api.js'

export type ImageModelOption = {
  value: string
  provider: ImageGenProviderDto
  model: ImageGenModelDto | null
  modelId: string
}

export type ResolvedImageModel = {
  provider: ImageGenProviderDto | null
  model: ImageGenModelDto | null
  modelId: string | null
  capabilities: ImageGenCapabilitiesDto | null
  explicit: boolean
  available: boolean
  value: string | null
}

function optionValue(providerId: string, modelId: string): string {
  return JSON.stringify([providerId, modelId])
}

function providerDefaultModel(provider: ImageGenProviderDto): ImageGenModelDto | undefined {
  return provider.models?.find((model) => model.id === provider.defaultModel) ?? provider.models?.[0]
}

export function filterImageModels(
  providers: readonly ImageGenProviderDto[],
  supports: (capabilities: ImageGenProviderDto['capabilities']) => boolean,
): ImageGenProviderDto[] {
  return providers.flatMap((provider) => {
    if (!provider.models) return supports(provider.capabilities) ? [provider] : []
    const models = provider.models.filter((model) => supports(model.capabilities ?? provider.capabilities))
    return models.length ? [{ ...provider, models }] : []
  })
}

/**
 * Enabled models grouped under their provider. Legacy providers without a
 * catalog keep a single provider-default choice when they advertise a model.
 */
export function imageModelOptions(providers: readonly ImageGenProviderDto[]): ImageModelOption[] {
  return providers.flatMap<ImageModelOption>((provider) => {
    if (provider.models !== undefined) {
      return provider.models.map((model) => ({
        value: optionValue(provider.id, model.id),
        provider,
        model,
        modelId: model.id,
      }))
    }
    if (!provider.defaultModel) return []
    return [{
      value: optionValue(provider.id, provider.defaultModel),
      provider,
      model: null,
      modelId: provider.defaultModel,
    }]
  })
}

/** Resolve a node's saved choice without ever replacing an unavailable explicit model. */
export function resolveImageModel(
  providers: readonly ImageGenProviderDto[],
  defaultProviderId: string | null,
  selection?: ImageModelSelection,
): ResolvedImageModel {
  if (selection) {
    const provider = providers.find((item) => item.id === selection.provider) ?? null
    const model = provider?.models?.find((item) => item.id === selection.model) ?? null
    const available = provider !== null && (
      provider.models === undefined ? provider.defaultModel === selection.model : model !== null
    )
    return {
      provider,
      model,
      modelId: selection.model,
      capabilities: available ? model?.capabilities ?? provider?.capabilities ?? null : null,
      explicit: true,
      available,
      value: optionValue(selection.provider, selection.model),
    }
  }

  const enabledProviders = providers.filter((provider) => provider.models?.length !== 0)
  const provider =
    enabledProviders.find((item) => item.id === defaultProviderId) ??
    enabledProviders[0] ??
    null
  if (!provider) {
    return {
      provider: null,
      model: null,
      modelId: null,
      capabilities: null,
      explicit: false,
      available: false,
      value: null,
    }
  }
  const model = provider.models === undefined ? undefined : providerDefaultModel(provider)
  const modelId = model?.id ?? provider.defaultModel ?? null
  return {
    provider,
    model: model ?? null,
    modelId,
    capabilities: model?.capabilities ?? provider.capabilities,
    explicit: false,
    available: true,
    value: modelId === null ? null : optionValue(provider.id, modelId),
  }
}

export function imageModelRequest(
  resolved: ResolvedImageModel,
): { provider?: string; model?: string } {
  if (!resolved.available || !resolved.provider) return {}
  return {
    provider: resolved.provider.id,
    ...(resolved.modelId !== null ? { model: resolved.modelId } : {}),
  }
}

export function imageModelMaxReferences(resolved: ResolvedImageModel): number {
  const capabilities = resolved.capabilities
  return capabilities?.modes.includes('image_to_image') ? capabilities.maxReferences : 0
}

export function imageModelCanGenerate(resolved: ResolvedImageModel): boolean {
  return imageModelMaxReferences(resolved) > 0 || resolved.capabilities?.modes.includes('text_to_image') === true
}

export function imageModelSupportsEdit(resolved: ResolvedImageModel): boolean {
  return (
    resolved.capabilities?.modes.includes('edit') === true &&
    resolved.capabilities.maxReferences > 0 &&
    resolved.capabilities.supports.mask
  )
}
