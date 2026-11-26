import type { CustomProviderProtocol, ProviderModuleKey, ProviderSettingsInput, ProviderSettingsResponse, ProviderSettingsView } from './api.js'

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
}

export type DraftModule = {
  defaultProvider: string
  publicBaseUrl: string
  providers: Record<string, DraftProvider>
}

export type Draft = Record<ProviderModuleKey, DraftModule>

export const MODULES = ['agentLlm', 'imageGen', 'videoGen'] as const

function toDraftProvider(provider: ProviderSettingsView): DraftProvider {
  return {
    ...(provider.protocol ? { custom: { protocol: provider.protocol, label: provider.label } } : {}),
    added: provider.added,
    enabled: provider.enabled,
    apiKey: provider.hasKey ? MASKED_KEY : '',
    keyDirty: false,
    keyMasked: provider.hasKey,
    baseUrl: provider.baseUrl ?? '',
    model: provider.model ?? '',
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
  }
}

export function toDraft(view: ProviderSettingsResponse): Draft {
  const draft = {} as Draft
  for (const key of MODULES) {
    const module = view.modules[key]
    draft[key] = {
      defaultProvider: module.defaultProvider ?? '',
      publicBaseUrl: module.publicBaseUrl ?? '',
      providers: Object.fromEntries(module.providers.map((provider) => [provider.id, toDraftProvider(provider)])),
    }
  }
  return draft
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

export function buildInput(view: ProviderSettingsResponse, draft: Draft): ProviderSettingsInput {
  const input: ProviderSettingsInput = {}
  for (const key of MODULES) {
    const module = view.modules[key]
    const current = draft[key]
    const entry: NonNullable<ProviderSettingsInput[ProviderModuleKey]> = {}
    if (current.defaultProvider !== (module.defaultProvider ?? '')) {
      entry.defaultProvider = current.defaultProvider || null
    }
    const publicBaseUrl = normalizeBaseUrl(current.publicBaseUrl)
    if (
      key !== 'agentLlm' &&
      publicBaseUrl !== normalizeBaseUrl(module.publicBaseUrl ?? '')
    ) {
      entry.publicBaseUrl = publicBaseUrl || null
    }
    const providers: NonNullable<typeof entry.providers> = {}
    const baseline = new Map(module.providers.map((provider) => [provider.id, provider]))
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
      if (model !== (provider?.model ?? '').trim()) {
        override.model = model || null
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
): Draft {
  let next = draft
  for (const key of MODULES) {
    const submittedDefault = input[key]?.defaultProvider
    const expectedDefault = submittedDefault === undefined ? previous.modules[key].defaultProvider : submittedDefault
    const savedDefault = saved.modules[key].defaultProvider ?? ''
    if (next[key].defaultProvider === (expectedDefault ?? '') && next[key].defaultProvider !== savedDefault) {
      next = { ...next, [key]: { ...next[key], defaultProvider: savedDefault } }
    }

    const providers = { ...next[key].providers }
    const persisted = new Map(saved.modules[key].providers.map((provider) => [provider.id, provider]))
    for (const provider of previous.modules[key].providers) {
      if (provider.protocol && !persisted.has(provider.id)) delete providers[provider.id]
    }
    for (const provider of persisted.values()) {
      providers[provider.id] ??= toDraftProvider(provider)
    }

    for (const [id, override] of Object.entries(input[key]?.providers ?? {})) {
      const local = providers[id]
      if (!local) continue
      if (override.added === false && !local.added) {
        const provider = persisted.get(id)
        if (provider && !provider.added) providers[id] = toDraftProvider(provider)
      } else if (override.apiKey !== undefined && local.keyDirty && (override.apiKey ?? '') === local.apiKey.trim()) {
        providers[id] = { ...local, keyDirty: false, keyMasked: false }
      }
    }
    next = { ...next, [key]: { ...next[key], providers } }
  }
  return next
}
