import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Check, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { SecretInput } from '@/components/SecretInput.js'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslation } from '@/i18n/index.js'
import { LanguageToggle } from '@/i18n/LanguageToggle.js'
import {
  getAppInfo,
  getProviderSettings,
  saveProviderSettings,
  type AppInfo,
  type ProviderModuleKey,
  type ProviderModuleView,
  type ProviderSettingsInput,
  type ProviderSettingsResponse,
  type ProviderSettingsView,
} from '../settings/api.js'

export const MASKED_KEY = '••••••••••••'

type DraftProvider = {
  enabled: boolean
  apiKey: string
  /** True once the user edited the key; enables replace/clear autosave. */
  keyDirty: boolean
  /** True when apiKey is the display mask for an already-saved key. */
  keyMasked: boolean
  baseUrl: string
  model: string
}

type DraftModule = {
  defaultProvider: string
  publicBaseUrl: string
  providers: Record<string, DraftProvider>
}

type Draft = Record<ProviderModuleKey, DraftModule>

const MODULES: { key: ProviderModuleKey; label: string }[] = [
  { key: 'agentLlm', label: 'Agent 大模型' },
  { key: 'imageGen', label: '图片生成' },
  { key: 'videoGen', label: '视频生成' },
]

function toDraft(view: ProviderSettingsResponse): Draft {
  const draft = {} as Draft
  for (const { key } of MODULES) {
    const module = view.modules[key]
    draft[key] = {
      defaultProvider: module.defaultProvider ?? '',
      publicBaseUrl: module.publicBaseUrl ?? '',
      providers: Object.fromEntries(
        module.providers.map((provider) => [
          provider.id,
          {
            enabled: provider.enabled,
            apiKey: provider.hasKey ? MASKED_KEY : '',
            keyDirty: false,
            keyMasked: provider.hasKey,
            baseUrl: provider.baseUrl ?? '',
            model: provider.model ?? '',
          } satisfies DraftProvider,
        ]),
      ),
    }
  }
  return draft
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

function buildInput(view: ProviderSettingsResponse, draft: Draft): ProviderSettingsInput {
  const input: ProviderSettingsInput = {}
  for (const { key } of MODULES) {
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
    for (const provider of module.providers) {
      const local = current.providers[provider.id]
      if (!local) continue
      const override: NonNullable<(typeof providers)[string]> = {}
      if (local.enabled !== provider.enabled) override.enabled = local.enabled
      if (local.keyDirty) {
        const apiKey = local.apiKey.trim()
        override.apiKey = apiKey || null
      }
      const baseUrl = normalizeBaseUrl(local.baseUrl)
      if (baseUrl !== normalizeBaseUrl(provider.baseUrl ?? '')) {
        override.baseUrl = baseUrl || null
      }
      const model = local.model.trim()
      if (model !== (provider.model ?? '').trim()) {
        override.model = model || null
      }
      if (Object.keys(override).length > 0) providers[provider.id] = override
    }
    if (Object.keys(providers).length > 0) entry.providers = providers
    if (Object.keys(entry).length > 0) input[key] = entry
  }
  return input
}

function keyHint(provider: ProviderSettingsView): string {
  if (provider.keySource === 'settings') return '已配置（来自设置）；输入新 Key 替换'
  if (provider.keySource === 'env') {
    const names = [provider.envKey, ...provider.envKeyAliases].join(' / ')
    return `已配置（环境变量 ${names}）；输入新 Key 覆盖`
  }
  return '未配置，填写后自动保存'
}

function StatusBadge({ provider }: { provider: ProviderSettingsView }) {
  if (!provider.enabled) return <Badge variant="outline">已禁用</Badge>
  if (provider.effectiveEnabled) return <Badge variant="secondary">已启用</Badge>
  if (provider.hasKey) return <Badge variant="outline">Key 已配置</Badge>
  return <Badge variant="destructive">未配置</Badge>
}

function ModulePanel({
  moduleKey,
  module,
  draft,
  onChange,
}: {
  moduleKey: ProviderModuleKey
  module: ProviderModuleView
  draft: DraftModule
  onChange: (next: DraftModule) => void
}) {
  const setProvider = (id: string, patch: Partial<DraftProvider>) => {
    onChange({
      ...draft,
      providers: {
        ...draft.providers,
        [id]: { ...draft.providers[id]!, ...patch },
      },
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
          默认服务商
          <Select
            value={draft.defaultProvider || null}
            onValueChange={(value) => onChange({ ...draft, defaultProvider: value ?? '' })}
          >
            <SelectTrigger aria-label="默认服务商">
              <span className="flex-1 truncate text-left text-sm text-foreground">
                {module.providers.find((provider) => provider.id === draft.defaultProvider)?.label ??
                  '未选择'}
              </span>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {module.providers.map((provider) => (
                <SelectItem key={provider.id} value={provider.id}>
                  {provider.label}
                  {!provider.effectiveEnabled ? '（未配置）' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        {moduleKey !== 'agentLlm' && (
          <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
            素材公网地址
            <Input
              value={draft.publicBaseUrl}
              placeholder={module.publicBaseUrl ?? 'https://your-domain.example'}
              onChange={(event) => onChange({ ...draft, publicBaseUrl: event.target.value })}
            />
            <span className="text-[11px] text-muted-foreground">
              视频参考/音色等需要厂商拉取素材时使用；图片/音频可内联时可留空。
            </span>
          </label>
        )}
      </div>

      <div className="flex flex-col gap-3">
        {module.providers.map((provider) => {
          const local = draft.providers[provider.id]!
          const keyMasked = local.keyMasked && local.apiKey === MASKED_KEY
          return (
            <Card key={provider.id} data-testid={`settings-provider-${provider.id}`}>
              <CardHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={local.enabled}
                      onChange={(event) => setProvider(provider.id, { enabled: event.target.checked })}
                      aria-label={`启用 ${provider.label}`}
                    />
                    {provider.label}
                  </label>
                  <StatusBadge provider={provider} />
                  <span className="ml-auto text-[11px] text-muted-foreground">{provider.envKey}</span>
                </div>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5 text-xs text-muted-foreground sm:col-span-2">
                  API Key
                  <SecretInput
                    label={provider.label}
                    value={local.apiKey}
                    placeholder={keyHint(provider)}
                    masked={keyMasked}
                    onValueChange={(value) => {
                      const typed = keyMasked ? value.replace(/•/g, '') : value
                      setProvider(provider.id, {
                        apiKey: typed,
                        keyDirty: true,
                        keyMasked: false,
                      })
                    }}
                    onClearRequest={() =>
                      setProvider(provider.id, {
                        apiKey: '',
                        keyDirty: true,
                        keyMasked: false,
                      })
                    }
                  />
                  <span className="text-[11px] text-muted-foreground">
                    已保存的 Key 不会回显；输入新 Key 可替换，清空输入（选中删除或退格）可清除。
                  </span>
                </label>
                <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                  Base URL
                  <Input
                    value={local.baseUrl}
                    placeholder={provider.defaultBaseUrl ?? 'https://...'}
                    onChange={(event) => setProvider(provider.id, { baseUrl: event.target.value })}
                  />
                </label>
                {(provider.defaultModel !== null || provider.model !== null) && (
                  <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                    模型
                    <Input
                      value={local.model}
                      placeholder={provider.defaultModel ?? ''}
                      onChange={(event) => setProvider(provider.id, { model: event.target.value })}
                    />
                  </label>
                )}
              </CardContent>
            </Card>
          )
        })}
      </div>
    </div>
  )
}

const AUTO_SAVE_MS = 500

function markSubmittedKeys(draft: Draft, input: ProviderSettingsInput): Draft {
  let next = draft
  for (const { key } of MODULES) {
    const submitted = input[key]?.providers
    if (!submitted) continue
    for (const [id, override] of Object.entries(submitted)) {
      if (!('apiKey' in override)) continue
      const local = next[key].providers[id]
      if (!local || !local.keyDirty) continue
      const stillCurrent =
        override.apiKey === null
          ? local.apiKey.trim() === ''
          : local.apiKey.trim() === override.apiKey
      if (!stillCurrent) continue
      next = {
        ...next,
        [key]: {
          ...next[key],
          providers: {
            ...next[key].providers,
            [id]: { ...local, keyDirty: false, keyMasked: false },
          },
        },
      }
    }
  }
  return next
}

export function SettingsView() {
  const [view, setView] = useState<ProviderSettingsResponse | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const { t } = useTranslation()
  const draftRef = useRef<Draft | null>(null)
  const failedSignature = useRef<string | null>(null)
  const savingRef = useRef(false)

  draftRef.current = draft

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const next = await getProviderSettings()
      setView(next)
      setDraft(toDraft(next))
      failedSignature.current = null
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  // 版本信息独立加载:拿不到就显示占位,不影响设置页的保存流程。
  useEffect(() => {
    let cancelled = false
    void getAppInfo()
      .then((info) => {
        if (!cancelled) setAppInfo(info)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const commit = useCallback(async (input: ProviderSettingsInput, signature: string) => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      const next = await saveProviderSettings(input)
      setView(next)
      setDraft((current) => (current ? markSubmittedKeys(current, input) : current))
      failedSignature.current = null
      setError(null)
    } catch (err) {
      failedSignature.current = signature
      const message = err instanceof Error ? err.message : String(err)
      setError(message)
      toast.error(message)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }, [])

  const pending = useMemo(() => (view && draft ? buildInput(view, draft) : null), [view, draft])
  const hasPending = pending !== null && Object.keys(pending).length > 0

  useEffect(() => {
    if (!view || !draft || loading || saving) return
    const input = buildInput(view, draft)
    if (Object.keys(input).length === 0) return
    const signature = JSON.stringify(input)
    if (failedSignature.current === signature) return
    const timer = setTimeout(() => {
      void commit(input, signature)
    }, AUTO_SAVE_MS)
    return () => clearTimeout(timer)
  }, [view, draft, loading, saving, commit])

  const retry = () => {
    if (!view || !draft) return
    const input = buildInput(view, draft)
    if (Object.keys(input).length === 0) return
    failedSignature.current = null
    void commit(input, JSON.stringify(input))
  }

  const status = saving ? '保存中…' : error ? '保存失败' : hasPending ? '等待保存…' : '已自动保存'

  return (
    <div className="min-h-full overflow-auto">
      <div className="mx-auto w-full max-w-5xl px-6 py-9 sm:px-10">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">设置</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Agent 大模型、图片生成和视频生成服务的 API 配置。修改会自动保存；密钥只写不读。
            </p>
          </div>
          <span
            className="flex items-center gap-1.5 pt-1 text-xs text-muted-foreground"
            data-testid="settings-save-status"
          >
            {saving ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : error ? (
              <AlertCircle className="size-3.5 text-destructive" />
            ) : (
              <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
            )}
            {status}
          </span>
        </div>

        {error && (
          <div className="mt-6 rounded-xl border border-destructive/30 bg-destructive/5 p-5">
            <p className="text-sm text-destructive">{error}</p>
            <div className="mt-3 flex gap-2">
              <Button variant="outline" size="sm" onClick={retry} disabled={saving || loading || !view || !draft}>
                重试
              </Button>
              <Button variant="ghost" size="sm" onClick={() => void load()}>
                重新加载
              </Button>
            </div>
          </div>
        )}

        {loading || !view || !draft ? (
          loading ? (
            <div className="mt-6 rounded-xl border bg-card p-5 text-sm text-muted-foreground">正在加载设置…</div>
          ) : null
        ) : (
          <>
            {view.warnings.length > 0 && (
              <div className="mt-5 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-xs text-amber-700 dark:text-amber-300">
                {view.warnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
              </div>
            )}
            <Tabs defaultValue="agentLlm" className="mt-6">
              <TabsList>
                {MODULES.map(({ key, label }) => (
                  <TabsTrigger key={key} value={key}>
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
              {MODULES.map(({ key }) => {
                const module = view.modules[key]
                return (
                  <TabsContent key={key} value={key}>
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-sm">{module.label}</CardTitle>
                        <CardDescription className="text-xs">{module.description}</CardDescription>
                      </CardHeader>
                      <CardContent>
                        <ModulePanel
                          moduleKey={key}
                          module={module}
                          draft={draft[key]}
                          onChange={(next) =>
                            setDraft((current) => (current ? { ...current, [key]: next } : current))
                          }
                        />
                      </CardContent>
                    </Card>
                  </TabsContent>
                )
              })}
            </Tabs>
            <Card className="mt-6" data-testid="settings-language">
              <CardHeader>
                <CardTitle className="text-sm">{t('settings.language.title')}</CardTitle>
              </CardHeader>
              <CardContent>
                <LanguageToggle />
              </CardContent>
            </Card>
            <Card className="mt-6" data-testid="settings-about">
              <CardHeader>
                <CardTitle className="text-sm">关于</CardTitle>
                <CardDescription className="text-xs">DreamLoom 版本信息</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">版本</span>
                  <span className="font-mono" data-testid="settings-version">
                    {appInfo?.version ?? '—'}
                  </span>
                  {appInfo?.version === '0.0.0' && <Badge variant="outline">开发版</Badge>}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">形态</span>
                  <span data-testid="settings-runtime">
                    {appInfo ? (appInfo.runtime === 'desktop' ? '桌面版' : '网页版') : '—'}
                  </span>
                </div>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </div>
  )
}
