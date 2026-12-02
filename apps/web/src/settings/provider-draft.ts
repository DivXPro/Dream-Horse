import type { CustomProviderProtocol, ImageModelDefaultKind, ModelSelection, ProviderModel, ProviderModuleKey, ProviderSettingsInput, ProviderSettingsResponse, ProviderSettingsView } from './api.js'

export const MASKED_KEY = '••••••••••••'

export type DraftProvider = {
  custom?: { protocol: CustomProviderProtocol; label: string }
  added: boolean
  enabled: boolean
  apiKey: string
  /** True once the user edited the key; enables replace/clear autosave. */
  keyDirty: boolean
  /** True when apiKey is the display mask for an already-saved key. */
  keyMasked: boolean
  baseUrl: string
  model: string
  modelIds?: string[]
  disabledModels: string[]
  supportsImageInput: boolean
}

export type DraftModule = {
  defaultProvider: string
  publicBaseUrl: string
  higgsfieldUploads?: boolean
  modelDefaults?: Partial<Record<ImageModelDefaultKind, ModelSelection | null>>
  providers: Record<string, DraftProvider>
}

export type Draft = Record<ProviderModuleKey, DraftModule>

export const MODULES = ['agentLlm', 'imageGen', 'videoGen'] as const
export const IMAGE_MODEL_DEFAULT_KINDS = ['generation', 'edit'] as const

function toDraftProvider(provider: ProviderSettingsView, key: ProviderModuleKey): DraftProvider {
  const masked = provider.hasKey
  return {
    ...(provider.protocol ? { custom: { protocol: provider.protocol, label: provider.label } } : {}),
    added: provider.added,
    enabled: provider.enabled,
    apiKey: masked ? MASKED_KEY : '',
    keyDirty: false,
    keyMasked: masked,
    baseUrl: provider.baseUrl ?? '',
    model: provider.model ?? '',
    ...(key === 'agentLlm' ? { modelIds: provider.models?.map(({ id }) => id) ?? [] } : {}),
    disabledModels: (provider.models ?? []).filter((model) => !model.enabled).map(({ id }) => id),
    supportsImageInput: provider.supportsImageInput === true,
  }
}

export function newCustomProviderDraft(protocol: CustomProviderProtocol): DraftProvider {
  return {
    custom: { protocol, label: '' },
    added: false,
    enabled: true,
    apiKey: '',
    keyDirty: false,
    keyMasked: false,
    baseUrl: '',
    model: '',
    modelIds: [],
    disabledModels: [],
    supportsImageInput: false,
  }
}

