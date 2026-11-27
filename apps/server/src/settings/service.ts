import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { LOCAL_USER_ID } from '../identity.js'
import type { Db } from '../db/index.js'
import { providerSettings } from '../db/schema.js'
import { createAgentLlmProvidersFromEnv } from '@dreamloom/agent-runtime'
import type { AgentLlmEnvConfig, CustomAgentLlmProviderConfig } from '@dreamloom/agent-runtime'
import { normalizeCustomAgentBaseUrl } from '@dreamloom/agent-runtime/agent/llm/custom'
import { normalizeKimiBaseUrl } from '@dreamloom/agent-runtime/agent/llm/kimi'
import {
  isMagpieEnabled,
  isMagpieLoopbackBaseUrl,
  MAGPIE_DEFAULT_BASE_URL,
} from '@dreamloom/agent-runtime/agent/llm/magpie'
import { createImageGenProvidersFromEnv } from '../imagegen/index.js'
import type { ImageGenEnvConfig } from '../imagegen/index.js'
import { createVideoGenProvidersFromEnv } from '../videogen/index.js'
import type { VideoGenEnvConfig } from '../videogen/index.js'
import { decryptSettings, encryptSettings } from './crypto.js'
import { probeCustomProvider, type CustomProviderProbe } from './custom-probe.js'
import { discoverMagpie } from './magpie.js'
import type { AgentLocale } from '@dreamloom/agent-runtime/i18n/locale'
import { pick } from '@dreamloom/agent-runtime/i18n/localized'
import {
  PROVIDER_CATALOG,
  PROVIDER_MODULES,
  catalogEntry,
  type CustomProviderProtocol,
  type ProviderCatalogEntry,
  type ProviderKeySource,
  type ProviderModuleKey,
  type ProviderModuleSettings,
  type ProviderModuleView,
  type ProviderOverride,
  type ProviderSettings,
  type ProviderSettingsResponse,
  type ProviderSettingsView,
} from './types.js'

const SETTINGS_ID = 'global'
const SETTINGS_DRAMA_ID = 'local'
const CUSTOM_PROVIDER_ID = /^custom-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Structured warning: the route renders it in the request's language. */
type SettingsWarning = { code: 'unreadableSavedSettings'; detail: string }

const WARNING_TEXT: Record<AgentLocale, (detail: string) => string> = {
  'zh-CN': (detail) => `无法读取已保存的 API 设置（${detail}）；当前使用环境变量配置。`,
  en: (detail) => `Could not read the saved API settings (${detail}); using environment variables for now.`,
  ja: (detail) => `保存済みの API 設定を読み取れませんでした（${detail}）。現在は環境変数の設定を使用しています。`,
  ru: (detail) =>
    `Не удалось прочитать сохранённые настройки API (${detail}); сейчас используются переменные окружения.`,
  fr: (detail) => `Impossible de lire les paramètres d’API enregistrés (${detail}). Les variables d’environnement sont utilisées.`,
  es: (detail) => `No se pudo leer la configuración de API guardada (${detail}). Se está usando la configuración de las variables de entorno.`,
  pt: (detail) => `Não foi possível ler as configurações de API salvas (${detail}). As variáveis de ambiente estão em uso.`,
  ko: (detail) => `저장된 API 설정을 읽을 수 없습니다(${detail}). 현재 환경 변수 설정을 사용합니다.`,
}

function warningText(warning: SettingsWarning, locale: AgentLocale): string {
  return WARNING_TEXT[locale](warning.detail)
}

export class ProviderSettingsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProviderSettingsError'
  }
}

export type ProviderConfigSet = {
  agentLlm: AgentLlmEnvConfig
  imageGen: ImageGenEnvConfig
  videoGen: VideoGenEnvConfig
}

