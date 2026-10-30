import { useEffect, useMemo, useState } from 'react'
import { Loader2, Save } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  getProviderSettings,
  saveProviderSettings,
  type ProviderModuleKey,
  type ProviderModuleView,
  type ProviderSettingsInput,
  type ProviderSettingsResponse,
  type ProviderSettingsView,
} from '../settings/api.js'

type DraftProvider = {
  enabled: boolean
  apiKey: string
  clearKey: boolean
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
            apiKey: '',
            clearKey: false,
            baseUrl: provider.baseUrl ?? '',
            model: provider.model ?? '',
          } satisfies DraftProvider,
        ]),
      ),
    }
  }
  return draft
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
    if (key !== 'agentLlm' && current.publicBaseUrl !== (module.publicBaseUrl ?? '')) {
      entry.publicBaseUrl = current.publicBaseUrl.trim() || null
    }
    const providers: NonNullable<typeof entry.providers> = {}
    for (const provider of module.providers) {
      const local = current.providers[provider.id]
      if (!local) continue
      const override: NonNullable<(typeof providers)[string]> = {}
      if (local.enabled !== provider.enabled) override.enabled = local.enabled
      const apiKey = local.apiKey.trim()
      if (apiKey !== '') override.apiKey = apiKey
      else if (local.clearKey && provider.keySource === 'settings') override.apiKey = null
      if (local.baseUrl !== (provider.baseUrl ?? '')) {
        override.baseUrl = local.baseUrl.trim() || null
      }
      if (local.model !== (provider.model ?? '')) {
        override.model = local.model.trim() || null
      }
      if (Object.keys(override).length > 0) providers[provider.id] = override
    }
    if (Object.keys(providers).length > 0) entry.providers = providers
    if (Object.keys(entry).length > 0) input[key] = entry
  }
  return input
}

function keyHint(provider: ProviderSettingsView): string {
  if (provider.keySource === 'settings') return '已配置（来自设置），留空保持不变'
  if (provider.keySource === 'env') {
    const names = [provider.envKey, ...provider.envKeyAliases].join(' / ')
    return `已配置（环境变量 ${names}），留空保持不变`
  }
  return '未配置，填写后保存'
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
                  <div className="flex gap-2">
                    <Input
                      type="password"
                      autoComplete="off"
                      value={local.apiKey}
                      placeholder={keyHint(provider)}
                      onChange={(event) =>
                        setProvider(provider.id, { apiKey: event.target.value, clearKey: false })
                      }
                    />
                    {provider.keySource === 'settings' && (
                      <Button
                        type="button"
                        variant={local.clearKey ? 'destructive' : 'outline'}
                        size="sm"
                        onClick={() =>
                          setProvider(provider.id, {
                            apiKey: '',
                            clearKey: !local.clearKey,
                          })
                        }
                      >
                        {local.clearKey ? '将清除' : '清除'}
                      </Button>
                    )}
                  </div>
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

export function SettingsView() {
  const [view, setView] = useState<ProviderSettingsResponse | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const next = await getProviderSettings()
      setView(next)
      setDraft(toDraft(next))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const pending = useMemo(() => (view && draft ? buildInput(view, draft) : null), [view, draft])

  const save = async () => {
    if (!view || !draft || !pending) return
    if (Object.keys(pending).length === 0) {
      toast.info('没有需要保存的改动')
      return
    }
    setSaving(true)
    try {
      const next = await saveProviderSettings(pending)
      setView(next)
      setDraft(toDraft(next))
      toast.success('API 设置已保存，新的请求会立即使用')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-h-full overflow-auto">
      <div className="mx-auto w-full max-w-5xl px-6 py-9 sm:px-10">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">设置</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Agent 大模型、图片生成和视频生成服务的 API 配置。密钥只写不读，保存后立即生效。
            </p>
          </div>
          <Button onClick={() => void save()} disabled={saving || loading}>
            {saving ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Save data-icon="inline-start" />}
            保存
          </Button>
        </div>

        {error ? (
          <div className="mt-6 rounded-xl border border-destructive/30 bg-destructive/5 p-5">
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => void load()}>
              重试
            </Button>
          </div>
        ) : loading || !view || !draft ? (
          <div className="mt-6 rounded-xl border bg-card p-5 text-sm text-muted-foreground">正在加载设置…</div>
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
          </>
        )}
      </div>
    </div>
  )
}