export function toDraft(view: ProviderSettingsResponse): Draft {
  const draft = {} as Draft
  for (const key of MODULES) {
    const module = view.modules[key]
    draft[key] = {
      defaultProvider: module.defaultProvider ?? '',
      publicBaseUrl: module.publicBaseUrl ?? '',
      ...(key === 'videoGen' ? { higgsfieldUploads: module.higgsfieldUploads ?? false } : {}),
      ...(key === 'imageGen' ? { modelDefaults: module.modelDefaults ?? {} } : {}),
      providers: Object.fromEntries(module.providers.map((provider) => [provider.id, toDraftProvider(provider, key)])),
    }
  }
  return draft
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

export function providerModels(provider: ProviderSettingsView, local: DraftProvider): ProviderModel[] {
  const catalog = provider.models ?? []
  const legacy = local.model.trim() || (!provider.models ? provider.defaultModel ?? '' : '')
  const ids = local.modelIds ?? catalog.map(({ id }) => id)
  const modelIds = new Set([...ids, ...(legacy && (local.modelIds || !provider.models) ? [legacy] : [])])
  return Array.from(modelIds, (id) => ({
    id,
    label: catalog.find((model) => model.id === id)?.label ?? id,
    enabled: !local.disabledModels.includes(id),
  }))
}

export function registerModel(local: DraftProvider, id: string, prefer: boolean): Partial<DraftProvider> {
  const model = id.trim()
  if (!model) return {}
  return {
    modelIds: [...new Set([...(local.modelIds ?? []), local.model.trim(), model].filter(Boolean))],
    disabledModels: local.disabledModels.filter((disabled) => disabled !== model),
    ...(prefer || !local.model.trim() ? { model } : {}),
  }
}

export function canUseProvider(local: DraftProvider, provider?: ProviderSettingsView) {
  if (!local.added || !local.enabled) return false
  if (local.keyDirty) return Boolean(local.apiKey.trim() || provider?.authOptional || provider?.keySource === 'env')
  if (!provider) return false
  if (provider.effectiveEnabled) return true
  const availabilityChanged = (
    provider.added !== local.added || provider.enabled !== local.enabled ||
    provider.models?.every(({ enabled }) => !enabled)
  )
  return Boolean(availabilityChanged && (provider.hasKey || provider.authOptional))
}

function sameIds(ids: string[], other: string[]) {
  return ids.length === other.length && ids.every((id) => other.includes(id))
}

function sameSelection(left?: ModelSelection | null, right?: ModelSelection | null) {
  return left?.provider === right?.provider && left?.model === right?.model
}

function selectionEnabled(draft: DraftModule, baseline: Map<string, ProviderSettingsView>, selection: ModelSelection) {
  const provider = draft.providers[selection.provider]
  return provider && canUseProvider(provider, baseline.get(selection.provider)) && !provider.disabledModels.includes(selection.model)
}

export function buildInput(view: ProviderSettingsResponse, draft: Draft): ProviderSettingsInput {
  const input: ProviderSettingsInput = {}
  for (const key of MODULES) {
    const module = view.modules[key]
    const current = draft[key]
    const baseline = new Map(module.providers.map((provider) => [provider.id, provider]))
    const entry: NonNullable<ProviderSettingsInput[ProviderModuleKey]> = {}
    const defaultChanged = current.defaultProvider !== (module.defaultProvider ?? '')
    const selectedDefault = current.providers[current.defaultProvider]
    if (defaultChanged && selectedDefault?.model && selectionEnabled(current, baseline, {
      provider: current.defaultProvider, model: selectedDefault.model,
    })) {
      entry.defaultProvider = current.defaultProvider
    }
    const savedDefault = module.defaultProvider ? current.providers[module.defaultProvider] : undefined
    if (entry.defaultProvider === undefined && savedDefault?.added && !savedDefault.enabled) {
      entry.defaultProvider = null
    }
    if (key === 'imageGen') {
      for (const kind of IMAGE_MODEL_DEFAULT_KINDS) {
        const previous = module.modelDefaults?.[kind]
        const selected = current.modelDefaults?.[kind]
        if (sameSelection(previous, selected)) continue
        const next = selected && selectionEnabled(current, baseline, selected) ? selected : null
        if (!sameSelection(previous, next)) (entry.modelDefaults ??= {})[kind] = next
      }
    }
    if (key === 'videoGen' && (current.higgsfieldUploads ?? false) !== (module.higgsfieldUploads ?? false)) {
      entry.higgsfieldUploads = current.higgsfieldUploads ?? false
    }
    const publicBaseUrl = normalizeBaseUrl(current.publicBaseUrl)
    if (
      key !== 'agentLlm' &&
      publicBaseUrl !== normalizeBaseUrl(module.publicBaseUrl ?? '')
    ) {
      entry.publicBaseUrl = publicBaseUrl || null
    }
    const providers: NonNullable<typeof entry.providers> = {}
    for (const [id, local] of Object.entries(current.providers)) {
      const provider = baseline.get(id)
      if (!provider && !local.custom) continue
      if (!local.added) {
        if (provider?.added) providers[id] = { added: false }
        continue
      }
      const override: NonNullable<(typeof providers)[string]> = {}
      if (!provider?.added) override.added = true
      if (local.enabled !== (provider?.enabled ?? true)) override.enabled = local.enabled
      if (local.custom) {
        if (!provider) override.protocol = local.custom.protocol
        const label = local.custom.label.trim()
        if (label !== provider?.label) override.label = label
      }
      if (local.keyDirty) {
        const apiKey = local.apiKey.trim()
        override.apiKey = apiKey || null
      }
      const baseUrl = normalizeBaseUrl(local.baseUrl)
      if (baseUrl !== normalizeBaseUrl(provider?.baseUrl ?? '')) {
        override.baseUrl = baseUrl || null
      }
      const model = local.model.trim()
      const selectedProvider = entry.defaultProvider === id
      const needsInitialModel = Boolean(local.custom && !provider)
      if (needsInitialModel || (!local.disabledModels.includes(model) && (selectedProvider || model !== (provider?.model ?? '').trim()))) {
        override.model = model || null
        if (key !== 'agentLlm' && !defaultChanged && current.defaultProvider === id && model && canUseProvider(local, provider)) {
          entry.defaultProvider = id
        }
      }
      if (local.modelIds) {
        const savedIds = provider?.models?.map(({ id }) => id) ?? []
        if (!sameIds(local.modelIds, savedIds)) {
          override.modelIds = [...new Set([...local.modelIds, ...(model ? [model] : [])])]
        }
      }
      const disabled = [...new Set(local.disabledModels)]
      const savedDisabled = provider?.models?.filter(({ enabled }) => !enabled).map(({ id }) => id) ?? []
      if (!sameIds(disabled, savedDisabled)) override.disabledModels = disabled
      if (local.custom && local.supportsImageInput !== (provider?.supportsImageInput === true)) {
        override.supportsImageInput = local.supportsImageInput
      }
      if (Object.keys(override).length > 0) providers[id] = override
    }
    if (Object.keys(providers).length > 0) entry.providers = providers
    if (Object.keys(entry).length > 0) input[key] = entry
  }
  return input
}

export function reconcileSavedDraft(
  draft: Draft,
  input: ProviderSettingsInput,
  previous: ProviderSettingsResponse,
  saved: ProviderSettingsResponse,
  submittedDraft: Draft,
): Draft {
  let next = draft
  for (const key of MODULES) {
    const submitted = submittedDraft[key]
    const savedDefault = saved.modules[key].defaultProvider ?? ''
    if (next[key].defaultProvider === submitted.defaultProvider && next[key].defaultProvider !== savedDefault) {
      next = { ...next, [key]: { ...next[key], defaultProvider: savedDefault } }
    }

    const providers = { ...next[key].providers }
    const persisted = new Map(saved.modules[key].providers.map((provider) => [provider.id, provider]))
    for (const provider of previous.modules[key].providers) {
      if (provider.protocol && !persisted.has(provider.id)) delete providers[provider.id]
    }
    for (const provider of persisted.values()) {
      const serverDraft = toDraftProvider(provider, key)
      const local = providers[provider.id]
      const expected = submitted.providers[provider.id]
      if (!local) {
        providers[provider.id] = serverDraft
      } else if (expected) {
        providers[provider.id] = {
          ...local,
          ...(local.model === expected.model ? { model: serverDraft.model } : {}),
          ...(sameIds(local.modelIds ?? [], expected.modelIds ?? []) && serverDraft.modelIds
            ? { modelIds: serverDraft.modelIds }
            : {}),
          ...(sameIds(local.disabledModels, expected.disabledModels) ? { disabledModels: serverDraft.disabledModels } : {}),
          ...(local.supportsImageInput === expected.supportsImageInput
            ? { supportsImageInput: serverDraft.supportsImageInput }
            : {}),
        }
      }
    }

    for (const [id, override] of Object.entries(input[key]?.providers ?? {})) {
      const local = providers[id]
      if (!local) continue
      if (override.added === false && !local.added) {
        const provider = persisted.get(id)
        if (provider && !provider.added) providers[id] = toDraftProvider(provider, key)
      } else if (override.apiKey !== undefined && local.keyDirty && (override.apiKey ?? '') === local.apiKey.trim()) {
        providers[id] = { ...local, keyDirty: false, keyMasked: false }
      }
    }
    const shared = persisted.get('higgsfield')
    const local = providers['higgsfield']
    const prior = previous.modules[key].providers.find((provider) => provider.id === 'higgsfield')
    const submittedConnection = input[key]?.providers?.['higgsfield']
    if (shared && local && prior && submittedConnection?.added !== false) {
      const serverDraft = toDraftProvider(shared, key)
      providers['higgsfield'] = {
        ...local,
        ...(!local.keyDirty ? {
          apiKey: serverDraft.apiKey, keyMasked: serverDraft.keyMasked,
        } : {}),
        ...(local.added === (submittedConnection?.added ?? prior.added) ? { added: serverDraft.added } : {}),
        ...(normalizeBaseUrl(local.baseUrl) === normalizeBaseUrl(
          submittedConnection?.baseUrl === undefined ? prior.baseUrl ?? '' : submittedConnection.baseUrl ?? '',
        ) ? { baseUrl: serverDraft.baseUrl } : {}),
      }
    }
    const modelDefaults = { ...next[key].modelDefaults }
    if (key === 'imageGen') {
      for (const kind of IMAGE_MODEL_DEFAULT_KINDS) {
        if (sameSelection(modelDefaults[kind], submittedDraft[key].modelDefaults?.[kind])) {
          modelDefaults[kind] = saved.modules[key].modelDefaults?.[kind] ?? null
        }
      }
    }
    next = { ...next, [key]: { ...next[key], providers, ...(key === 'imageGen' ? { modelDefaults } : {}) } }
  }
  return next
}