export type ProviderSettingsServiceOptions = {
  db: Db
  /** Environment values used as defaults under the DB overrides. */
  env: Record<string, string | undefined>
  /** AES-256-GCM key for the encrypted payload. */
  key: Buffer
  /** Boot registries, used before any settings row exists / if decryption fails. */
  initial: ProviderConfigSet
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalText(value: unknown, label: string, max: number): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'string') throw new ProviderSettingsError(`${label} must be a string or null`)
  const trimmed = value.trim()
  if (trimmed === '') throw new ProviderSettingsError(`${label} must not be empty (use null to clear)`)
  if (trimmed.length > max) throw new ProviderSettingsError(`${label} is too long (max ${max})`)
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new ProviderSettingsError(`${label} must not contain control characters`)
  }
  return trimmed
}

function httpUrl(value: unknown, label: string, custom = false): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'string') throw new ProviderSettingsError(`${label} must be a URL or null`)
  const trimmed = value.trim()
  if (trimmed === '') throw new ProviderSettingsError(`${label} must not be empty (use null to clear)`)
  if (custom && (trimmed.length > 2048 || /[\u0000-\u001f\u007f]/.test(value))) {
    throw new ProviderSettingsError(`${label} exceeds 2048 characters or contains control characters`)
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new ProviderSettingsError(`${label} must be a valid URL`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ProviderSettingsError(`${label} must use http(s)`)
  }
  if (custom) {
    const authority = /^https?:\/\/([^/?#]+)/i.exec(trimmed)?.[1]
    if (!authority || authority.includes('@') || /[?#\\]/.test(trimmed)) {
      throw new ProviderSettingsError(`${label} must be a base URL without credentials, a query, or a fragment`)
    }
  }
  return trimmed.replace(/\/+$/, '')
}

function isCustomProvider(module: ProviderModuleKey, id: string): boolean {
  return module === 'agentLlm' && CUSTOM_PROVIDER_ID.test(id)
}

function validateModuleInput(
  module: ProviderModuleKey,
  value: unknown,
  catalog = PROVIDER_CATALOG[module],
): ProviderModuleSettings {
  if (!isRecord(value)) throw new ProviderSettingsError(`${module} must be an object`)
  const result: ProviderModuleSettings = {}

  if ('defaultProvider' in value) {
    const raw = value['defaultProvider']
    if (raw === null) {
      result.defaultProvider = null
    } else if (typeof raw === 'string' && raw.trim() !== '') {
      const id = raw.trim()
      if (!isCustomProvider(module, id) && !catalog.providers.some((entry) => entry.id === id)) {
        throw new ProviderSettingsError(`${module}.defaultProvider is not a known provider: ${id}`)
      }
      result.defaultProvider = id
    } else {
      throw new ProviderSettingsError(`${module}.defaultProvider must be a provider id or null`)
    }
  }

  if ('publicBaseUrl' in value) {
    if (catalog.publicBaseUrlEnv === undefined) {
      throw new ProviderSettingsError(`${module} does not support publicBaseUrl`)
    }
    result.publicBaseUrl = httpUrl(value['publicBaseUrl'], `${module}.publicBaseUrl`) ?? null
  }

  if ('providers' in value && value['providers'] !== undefined) {
    if (!isRecord(value['providers'])) throw new ProviderSettingsError(`${module}.providers must be an object`)
    const providers: Record<string, ProviderOverride> = {}
    for (const [id, raw] of Object.entries(value['providers'])) {
      const custom = isCustomProvider(module, id)
      if (!custom && !catalog.providers.some((entry) => entry.id === id)) {
        throw new ProviderSettingsError(`${module}.providers has an unknown provider: ${id}`)
      }
      if (!isRecord(raw)) throw new ProviderSettingsError(`${module}.providers.${id} must be an object`)
      const override: ProviderOverride = {}
      if ('added' in raw) {
        if (typeof raw['added'] !== 'boolean') {
          throw new ProviderSettingsError(`${module}.providers.${id}.added must be a boolean`)
        }
        override.added = raw['added']
      }
      if ('protocol' in raw) {
        if (!custom || (raw['protocol'] !== 'openai' && raw['protocol'] !== 'anthropic')) {
          throw new ProviderSettingsError(`${module}.providers.${id}.protocol must be openai or anthropic for a custom provider`)
        }
        override.protocol = raw['protocol']
      }
      if ('label' in raw) {
        const name = optionalText(raw['label'], `${module}.providers.${id}.label`, 80)
        if (!custom || !name) throw new ProviderSettingsError(`${module}.providers.${id}.label must be a name for a custom provider`)
        override.label = name
      }
      if ('enabled' in raw) {
        if (raw['enabled'] === null) {
          // null clears the override
        } else if (typeof raw['enabled'] === 'boolean') {
          override.enabled = raw['enabled']
        } else {
          throw new ProviderSettingsError(`${module}.providers.${id}.enabled must be a boolean or null`)
        }
      }
      if ('apiKey' in raw) {
        const key = optionalText(raw['apiKey'], `${module}.providers.${id}.apiKey`, 500)
        if (key !== undefined) override.apiKey = key
      }
      if ('baseUrl' in raw) {
        const base = httpUrl(raw['baseUrl'], `${module}.providers.${id}.baseUrl`, custom)
        if (base !== undefined) override.baseUrl = base
      }
      if ('model' in raw) {
        const model = optionalText(raw['model'], `${module}.providers.${id}.model`, 200)
        if (model !== undefined) override.model = model
      }
      providers[id] = override
    }
    result.providers = providers
  }

  return result
}

function mergeModule(
  current: ProviderModuleSettings | undefined,
  input: ProviderModuleSettings,
): ProviderModuleSettings {
  const providers = { ...current?.providers }
  const next: ProviderModuleSettings = {
    ...(current ?? {}),
    providers,
  }
  if (input.defaultProvider !== undefined) next.defaultProvider = input.defaultProvider
  if (input.publicBaseUrl !== undefined) next.publicBaseUrl = input.publicBaseUrl
  for (const [id, override] of Object.entries(input.providers ?? {})) {
    const custom = CUSTOM_PROVIDER_ID.test(id)
    if (override.added === false) {
      if (custom) delete providers[id]
      // A catalog provider needs a removal marker so env credentials cannot re-enable it.
      else providers[id] = { added: false }
      if (input.defaultProvider === undefined && next.defaultProvider === id) delete next.defaultProvider
      continue
    }
    const previous = providers[id]
    const existing: ProviderOverride = { ...previous }
    if ((existing.added === false || (custom && !previous)) && override.added !== true) {
      throw new ProviderSettingsError(`Provider "${id}" must be added again before updating its configuration`)
    }
    if (override.added || Object.keys(existing).length > 0) existing.added = true
    if ('enabled' in override) {
      if (override.enabled === undefined) delete existing.enabled
      else existing.enabled = override.enabled
    }
    if ('apiKey' in override) {
      if (override.apiKey === null) delete existing.apiKey
      else if (override.apiKey !== undefined) existing.apiKey = override.apiKey
    }
    if ('baseUrl' in override) {
      if (override.baseUrl === null) delete existing.baseUrl
      else if (override.baseUrl !== undefined) existing.baseUrl = override.baseUrl
    }
    if ('model' in override) {
      if (override.model === null) delete existing.model
      else if (override.model !== undefined) existing.model = override.model
    }
    if (custom) {
      if (existing.protocol && override.protocol && existing.protocol !== override.protocol) {
        throw new ProviderSettingsError(`The protocol of custom provider "${id}" cannot be changed`)
      }
      if (override.protocol !== undefined) existing.protocol = override.protocol
      if (override.label !== undefined) existing.label = override.label
      if (!existing.protocol || !existing.label || !existing.baseUrl || !existing.model) {
        throw new ProviderSettingsError(`Custom provider "${id}" requires a protocol, name, Base URL, and model`)
      }
    }
    providers[id] = existing
  }
  return next
}

type CustomProviderDefinition = ProviderOverride & {
  added: true
  protocol: CustomProviderProtocol
  label: string
  baseUrl: string
  model: string
}

function isCustomProviderDefinition(id: string, candidate: ProviderOverride | undefined): candidate is CustomProviderDefinition {
  return CUSTOM_PROVIDER_ID.test(id) && candidate?.added === true &&
    Boolean(candidate.protocol && candidate.label && candidate.baseUrl && candidate.model)
}

function customProviderConfig(
  id: string,
  candidate: ProviderOverride | undefined,
): CustomAgentLlmProviderConfig | undefined {
  if (!isCustomProviderDefinition(id, candidate) || candidate.enabled === false || !candidate.apiKey) return undefined
  const { protocol, label, baseUrl, model, apiKey } = candidate
  return { id, protocol, label, baseUrl, model, apiKey }
}

function customProviderViews(settings: ProviderModuleSettings | undefined, registry: AgentLlmEnvConfig): ProviderSettingsView[] {
  return Object.entries(settings?.providers ?? {}).flatMap<ProviderSettingsView>(([id, provider]) => {
    if (!isCustomProviderDefinition(id, provider)) return []
    return [{
      id,
      label: provider.label,
      protocol: provider.protocol,
      envKey: '',
      envKeyAliases: [],
      added: true,
      hasKey: Boolean(provider.apiKey),
      keySource: provider.apiKey ? 'settings' : 'none',
      enabled: provider.enabled !== false,
      effectiveEnabled: registry.providers.has(id),
      baseUrl: provider.baseUrl,
      model: provider.model,
      defaultBaseUrl: null,
      defaultModel: null,
    }]
  })
}

function moduleEnv(
  base: Record<string, string | undefined>,
  module: ProviderModuleKey,
  settings: ProviderModuleSettings | undefined,
): Record<string, string | undefined> {
  const env = { ...base }
  const catalog = PROVIDER_CATALOG[module]
  for (const entry of catalog.providers) {
    const override = settings?.providers?.[entry.id]
    if (!override) continue
    const credentialKeys = credentialEnvKeys(entry)
    if (override.added === false || override.enabled === false) {
      for (const key of credentialKeys) delete env[key]
      if (entry.id === 'magpie') env['MAGPIE_ENABLED'] = '0'
      continue
    }
    if (override.apiKey !== undefined) {
      for (const key of credentialKeys) delete env[key]
      if (override.apiKey !== null) env[entry.envKey] = override.apiKey
    }
    if (entry.envBase !== undefined && override.baseUrl !== undefined) {
      if (override.baseUrl === null) delete env[entry.envBase]
      else env[entry.envBase] = override.baseUrl
    }
    if (entry.envModel !== undefined && override.model !== undefined) {
      if (override.model === null) delete env[entry.envModel]
      else env[entry.envModel] = override.model
    }
  }
  const inheritedDefault = env[catalog.defaultProviderEnv]
  if (inheritedDefault && settings?.providers?.[inheritedDefault]?.added === false) {
    delete env[catalog.defaultProviderEnv]
  }
  if (settings?.defaultProvider !== undefined) {
    if (settings.defaultProvider === null) delete env[catalog.defaultProviderEnv]
    else env[catalog.defaultProviderEnv] = settings.defaultProvider
  }
  if (module === 'agentLlm' && env[catalog.defaultProviderEnv] === 'magpie' && !isMagpieEnabled(base)) {
    delete env[catalog.defaultProviderEnv]
  }
  if (catalog.publicBaseUrlEnv !== undefined && settings?.publicBaseUrl !== undefined) {
    if (settings.publicBaseUrl === null) delete env[catalog.publicBaseUrlEnv]
    else env[catalog.publicBaseUrlEnv] = settings.publicBaseUrl
  }
  return env
}

function credentialEnvKeys(entry: ProviderCatalogEntry): string[] {
  return [entry.envKey, ...(entry.envKeyAliases ?? [])]
}

function keySource(override: ProviderOverride | undefined, env: Record<string, string | undefined>, entry: ProviderCatalogEntry): ProviderKeySource {
  if (override?.apiKey) return 'settings'
  if (credentialEnvKeys(entry).some((key) => Boolean(env[key]))) return 'env'
  return 'none'
}

function configuredProviderBaseUrl(entry: ProviderCatalogEntry, override: ProviderOverride | undefined, env: Record<string, string | undefined>) {
  const envBase = entry.envBase ? env[entry.envBase] : undefined
  const fallbackBase = entry.envBaseFallbacks?.map((key) => env[key]).find(Boolean)
  return override?.baseUrl ?? (entry.id === 'magpie' ? envBase || undefined : envBase) ??
    fallbackBase ?? entry.defaultBaseUrl ?? null
}

function probeApiKey(value: unknown): string | undefined {
  const apiKey = optionalText(value, 'apiKey', 500)
  if (apiKey === null || (apiKey && /^•+$/.test(apiKey))) {
    throw new ProviderSettingsError('apiKey must be a credential string')
  }
  return apiKey
}

function magpieAuthOptional(
  entry: ProviderCatalogEntry,
  env: Record<string, string | undefined>,
  baseUrl: string | null | undefined,
): boolean {
  return entry.id === 'magpie' && isMagpieEnabled(env) && isMagpieLoopbackBaseUrl(baseUrl)
}

/**
 * First module whose default provider would be unavailable after applying the pending overrides.
 */
function unavailableDefaultProvider(
  next: ProviderSettings,
  base: Record<string, string | undefined>,
): { module: ProviderModuleKey; requested: string } | null {
  for (const module of PROVIDER_MODULES) {
    const env = moduleEnv(base, module, next[module])
    const requested = env[PROVIDER_CATALOG[module].defaultProviderEnv]
    if (requested === undefined || requested === '') continue
    if (isCustomProvider(module, requested)) {
      if (!customProviderConfig(requested, next[module]?.providers?.[requested])) return { module, requested }
      continue
    }
    const entry = catalogEntry(module, requested)
    if (!entry) return { module, requested }
    const hasCredential = credentialEnvKeys(entry).some((key) => Boolean(env[key]))
    const authOptional = magpieAuthOptional(entry, env, env['MAGPIE_BASE_URL'])
    if (!hasCredential && !authOptional) return { module, requested }
  }
  return null
}

/** Localized explanation for the rejected default provider. */
function defaultProviderDenied(
  { module, requested }: { module: ProviderModuleKey; requested: string },
  locale: AgentLocale,
): string {
  const label = pick(PROVIDER_CATALOG[module].label, locale)
  switch (locale) {
    case 'zh-CN':
      return `${label}的默认服务商 "${requested}" 未启用或缺少 API Key`
    case 'ja':
      return `${label}: 既定のプロバイダー "${requested}" が無効か、API キーがありません`
    case 'ru':
      return `${label}: провайдер по умолчанию "${requested}" отключён или для него нет API-ключа`
    default:
      return `${label}: the default provider "${requested}" is disabled or has no API key`
  }
}

function replaceConfig<T extends { providers: Map<string, unknown>; defaultProvider?: string; publicBaseUrl?: string }>(
  target: T,
  source: T,
): void {
  target.providers = source.providers
  if (source.defaultProvider === undefined) delete target.defaultProvider
  else target.defaultProvider = source.defaultProvider
  if ('publicBaseUrl' in target || 'publicBaseUrl' in source) {
    if (source.publicBaseUrl === undefined) delete target.publicBaseUrl
    else target.publicBaseUrl = source.publicBaseUrl
  }
}

export class ProviderSettingsService {
  private settings: ProviderSettings = {}
  private current: ProviderConfigSet
  private warnings: SettingsWarning[] = []
  private updates: Promise<void> = Promise.resolve()

  constructor(private readonly options: ProviderSettingsServiceOptions) {
    this.current = options.initial
  }

  get magpieEnabled(): boolean {
    return isMagpieEnabled(this.options.env)
  }

  async agentChatProviders(config: AgentLlmEnvConfig): Promise<AgentLlmEnvConfig> {
    const { providers } = config
    const magpie = providers.get('magpie')
    if (!magpie || !this.magpieEnabled || this.isMagpieAdded()) return config
    const defaultModel = magpie.capabilities.models[0]
    const { models } = await this.magpieCatalog()
    if (config.providers !== providers || models.some(({ id }) => id === defaultModel)) {
      return config
    }
    const available = new Map(providers)
    available.delete('magpie')
    const defaultProvider = config.defaultProvider === 'magpie' ? available.keys().next().value : config.defaultProvider
    return { providers: available, ...(defaultProvider ? { defaultProvider } : {}) }
  }

  defaultCustomAgentProvider(): CustomAgentLlmProviderConfig | undefined {
    const { defaultProvider } = this.current.agentLlm
    return defaultProvider ? this.customAgentProvider(defaultProvider) : undefined
  }

  customAgentProvider(id: string): CustomAgentLlmProviderConfig | undefined {
    if (!this.current.agentLlm.providers.has(id)) return undefined
    return customProviderConfig(id, this.settings.agentLlm?.providers?.[id])
  }

  magpieCatalog() {
    const override = this.settings.agentLlm?.providers?.['magpie']
    const baseUrl = override?.baseUrl || this.options.env['MAGPIE_BASE_URL'] || MAGPIE_DEFAULT_BASE_URL
    return discoverMagpie(baseUrl, override?.apiKey || this.options.env['MAGPIE_API_KEY'])
  }

  private isMagpieAdded(): boolean {
    const { env } = this.options
    const settings = this.settings.agentLlm
    const override = settings?.providers?.['magpie']
    return override?.added ?? Boolean(
      env['MAGPIE_API_KEY'] || env['MAGPIE_BASE_URL']?.trim() || env['AGENT_MAGPIE_MODEL']?.trim() ||
      env['AGENT_LLM_DEFAULT_PROVIDER'] === 'magpie' || settings?.defaultProvider === 'magpie' ||
      (override && Object.keys(override).length > 0)
    )
  }

  async customProviderProbe(input: unknown, signal: AbortSignal): Promise<CustomProviderProbe> {
    if (!isRecord(input)) throw new ProviderSettingsError('probe must be an object')
    const { action, protocol, providerId } = input
    if (action !== 'test' && action !== 'models') throw new ProviderSettingsError('action must be test or models')
    if (protocol !== 'openai' && protocol !== 'anthropic') {
      throw new ProviderSettingsError('protocol must be openai or anthropic')
    }
    if (providerId !== undefined && (typeof providerId !== 'string' || !CUSTOM_PROVIDER_ID.test(providerId))) {
      throw new ProviderSettingsError('providerId must be a custom provider id')
    }
    const rawBase = httpUrl(input['baseUrl'], 'baseUrl', true)
    if (!rawBase) throw new ProviderSettingsError('baseUrl is required')
    const baseUrl = normalizeCustomAgentBaseUrl({ baseUrl: rawBase, protocol })
    let apiKey = probeApiKey(input['apiKey'])
    const model = optionalText(input['model'], 'model', 200) ?? undefined

    if (!apiKey && providerId) {
      const saved = this.settings.agentLlm?.providers?.[providerId]
      // A changed draft endpoint must never receive a credential from storage.
      if (isCustomProviderDefinition(providerId, saved) && saved.protocol === protocol &&
        normalizeCustomAgentBaseUrl(saved) === baseUrl) {
        apiKey = saved.apiKey ?? undefined
      }
    }
    if (!apiKey) return { status: 'keyRequired' }
    return probeCustomProvider({ protocol, baseUrl, apiKey }, action, signal, model)
  }

  async agentProviderModelCatalog(providerId: string, input: unknown, signal: AbortSignal): Promise<CustomProviderProbe> {
    const entry = catalogEntry('agentLlm', providerId)
    if (!entry?.modelCatalog) throw new ProviderSettingsError('provider does not have a model catalog')
    if (!isRecord(input)) throw new ProviderSettingsError('catalog request must be an object')
    const { protocol, officialBaseUrl } = entry.modelCatalog
    const rawBase = httpUrl(input['baseUrl'], 'baseUrl', true)
    if (!rawBase) throw new ProviderSettingsError('baseUrl is required')
    const normalizeBase = (baseUrl: string) => normalizeCustomAgentBaseUrl({
      protocol,
      baseUrl: entry.id === 'kimi' ? normalizeKimiBaseUrl(baseUrl) : baseUrl,
    })
    const baseUrl = normalizeBase(rawBase)
    let apiKey = probeApiKey(input['apiKey'])
    if (!apiKey) {
      const override = this.settings.agentLlm?.providers?.[entry.id]
      const configuredBase = configuredProviderBaseUrl(entry, override, this.options.env)
      if (configuredBase && normalizeBase(configuredBase) === baseUrl) {
        apiKey = override?.apiKey ?? credentialEnvKeys(entry).map((key) => this.options.env[key]).find(Boolean)
      }
    }
    if (!apiKey) return { status: 'keyRequired' }
    // The official OpenCode Go directory has its own prefix on the same host.
    const catalogBase = officialBaseUrl && entry.defaultBaseUrl && baseUrl === normalizeBase(entry.defaultBaseUrl)
      ? officialBaseUrl
      : baseUrl
    return probeCustomProvider({ protocol, baseUrl: catalogBase, apiKey }, 'models', signal)
  }

  private catalog(module: ProviderModuleKey) {
    const catalog = PROVIDER_CATALOG[module]
    if (module !== 'agentLlm' || this.magpieEnabled) return catalog
    return { ...catalog, providers: catalog.providers.filter(({ id }) => id !== 'magpie') }
  }

  async load(): Promise<void> {
    const rows = await this.options.db
      .select()
      .from(providerSettings)
      .where(eq(providerSettings.id, SETTINGS_ID))
      .limit(1)
    const row = rows[0]
    if (!row) return
    try {
      const decrypted = decryptSettings(this.options.key, row.payload)
      const normalized = this.normalizeStored(decrypted)
      const configs = this.buildConfigs(normalized)
      this.settings = normalized
      this.current = configs
    } catch (err) {
      // Keep the code, not a rendered sentence: the same warning is read by
      // whichever language the next request asks for. The decrypt error's own
      // message stays verbatim — it is diagnostic detail, not UI copy.
      this.warnings.push({
        code: 'unreadableSavedSettings',
        detail: err instanceof Error ? err.message : String(err),
      })
    }
  }

  applyTo(app: FastifyInstance): void {
    // Fastify decorations are not reliably assignable after registration;
    // mutate the decorated config objects in place so per-request readers see
    // the rebuilt registries.
    replaceConfig(app.imageGen, this.current.imageGen)
    replaceConfig(app.videoGen, this.current.videoGen)
    replaceConfig(app.agentLlm, this.current.agentLlm)
  }

  view(locale: AgentLocale = 'zh-CN'): ProviderSettingsResponse {
    const modules = {} as Record<ProviderModuleKey, ProviderModuleView>
    for (const module of PROVIDER_MODULES) {
      const catalog = this.catalog(module)
      const settings = this.settings[module]
      const configured = this.current[module]
      modules[module] = {
        defaultProvider: configured.defaultProvider ?? null,
        publicBaseUrl:
          settings && settings.publicBaseUrl !== undefined
            ? settings.publicBaseUrl
            : (catalog.publicBaseUrlEnv ? this.options.env[catalog.publicBaseUrlEnv] : undefined) ?? null,
        providers: catalog.providers.map((entry): ProviderSettingsView => {
          const override = settings?.providers?.[entry.id]
          const source = keySource(override, this.options.env, entry)
          const enabled = override?.enabled ?? true
          const envBase = entry.envBase ? this.options.env[entry.envBase] : undefined
          const envModel = entry.envModel ? this.options.env[entry.envModel] : undefined
          const configuredBase = configuredProviderBaseUrl(entry, override, this.options.env)
          const authOptional = magpieAuthOptional(entry, this.options.env, configuredBase)
          // The runtime enables loopback Magpie by default. Only explicit setup adds it to the UI.
          const explicitlyConfigured = entry.id === 'magpie'
            ? Boolean(envBase?.trim() || envModel?.trim() || this.options.env[catalog.defaultProviderEnv] === entry.id)
            : configured.providers.has(entry.id)
          const hasOverrides = override !== undefined && Object.keys(override).length > 0
          const added = override?.added ?? (
            explicitlyConfigured || source !== 'none' || settings?.defaultProvider === entry.id || hasOverrides
          )
          return {
            id: entry.id,
            label: entry.label,
            envKey: entry.envKey,
            envKeyAliases: entry.envKeyAliases ?? [],
            ...(entry.modelCatalog ? { modelCatalog: true } : {}),
            added,
            hasKey: source !== 'none',
            keySource: source,
            enabled,
            effectiveEnabled: override?.added !== false && enabled && (source !== 'none' || authOptional),
            ...(authOptional ? { authOptional } : {}),
            baseUrl: configuredBase,
            model: override?.model ?? envModel ?? entry.defaultModel ?? null,
            defaultBaseUrl: entry.defaultBaseUrl ?? null,
            defaultModel: entry.defaultModel ?? null,
          }
        }).concat(module === 'agentLlm' ? customProviderViews(settings, this.current.agentLlm) : []),
      }
    }
    return { modules, warnings: this.warnings.map((warning) => warningText(warning, locale)) }
  }

  update(input: unknown, locale: AgentLocale = 'zh-CN'): Promise<ProviderSettingsResponse> {
    // Each patch merges into the settings committed by the preceding update.
    const pending = this.updates.then(() => this.persistUpdate(input, locale))
    this.updates = pending.then(() => undefined, () => undefined)
    return pending
  }

  private async persistUpdate(input: unknown, locale: AgentLocale): Promise<ProviderSettingsResponse> {
    if (!isRecord(input)) throw new ProviderSettingsError('body must be an object')
    const next: ProviderSettings = {
      ...this.settings,
    }
    for (const module of PROVIDER_MODULES) {
      if (!(module in input) || input[module] === undefined) continue
      const validated = validateModuleInput(module, input[module], this.catalog(module))
      next[module] = mergeModule(this.settings[module], validated)
    }

    // 默认服务商必须真的可用。先在这里查:注册表构建器抛的是环境变量口径的
    // 英文错误(IMAGE_GEN_DEFAULT_PROVIDER "x" has no API key…),直接冒到设置
    // 页会变成一句和界面语言无关的开发者文案。
    const unavailable = unavailableDefaultProvider(next, this.options.env)
    if (unavailable !== null) {
      throw new ProviderSettingsError(defaultProviderDenied(unavailable, locale))
    }

    const configs = this.buildConfigs(next)
    const payload = encryptSettings(this.options.key, next)
    const now = Date.now()
    await this.options.db
      .insert(providerSettings)
      .values({
        id: SETTINGS_ID,
        dramaId: SETTINGS_DRAMA_ID,
        userId: LOCAL_USER_ID,
        payload,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: providerSettings.id,
        set: { payload, updatedAt: now, dramaId: SETTINGS_DRAMA_ID, userId: LOCAL_USER_ID },
      })

    this.settings = next
    this.current = configs
    this.warnings = []
    return this.view(locale)
  }

  private buildConfigs(settings: ProviderSettings): ProviderConfigSet {
    try {
      const customProviders = Object.entries(settings.agentLlm?.providers ?? {}).flatMap(([id, override]) => {
        const provider = customProviderConfig(id, override)
        return provider ? [provider] : []
      })
      return {
        agentLlm: createAgentLlmProvidersFromEnv(moduleEnv(this.options.env, 'agentLlm', settings.agentLlm), customProviders),
        imageGen: createImageGenProvidersFromEnv(moduleEnv(this.options.env, 'imageGen', settings.imageGen)),
        videoGen: createVideoGenProvidersFromEnv(moduleEnv(this.options.env, 'videoGen', settings.videoGen)),
      }
    } catch (err) {
      throw new ProviderSettingsError(err instanceof Error ? err.message : String(err))
    }
  }

  private normalizeStored(value: unknown): ProviderSettings {
    if (!isRecord(value)) throw new ProviderSettingsError('stored settings must be an object')
    const result: ProviderSettings = {}
    for (const module of PROVIDER_MODULES) {
      if (!(module in value) || value[module] === undefined) continue
      const validated = validateModuleInput(module, value[module])
      const merged = mergeModule(undefined, validated)
      // Stored overrides may not contain empty entries; keep the shape small.
      if (merged.providers && Object.keys(merged.providers).length === 0) delete merged.providers
      if (
        merged.defaultProvider === undefined &&
        merged.publicBaseUrl === undefined &&
        merged.providers === undefined
      ) {
        continue
      }
      result[module] = merged
    }
    return result
  }
}
