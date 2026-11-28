import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Check, CircleNotch, Clock, Cpu, Gear, Image, Info, Palette, VideoCamera, WarningCircle } from '@phosphor-icons/react'
import { useTheme } from 'next-themes'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { LANGUAGE_LABELS, SUPPORTED_LOCALES, useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'
import { ACCENT_COLORS, getAccentColor, saveAccentColor, subscribeAccentColor } from '../settings/accent-color.js'
import { ProviderSettingsPanel } from '../settings/ProviderSettingsPanel.js'
import { DataRootSettingsPanel } from '../settings/DataRootSettingsPanel.js'
import { ArtStylesPanel } from '../settings/ArtStylesPanel.js'
import { getAppInfo, getProviderSettings, saveProviderSettings } from '../settings/api.js'
import type { AppInfo, ProviderSettingsInput, ProviderSettingsResponse } from '../settings/api.js'
import { buildInput, MODULES, reconcileSavedDraft, toDraft, type Draft } from '../settings/provider-draft.js'

const SECTIONS = [
  { key: 'general', labelKey: 'settings.general.title', icon: Gear },
  { key: 'models', labelKey: 'settings.models.title', icon: Cpu },
  { key: 'artStyles', labelKey: 'artStyles:title', icon: Palette },
  { key: 'about', labelKey: 'settings.about.title', icon: Info },
] as const

const MODULE_ICONS = { agentLlm: Cpu, imageGen: Image, videoGen: VideoCamera }
const SAVE_ICONS = { saved: Check, pending: Clock, saving: CircleNotch, failed: WarningCircle }
const THEMES = ['system', 'light', 'dark'] as const
const AUTO_SAVE_MS = 500
const preferenceRow = 'flex flex-wrap items-center justify-between gap-x-5 gap-y-2 py-4 text-sm'
const preferenceSelect = 'w-40 max-w-full bg-card'

function GeneralSettings({ dataRoot }: { dataRoot: boolean }) {
  const { t, i18n } = useTranslation()
  const { theme = 'system', setTheme } = useTheme()
  const accentColor = useSyncExternalStore(subscribeAccentColor, getAccentColor)
  const language = SUPPORTED_LOCALES.find((locale) => locale === i18n.language) ?? 'zh-CN'
  const themeLabel = t('shell.account.appearance')
  const accentColorLabel = t('settings.general.accentColor.label')
  const languageLabel = t('shell.account.language')

  return (
    <div className="divide-y divide-border/60 border-y border-border/60">
      <div className={preferenceRow}>
        <span className="font-medium">{themeLabel}</span>
        <Select value={theme} onValueChange={(value) => { if (value) setTheme(value) }}>
          <SelectTrigger aria-label={themeLabel} className={preferenceSelect}>
            <span className="min-w-0 flex-1 truncate text-left">{t(`shell.account.theme.${theme}`)}</span>
          </SelectTrigger>
          <SelectContent align="end" alignItemWithTrigger={false} className="w-max min-w-40">
            {THEMES.map((value) => (
              <SelectItem key={value} value={value}>{t(`shell.account.theme.${value}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className={preferenceRow}>
        <span className="font-medium">{accentColorLabel}</span>
        <Select value={accentColor} onValueChange={(value) => { if (value) saveAccentColor(value) }}>
          <SelectTrigger aria-label={accentColorLabel} className={preferenceSelect}>
            <span className="min-w-0 flex-1 truncate text-left">{t(`settings.general.accentColor.${accentColor}`)}</span>
          </SelectTrigger>
          <SelectContent align="end" alignItemWithTrigger={false} className="w-max min-w-40">
            {ACCENT_COLORS.map((color) => (
              <SelectItem key={color} value={color}>{t(`settings.general.accentColor.${color}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className={preferenceRow}>
        <span className="font-medium">{languageLabel}</span>
        <Select value={language} onValueChange={(value) => { if (value) void i18n.changeLanguage(value) }}>
          <SelectTrigger aria-label={languageLabel} className={preferenceSelect}>
            <span lang={language} className="min-w-0 flex-1 truncate text-left">{LANGUAGE_LABELS[language]}</span>
          </SelectTrigger>
          <SelectContent align="end" alignItemWithTrigger={false} className="w-max min-w-40">
            {SUPPORTED_LOCALES.map((locale) => (
              <SelectItem key={locale} value={locale} lang={locale}>{LANGUAGE_LABELS[locale]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {dataRoot && <DataRootSettingsPanel />}
    </div>
  )
}

function AboutSettings({ info }: { info: AppInfo | null }) {
  const { t } = useTranslation()
  return (
    <div data-testid="settings-about">
      <div className="mb-5 flex items-center gap-3">
        <img src="/brand/logo.svg" alt="" className="size-11 shrink-0 dark:invert" />
        <p className="text-sm text-muted-foreground">{t('settings.about.description')}</p>
      </div>
      <dl className="divide-y divide-border/60 border-y border-border/60">
        <div className={preferenceRow}>
          <dt className="font-medium">{t('settings.about.version')}</dt>
          <dd className="flex items-center gap-2">
            <span className="font-mono" data-testid="settings-version">{info?.version ?? '—'}</span>
            {info?.version === '0.0.0' && <Badge variant="outline">{t('settings.about.dev')}</Badge>}
          </dd>
        </div>
        <div className={preferenceRow}>
          <dt className="font-medium">{t('settings.about.runtime')}</dt>
          <dd data-testid="settings-runtime">{info ? t(`settings.about.${info.runtime}`) : '—'}</dd>
        </div>
      </dl>
    </div>
  )
}

export function SettingsView({ onArtStylesChanged }: { onArtStylesChanged?: () => void } = {}) {
  const { t } = useTranslation()
  const [section, setSection] = useState<(typeof SECTIONS)[number]['key']>('general')
  const [moduleKey, setModuleKey] = useState<(typeof MODULES)[number]>('agentLlm')
  const [view, setView] = useState<ProviderSettingsResponse | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const failedSignature = useRef<string | null>(null)
  const savingRef = useRef(false)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const next = await getProviderSettings()
      setView(next)
      setDraft(toDraft(next))
      failedSignature.current = null
    } catch (err) {
      setError(errorText(err, t))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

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
    if (!view || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      const next = await saveProviderSettings(input)
      setView(next)
      setDraft((current) => (current ? reconcileSavedDraft(current, input, view, next) : current))
      failedSignature.current = null
      setError(null)
    } catch (err) {
      failedSignature.current = signature
      const message = errorText(err, t)
      setError(message)
      toast.error(message)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }, [t, view])

  const pending = useMemo(() => (view && draft ? buildInput(view, draft) : null), [view, draft])
  const hasPending = pending !== null && Object.keys(pending).length > 0

  useEffect(() => {
    if (!pending || !hasPending || loading || saving) return
    const signature = JSON.stringify(pending)
    if (failedSignature.current === signature) return
    const hasRemoval = Object.values(pending).some((module) =>
      Object.values(module.providers ?? {}).some(({ added }) => added === false),
    )
    if (hasRemoval) {
      void commit(pending, signature)
      return
    }
    const timer = setTimeout(() => void commit(pending, signature), AUTO_SAVE_MS)
    return () => clearTimeout(timer)
  }, [pending, hasPending, loading, saving, commit])

  const retry = () => {
    if (!pending || !hasPending) return
    failedSignature.current = null
    void commit(pending, JSON.stringify(pending))
  }

  const status = saving ? 'saving' : error ? 'failed' : hasPending ? 'pending' : 'saved'
  const StatusIcon = SAVE_ICONS[status]
  const statusMessage = (
    <span role="status" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <StatusIcon aria-hidden="true" className={`size-3.5 shrink-0 ${
        status === 'saving' ? 'animate-spin motion-reduce:animate-none' :
        status === 'failed' ? 'text-destructive' :
        status === 'saved' ? 'text-emerald-600 dark:text-emerald-400' : ''
      }`} />
      {t(`settings.save.${status}`)}
    </span>
  )

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col px-4 sm:px-8 lg:px-12">
      <header className="shrink-0 border-b border-border/60 py-5 sm:py-7 lg:pt-10">
        <h1 className="text-2xl font-semibold tracking-tight">{t('settings.title')}</h1>
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav
          aria-label={t('settings.title')}
          className="flex shrink-0 flex-wrap gap-1 border-b border-border/60 py-2 md:w-48 md:flex-col md:flex-nowrap md:border-r md:border-b-0 md:py-6 md:pr-4 lg:w-52"
        >
          {SECTIONS.map(({ key, labelKey, icon: Icon }) => (
            <Button
              key={key}
              variant="ghost"
              aria-current={section === key ? 'page' : undefined}
              className="h-auto min-h-9 justify-start gap-2 px-2.5 py-2 text-left font-normal whitespace-normal text-muted-foreground aria-[current=page]:bg-fill-hover aria-[current=page]:font-medium aria-[current=page]:text-foreground"
              onClick={() => setSection(key)}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              {t(labelKey)}
            </Button>
          ))}
        </nav>
        <main
          key={section}
          aria-labelledby="settings-section-title"
          className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto py-5 md:py-6 md:pl-7 lg:pl-9"
        >
          <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h2 id="settings-section-title" className="text-xl font-semibold tracking-tight">
              {t(SECTIONS.find(({ key }) => key === section)!.labelKey)}
            </h2>
            {section === 'models' && !loading && view && (
              <div data-testid="settings-save-status">{statusMessage}</div>
            )}
          </div>
          {section === 'general' && <GeneralSettings dataRoot={appInfo?.dataRoot === true} />}
          {section === 'artStyles' && <ArtStylesPanel onChange={onArtStylesChanged} />}
          {section === 'about' && <AboutSettings info={appInfo} />}
          {section === 'models' && (
            <div className="space-y-4">
              {error && (
                <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4">
                  <p className="text-sm text-destructive" role="alert">{error}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {hasPending && (
                      <Button variant="outline" size="sm" onClick={retry} disabled={saving || loading}>
                        {t('common.retry')}
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => void load()} disabled={saving || loading}>
                      {t('settings.actions.reload')}
                    </Button>
                  </div>
                </div>
              )}
              {loading && (
                <div className="rounded-xl border bg-card p-4 text-sm text-muted-foreground" role="status">
                  {t('settings.loading')}
                </div>
              )}
              {!loading && view && draft && (
                <>
                  {view.warnings.length > 0 && (
                    <div className="space-y-1 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-xs text-amber-800 dark:text-amber-300">
                      {view.warnings.map((warning) => <p key={warning}>{warning}</p>)}
                    </div>
                  )}
                  <Tabs value={moduleKey} onValueChange={setModuleKey} className="gap-5">
                    <div className="overflow-x-auto border-b border-border/60">
                      <TabsList variant="line" aria-label={t('settings.models.title')} className="w-max min-w-full justify-start gap-1 px-0 py-0 sm:gap-4">
                        {MODULES.map((key) => {
                          const Icon = MODULE_ICONS[key]
                          return (
                            <TabsTrigger
                              key={key}
                              value={key}
                              className="h-8 flex-none px-2 after:inset-x-2 after:bottom-0 data-active:after:opacity-100 sm:px-2.5 sm:after:inset-x-2.5"
                            >
                              <Icon aria-hidden="true" className="hidden sm:block" />
                              {t(`settings.modules.${key}.label`)}
                            </TabsTrigger>
                          )
                        })}
                      </TabsList>
                    </div>
                    {MODULES.map((key) => (
                      <TabsContent key={key} value={key}>
                        <ProviderSettingsPanel
                          moduleKey={key}
                          module={view.modules[key]}
                          draft={draft[key]}
                          onChange={(next) =>
                            setDraft((current) => (current ? { ...current, [key]: next } : current))
                          }
                          saveFeedback={
                            <div className="min-w-0 flex-1 space-y-1">
                              {statusMessage}
                              {error && (
                                <div className="flex flex-wrap items-start gap-x-2">
                                  <p className="text-xs leading-relaxed text-destructive" role="alert">{error}</p>
                                  {hasPending && (
                                    <Button size="xs" variant="outline" onClick={retry} disabled={saving}>
                                      {t('common.retry')}
                                    </Button>
                                  )}
                                </div>
                              )}
                            </div>
                          }
                        />
                      </TabsContent>
                    ))}
                  </Tabs>
                </>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
