import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { LOCAL_USER_ID } from '../identity.js'
import type { Db } from '../db/index.js'
import { providerSettings } from '../db/schema.js'
import { createAgentLlmProvidersFromEnv } from '@dreamloom/agent-runtime'
import type { AgentLlmEnvConfig } from '@dreamloom/agent-runtime'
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
import { discoverMagpie } from './magpie.js'
import type { AgentLocale } from '@dreamloom/agent-runtime/i18n/locale'
import { pick } from '@dreamloom/agent-runtime/i18n/localized'
import {
  PROVIDER_CATALOG,
  PROVIDER_MODULES,
  catalogEntry,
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

function httpUrl(value: unknown, label: string): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'string') throw new ProviderSettingsError(`${label} must be a URL or null`)
  const trimmed = value.trim()
  if (trimmed === '') throw new ProviderSettingsError(`${label} must not be empty (use null to clear)`)
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new ProviderSettingsError(`${label} must be a valid URL`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ProviderSettingsError(`${label} must use http(s)`)
  }
  return trimmed.replace(/\/+$/, '')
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
      if (!catalog.providers.some((entry) => entry.id === id)) {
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
      if (!catalog.providers.some((entry) => entry.id === id)) {
        throw new ProviderSettingsError(`${module}.providers has an unknown provider: ${id}`)
      }
      if (!isRecord(raw)) throw new ProviderSettingsError(`${module}.providers.${id} must be an object`)
      const override: ProviderOverride = {}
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
        const base = httpUrl(raw['baseUrl'], `${module}.providers.${id}.baseUrl`)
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
  const next: ProviderModuleSettings = {
    ...(current ?? {}),
    providers: { ...(current?.providers ?? {}) },
  }
  if (input.defaultProvider !== undefined) next.defaultProvider = input.defaultProvider
  if (input.publicBaseUrl !== undefined) next.publicBaseUrl = input.publicBaseUrl
  for (const [id, override] of Object.entries(input.providers ?? {})) {
    const existing: ProviderOverride = { ...(next.providers?.[id] ?? {}) }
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
    next.providers![id] = existing
  }
  return next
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
    if (override.enabled === false) {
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

  constructor(private readonly options: ProviderSettingsServiceOptions) {
    this.current = options.initial
  }

  get magpieEnabled(): boolean {
    return isMagpieEnabled(this.options.env)
  }

  magpieCatalog() {
    const override = this.settings.agentLlm?.providers?.['magpie']
    const baseUrl = override?.baseUrl || this.options.env['MAGPIE_BASE_URL'] || MAGPIE_DEFAULT_BASE_URL
    return discoverMagpie(baseUrl, override?.apiKey || this.options.env['MAGPIE_API_KEY'])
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
          const fallbackBase = entry.envBaseFallbacks
            ?.map((key) => this.options.env[key])
            .find((value): value is string => Boolean(value))
          const configuredBase =
            override?.baseUrl ?? (entry.id === 'magpie' ? envBase || undefined : envBase) ??
            fallbackBase ?? entry.defaultBaseUrl ?? null
          const authOptional = magpieAuthOptional(entry, this.options.env, configuredBase)
          const configuredModel =
            override?.model ??
            (entry.envModel ? this.options.env[entry.envModel] : undefined) ??
            entry.defaultModel ??
            null
          return {
            id: entry.id,
            label: entry.label,
            envKey: entry.envKey,
            envKeyAliases: entry.envKeyAliases ?? [],
            hasKey: source !== 'none',
            keySource: source,
            enabled,
            effectiveEnabled: enabled && (source !== 'none' || authOptional),
            ...(authOptional ? { authOptional } : {}),
            baseUrl: configuredBase,
            model: configuredModel,
            defaultBaseUrl: entry.defaultBaseUrl ?? null,
            defaultModel: entry.defaultModel ?? null,
          }
        }),
      }
    }
    return { modules, warnings: this.warnings.map((warning) => warningText(warning, locale)) }
  }

  async update(input: unknown, locale: AgentLocale = 'zh-CN'): Promise<ProviderSettingsResponse> {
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
      return {
        agentLlm: createAgentLlmProvidersFromEnv(moduleEnv(this.options.env, 'agentLlm', settings.agentLlm)),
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
