import { appConfig } from '../config.js'

export type ProviderKeySource = 'settings' | 'env' | 'none'
export type CustomProviderProtocol = 'openai' | 'anthropic'
export type ImageModelDefaultKind = 'generation' | 'edit'
export type ModelSelection = { provider: string; model: string }
export type ProviderModel = { id: string; label: string; enabled: boolean }

export type ProviderSettingsView = {
  id: string
  label: string
  supplier?: { id: string; label: string }
  protocol?: CustomProviderProtocol
  envKey: string
  envKeyAliases: string[]
  modelCatalog?: true
  added: boolean
  hasKey: boolean
  keySource: ProviderKeySource
  authOptional?: boolean
  authMode?: 'oauth' | 'token'
  oauthConnected?: boolean
  enabled: boolean
  effectiveEnabled: boolean
  baseUrl: string | null
  projectId?: string | null
  model: string | null
  defaultBaseUrl: string | null
  defaultModel: string | null
  models?: ProviderModel[]
}

export type ProviderModuleView = {
  defaultProvider: string | null
  publicBaseUrl: string | null
  higgsfieldUploads?: boolean
  modelDefaults?: Partial<Record<ImageModelDefaultKind, ModelSelection>>
  providers: ProviderSettingsView[]
}

export type ProviderModuleKey = 'agentLlm' | 'imageGen' | 'videoGen'

export type ProviderSettingsResponse = {
  modules: Record<ProviderModuleKey, ProviderModuleView>
  warnings: string[]
}

export type ProviderOverrideInput = {
  added?: boolean
  protocol?: CustomProviderProtocol
  label?: string
  enabled?: boolean | null
  apiKey?: string | null
  baseUrl?: string | null
  projectId?: string | null
  model?: string | null
  modelIds?: string[]
  disabledModels?: string[]
}

export type ProviderModuleInput = {
  defaultProvider?: string | null
  publicBaseUrl?: string | null
  higgsfieldUploads?: boolean
  modelDefaults?: Partial<Record<ImageModelDefaultKind, ModelSelection | null>>
  providers?: Record<string, ProviderOverrideInput>
}

export type ProviderSettingsInput = {
  agentLlm?: ProviderModuleInput
  imageGen?: ProviderModuleInput
  videoGen?: ProviderModuleInput
}

export class SettingsApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message)
    this.name = 'SettingsApiError'
  }
}

async function request<T>(path: string, method: string, body?: unknown, fetchFn: typeof fetch = fetch, signal?: AbortSignal): Promise<T> {
  const init: RequestInit = { method, ...(signal ? { signal } : {}) }
  if (body !== undefined) {
    init.headers = { 'content-type': 'application/json' }
    init.body = JSON.stringify(body)
  }
  const response = await fetchFn(`${appConfig.apiBase}/settings/${path}`, init)
  const payload = (await response.json().catch(() => null)) as
    | ({ error?: { code?: string; message?: string } } & Record<string, unknown>)
    | null
  if (!response.ok) {
    throw new SettingsApiError(
      payload?.error?.code ?? 'HTTP_ERROR',
      payload?.error?.message ?? `settings request failed with status ${response.status}`,
      response.status,
    )
  }
  return payload as T
}

export function getProviderSettings(fetchFn?: typeof fetch, signal?: AbortSignal): Promise<ProviderSettingsResponse> {
  return request<ProviderSettingsResponse>('providers', 'GET', undefined, fetchFn, signal)
}

export function authorizeLibTV() {
  return request<{ authorizeUrl: string; expiresAt: number }>('providers/libtv/authorize', 'POST')
}

export function disconnectLibTV() {
  return request<ProviderSettingsResponse>('providers/libtv/connection', 'DELETE')
}

export function saveProviderSettings(
  input: ProviderSettingsInput,
  fetchFn?: typeof fetch,
): Promise<ProviderSettingsResponse> {
  return request<ProviderSettingsResponse>('providers', 'PUT', input, fetchFn)
}

export type DataRootSettings = {
  directory: string
  pendingDirectory: string | null
  migrationFailed: boolean
  canPick: boolean
}

export function getDataRootSettings() {
  return request<DataRootSettings>('data-root', 'GET')
}

export function saveDataRootSettings(directory: string) {
  return request<DataRootSettings>('data-root', 'PUT', { directory })
}

export function pickDataRootDirectory() {
  return request<{ directory: string | null }>('data-root/pick', 'POST', {})
}

export type MagpieCatalog = {
  status: 'ready' | 'unreachable' | 'unauthorized' | 'error'
  models: { id: string; name: string }[]
}

export async function getMagpieCatalog(signal: AbortSignal): Promise<MagpieCatalog> {
  const response = await fetch(`${appConfig.apiBase}/settings/providers/magpie/catalog`, { signal })
  if (!response.ok) throw new Error(`Magpie catalog request failed with status ${response.status}`)
  return (await response.json()) as MagpieCatalog
}

export type CustomProviderProbeAction = 'test' | 'models'

export type CustomProviderProbeInput = {
  action: CustomProviderProbeAction
  protocol: CustomProviderProtocol
  baseUrl: string
  apiKey?: string
  providerId?: string
  model?: string
}

export type CustomProviderModel = { id: string; name: string }

export type CustomProviderProbeResult = {
  status: 'ready' | 'unauthorized' | 'unreachable' | 'unsupported' | 'incomplete' | 'needsModel' | 'keyRequired' | 'error'
  models?: CustomProviderModel[]
  model?: string
}

async function postProviderProbe(path: string, input: unknown, signal: AbortSignal): Promise<CustomProviderProbeResult> {
  const response = await fetch(`${appConfig.apiBase}/settings/providers/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
    signal,
    redirect: 'error',
  })
  if (!response.ok) throw new Error(`Provider probe failed with status ${response.status}`)
  return (await response.json()) as CustomProviderProbeResult
}

export function probeCustomProvider(input: CustomProviderProbeInput, signal: AbortSignal): Promise<CustomProviderProbeResult> {
  return postProviderProbe('custom/probe', input, signal)
}

export function getAgentProviderModels(id: string, input: { baseUrl: string; apiKey?: string }, signal: AbortSignal): Promise<CustomProviderProbeResult> {
  return postProviderProbe(`agent-llm/${encodeURIComponent(id)}/catalog`, input, signal)
}

/** App version and form, served by `/api/app-info` for the About block. */
export type AppInfo = {
  version: string
  runtime: 'desktop' | 'web'
  dataRoot?: true
}

export async function getAppInfo(fetchFn: typeof fetch = fetch): Promise<AppInfo> {
  const response = await fetchFn(`${appConfig.apiBase}/app-info`)
  if (!response.ok) {
    throw new Error(`app info request failed with status ${response.status}`)
  }
  return (await response.json()) as AppInfo
}
