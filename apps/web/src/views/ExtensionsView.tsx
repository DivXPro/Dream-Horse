import { ArrowClockwise, ArrowLeft, BookOpenText, CaretRight, CircleNotch, MagnifyingGlass, PersonSimpleRun, Plugs, Plus } from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AgentPluginCatalogView, AgentPluginView, AgentPlugins,
} from '../../../desktop/src/agent-plugins-protocol.js'
import { buildHash, type AppRoute } from '../router.js'
import { listDramas, type DramaSummary } from '../dramas/api.js'
import { StagePacksDialog } from '../stage/components/StagePacksDialog.js'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/i18n/index.js'
import { extensionText } from '@/i18n/extension-text.js'
import { cn } from '@/lib/utils'

declare global {
  interface Window {
    dreamloomPlugins?: AgentPlugins
  }
}

const sections = [
  { id: 'plugins', icon: Plugs },
  { id: 'skills', icon: BookOpenText },
  { id: 'stage-packs', icon: PersonSimpleRun },
] as const

type ExtensionsRoute = Extract<AppRoute, { name: 'customize' }>
type ExtensionAction = 'install' | 'remove'

function extensionRoute(plugin: AgentPluginView): ExtensionsRoute {
  return {
    name: 'customize',
    section: plugin.kind === 'skills+runtime' ? 'plugins' : 'skills',
    extensionId: plugin.id,
  }
}

function ExtensionIcon({ kind, compact = false }: { kind: AgentPluginView['kind']; compact?: boolean }) {
  const runtime = kind === 'skills+runtime'
  const Icon = runtime ? Plugs : BookOpenText
  return (
    <span className={cn(
      'grid shrink-0 place-items-center ring-1 ring-inset ring-foreground/8',
      runtime ? 'bg-accent-action/12 text-foreground' : 'bg-muted text-muted-foreground',
      compact ? 'size-6 rounded-md' : 'size-11 rounded-xl',
    )}>
      <Icon aria-hidden="true" className={compact ? 'size-3.5' : 'size-5'} />
    </span>
  )
}

function ExtensionDetails({ plugin, blocked, pendingAction, onChange }: {
  plugin: AgentPluginView
  blocked: boolean
  pendingAction: ExtensionAction | undefined
  onChange: (action: ExtensionAction) => void
}) {
  const { t, i18n } = useTranslation()
  const { name, description } = extensionText(plugin, i18n.resolvedLanguage ?? i18n.language)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const installed = plugin.installedVersion !== undefined
  const installLabel = t(installed ? 'extensions.update' : 'extensions.install')

  return (
    <>
      <header className="space-y-4 border-b border-border/70 pb-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <ExtensionIcon kind={plugin.kind} />
            <div className="min-w-0 space-y-1">
              <h1 id="extensions-title" className="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">{name}</h1>
              <Badge variant="outline">{t(plugin.kind === 'skills+runtime' ? 'extensions.kind.skillsRuntime' : 'extensions.kind.skillsOnly')}</Badge>
            </div>
          </div>
          {(!installed || plugin.updateAvailable) && (
            <Button variant="accent" disabled={blocked} aria-label={`${installLabel} ${name}`} onClick={() => onChange('install')}>
              {pendingAction === 'install' ? t('extensions.installing') : installLabel}
            </Button>
          )}
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{description}</p>
      </header>

      <ul className="space-y-2 rounded-xl border bg-card p-4 text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {installed && <li>{t('extensions.installed', { version: plugin.installedVersion })}</li>}
        {(!installed || plugin.updateAvailable) && <li>{t('extensions.packageVersion', { version: plugin.version })}</li>}
        {plugin.skills.length > 0 && <li>{t('extensions.includes', { list: plugin.skills.map(({ id }) => id).join(', ') })}</li>}
        {plugin.permissions && plugin.permissions.length > 0 && <li>{t('extensions.permissions', { list: plugin.permissions.join(', ') })}</li>}
      </ul>

      {installed && (
        <section aria-labelledby="extension-settings" className="space-y-3 border-t border-border/70 pt-5">
          <h2 id="extension-settings" className="text-base font-semibold">{t('settings.title')}</h2>
          <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
            <AlertDialogTrigger
              render={<Button variant="destructive" />}
              disabled={blocked}
              aria-label={`${t('extensions.remove')} ${name}`}
            >
              {pendingAction === 'remove' ? t('extensions.removing') : t('extensions.remove')}
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('extensions.remove')}</AlertDialogTitle>
                <AlertDialogDescription>{t('extensions.confirmRemove', { name })}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                <AlertDialogAction variant="destructive" disabled={blocked} onClick={() => {
                  setConfirmRemove(false)
                  onChange('remove')
                }}>
                  {t('extensions.remove')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </section>
      )}
    </>
  )
}

export function ExtensionsView({ route, navigate }: {
  route: ExtensionsRoute
  navigate: (route: ExtensionsRoute, options?: { replace?: boolean }) => void
}) {
  const { section, extensionId } = route
  const { t, i18n } = useTranslation()
  const language = i18n.resolvedLanguage ?? i18n.language
  const bridge = window.dreamloomPlugins
  const [catalog, setCatalog] = useState<AgentPluginCatalogView | null>(null)
  const [loadPhase, setLoadPhase] = useState<'checking-cache' | 'syncing' | 'refreshing' | 'idle'>(bridge ? 'checking-cache' : 'idle')
  const [pending, setPending] = useState<{ id: string; action: ExtensionAction } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [searches, setSearches] = useState({ plugins: '', skills: '' })
  const loadId = useRef(0)
  const scrollArea = useRef<HTMLDivElement>(null)
  const mainArea = useRef<HTMLElement>(null)
  const allEntries = catalog?.plugins ?? []
  const installed = allEntries.filter((entry) => entry.installedVersion !== undefined)
  const agentSection = section === 'stage-packs' ? 'plugins' : section
  const query = searches[agentSection].trim().toLowerCase()
  const kind = section === 'plugins' ? 'skills+runtime' : 'skills-only'
  const selected = allEntries.find((entry) => entry.id === extensionId && entry.kind === kind)
  const visible = allEntries.filter((entry) => {
    if (entry.kind !== kind) return false
    if (!query) return true
    const { name, description } = extensionText(entry, language)
    return [entry.id, name, description, ...entry.skills.map(({ id }) => id)]
      .some((text) => text.toLowerCase().includes(query))
  })
  const groups = [
    { id: 'availableTitle', entries: visible.filter((entry) => entry.installedVersion === undefined) },
    { id: 'installedTitle', entries: visible.filter((entry) => entry.installedVersion !== undefined) },
  ] as const
  const refreshing = loadPhase !== 'idle'
  const loading = refreshing && loadPhase !== 'checking-cache' && catalog === null
  const blocked = loading || loadPhase === 'refreshing' || pending !== null
  const refreshDisabled = refreshing || pending !== null

  const load = useCallback(async (preferCache = false) => {
    if (!bridge) return
    const id = ++loadId.current
    setError(null)
    if (preferCache) {
      setLoadPhase('checking-cache')
      const cached = await bridge.list({ cacheOnly: true }).catch(() => null)
      if (id !== loadId.current) return
      if (cached && (cached.releaseTag || cached.plugins.length > 0)) setCatalog(cached)
    }
    setLoadPhase(preferCache ? 'syncing' : 'refreshing')
    try {
      const latest = await bridge.list()
      if (id === loadId.current) setCatalog(latest)
    } catch (cause) {
      if (id === loadId.current) setError(cause instanceof Error ? cause.message : t('extensions.loadFailed'))
    } finally {
      if (id === loadId.current) setLoadPhase('idle')
    }
  }, [bridge, t])

  useEffect(() => {
    void load(true)
    return () => { loadId.current += 1 }
  }, [load])

  useEffect(() => {
    if (scrollArea.current) scrollArea.current.scrollTop = 0
    if (mainArea.current) mainArea.current.scrollTop = 0
    if (extensionId) mainArea.current?.focus()
  }, [section, extensionId])

  async function change(plugin: AgentPluginView, action: ExtensionAction) {
    if (!bridge || blocked) return
    setPending({ id: plugin.id, action })
    setError(null)
    try {
      if (action === 'install') {
        await bridge.install(plugin.id, plugin.version)
      } else {
        await bridge.remove(plugin.id)
        setCatalog((current) => current && {
          ...current,
          plugins: current.plugins.filter((entry) => entry.id !== plugin.id),
        })
        const detailRoute = extensionRoute(plugin)
        if (location.hash.split('?')[0] === buildHash(detailRoute)) {
          navigate({ name: 'customize', section: detailRoute.section }, { replace: true })
        }
      }
      await load()
    } catch (cause) {
      const message = t(action === 'install' ? 'extensions.installFailed' : 'extensions.removeFailed')
      setError(cause instanceof Error ? `${message} ${cause.message.replace(/^Error invoking remote method '[^']+': Error: /, '')}` : message)
    } finally {
      setPending(null)
    }
  }

  const status = (
    <>
      {error && (
        <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>
      )}
      {catalog?.catalogUnavailable && (
        <p role="status" className="rounded-xl border bg-card p-3 text-sm text-muted-foreground">{t('extensions.catalogUnavailable')}</p>
      )}
      {loading && !pending && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <CircleNotch aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
          {t('extensions.loading')}
        </p>
      )}
      {pending && (
        <p role="status" className="sr-only">{t(pending.action === 'install' ? 'extensions.installing' : 'extensions.removing')}</p>
      )}
    </>
  )

  return (
    <div ref={scrollArea} className="flex min-h-0 flex-1 flex-col overflow-auto bg-background md:flex-row md:overflow-hidden">
      {bridge && (
        <aside aria-labelledby="customize-title" className="flex shrink-0 flex-col gap-3 border-b bg-sidebar px-3 py-4 sm:px-5 md:w-52 md:gap-6 md:overflow-y-auto md:border-r md:border-b-0 md:px-3 md:py-6 xl:w-60">
          <p id="customize-title" className="px-2 text-base font-semibold">{t('extensions.customize')}</p>
          <nav aria-label={t('extensions.customize')} className="grid grid-cols-2 gap-1 md:grid-cols-1">
            {sections.map(({ id, icon: Icon }) => (
              <Button
                key={id}
                variant="ghost"
                aria-current={!extensionId && section === id ? 'page' : undefined}
                className="h-9 min-w-0 justify-start gap-2.5 px-2.5 text-muted-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground"
                onClick={() => navigate({ name: 'customize', section: id })}
              >
                <Icon aria-hidden="true" />
                {id === 'stage-packs' ? t('stage.stagePacks.menuTitle') : t(`extensions.title.${id}`)}
              </Button>
            ))}
          </nav>
          {installed.length > 0 && (
            <div className="min-w-0 space-y-1.5 border-t border-sidebar-border pt-3">
              <p id="extensions-installed" className="px-2 text-xs font-medium text-muted-foreground">{t('extensions.installedTitle')}</p>
              <ul aria-labelledby="extensions-installed" className="flex gap-1 overflow-x-auto p-1 md:flex-col md:overflow-visible">
                {installed.map((plugin) => (
                  <li key={plugin.id} className="min-w-0 max-w-48 shrink-0 md:w-full md:max-w-full">
                    <Button type="button" variant="ghost"
                      aria-current={selected?.id === plugin.id ? 'page' : undefined}
                      className="h-9 w-full min-w-0 justify-start gap-2 px-2 font-normal aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground md:max-w-full"
                      onClick={() => navigate(extensionRoute(plugin))}
                    >
                      <ExtensionIcon kind={plugin.kind} compact />
                      <span className="truncate">{extensionText(plugin, language).name}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      )}

      <main ref={mainArea} aria-labelledby="extensions-title" tabIndex={extensionId ? -1 : undefined} className="@container min-w-0 flex-1 outline-none md:overflow-auto">
        {section === 'stage-packs' && bridge ? (
          <StagePacksPage />
        ) : bridge && extensionId ? (
          <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 sm:px-6 lg:px-10 lg:py-9">
            <Button variant="ghost" className="-ml-2 text-muted-foreground" onClick={() => navigate({ name: 'customize', section })}>
              <ArrowLeft aria-hidden="true" />
              {t('extensions.backToList')}
            </Button>
            {selected ? (
              <ExtensionDetails key={selected.id}
                plugin={selected}
                blocked={blocked}
                pendingAction={pending?.id === selected.id ? pending.action : undefined}
                onChange={(action) => void change(selected, action)}
              />
            ) : (
              <h1 id="extensions-title" className="text-2xl font-semibold tracking-tight">{t(`extensions.title.${section}`)}</h1>
            )}
            {status}
            {!selected && !refreshing && !error && (
              <p role="status" className="rounded-xl border border-dashed bg-card p-5 text-sm text-muted-foreground">
                {t('extensions.detailUnavailable')}
              </p>
            )}
            {!selected && (error || catalog?.catalogUnavailable) && (
              <Button variant="outline" onClick={() => void load()} disabled={refreshDisabled}>{t('extensions.refresh')}</Button>
            )}
          </div>
        ) : (
          <>
            <header className="border-b border-border/70">
              <div className="mx-auto flex w-full max-w-6xl flex-wrap items-start justify-between gap-x-6 gap-y-4 px-4 py-6 sm:px-6 lg:px-10 lg:py-9">
                <div className="min-w-0 max-w-lg flex-1 basis-64 space-y-2">
                  <h1 id="extensions-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">{t(`extensions.title.${section}`)}</h1>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {bridge ? t(`extensions.description.${section}`) : t('extensions.desktopOnly')}
                  </p>
                </div>
                {bridge && (
                  <div className="flex min-w-0 flex-1 basis-52 items-center gap-2 @3xl:flex-none">
                    <div className="relative min-w-0 flex-1 @3xl:w-64">
                      <MagnifyingGlass aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        type="search"
                        aria-label={t(`extensions.search.${section}`)}
                        placeholder={t(`extensions.search.${section}`)}
                        className="h-9 rounded-full pl-9 placeholder:text-muted-foreground"
                        value={searches[agentSection]}
                        onChange={(event) => {
                          const value = event.target.value
                          setSearches((current) => ({ ...current, [agentSection]: value }))
                        }}
                      />
                    </div>
                    <Button variant="outline" size="icon-lg" className="rounded-full ring-1 ring-inset ring-border"
                      aria-label={t('extensions.refresh')} title={t('extensions.refresh')}
                      onClick={() => void load()} disabled={refreshDisabled}
                    >
                      <ArrowClockwise aria-hidden="true" className={cn((loading || loadPhase === 'refreshing') && 'animate-spin motion-reduce:animate-none')} />
                    </Button>
                  </div>
                )}
              </div>
            </header>

            <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-5 sm:px-6 lg:px-10 lg:py-7">
              {status}
              {catalog && visible.length === 0 && (query || ((!refreshing || catalog.releaseTag) && !catalog.catalogUnavailable)) && (
                <p role="status" className="rounded-xl border border-dashed bg-card p-5 text-sm text-muted-foreground">
                  {query ? t('extensions.noMatches') : t(`extensions.empty.${section}`)}
                </p>
              )}
              {groups.map(({ id, entries }) => entries.length > 0 && (
                <section key={id} aria-labelledby={`extensions-${id}`} className="space-y-3">
                  <h2 id={`extensions-${id}`} className="text-sm font-semibold">{t(`extensions.${id}`)}</h2>
                  <ul role="list" className="grid grid-cols-1 gap-2.5 @2xl:grid-cols-2">
                    {entries.map((plugin) => {
                      const { name, description } = extensionText(plugin, language)
                      const installLabel = `${t('extensions.install')} ${name}`
                      const manageLabel = t('extensions.manage', { name })
                      const busy = pending?.id === plugin.id
                      return (
                        <li key={plugin.id} className="flex min-w-0 items-center gap-3 rounded-xl border bg-card p-3">
                          <ExtensionIcon kind={plugin.kind} />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <button type="button"
                              className="block max-w-full rounded text-left text-sm font-semibold [overflow-wrap:anywhere] hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                              onClick={() => navigate(extensionRoute(plugin))}
                            >
                              {name}
                            </button>
                            <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{description}</p>
                            {plugin.installedVersion !== undefined && (
                              <p className="text-xs text-muted-foreground">{t('extensions.installed', { version: plugin.installedVersion })}</p>
                            )}
                          </div>
                          {plugin.installedVersion === undefined ? (
                            <Button variant="outline" size="icon-lg" className="rounded-full ring-1 ring-inset ring-border"
                              aria-label={installLabel} title={installLabel}
                              onClick={() => void change(plugin, 'install')} disabled={blocked}
                            >
                              {busy ? <CircleNotch aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : <Plus aria-hidden="true" />}
                            </Button>
                          ) : (
                            <Button variant="ghost" size="icon-lg" className="relative rounded-full"
                              aria-label={manageLabel} title={manageLabel}
                              onClick={() => navigate(extensionRoute(plugin))}
                            >
                              {busy ? <CircleNotch aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : <CaretRight aria-hidden="true" />}
                              {plugin.updateAvailable && <span aria-hidden="true" className="absolute top-1 right-1 size-1.5 rounded-full bg-accent-action" />}
                            </Button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </section>
              ))}
              {catalog?.releaseTag && <p className="text-xs text-muted-foreground">{t('extensions.release', { tag: catalog.releaseTag })}</p>}
            </div>
          </>
        )}
      </main>
    </div>
  )
}

function StagePacksPage() {
  const { t } = useTranslation()
  const [dramas, setDramas] = useState<DramaSummary[]>([])
  const [dramaId, setDramaId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let active = true
    void listDramas().then((items) => {
      if (active) setDramas(items)
    }).catch(() => {
      if (active) setError(true)
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [])

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 sm:px-6 lg:px-10 lg:py-9">
      <header className="space-y-2">
        <h1 id="extensions-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('stage.stagePacks.menuTitle')}</h1>
        <p className="text-sm text-muted-foreground">{t('stage.stagePacks.description')}</p>
      </header>
      {loading && <p role="status">{t('common.loading')}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{t('shell.dramas.listLoadFailed')}</p>}
      {!loading && !error && (
        <div className="space-y-4">
          <label className="block space-y-2 text-sm font-medium">
            <span>{t('stage.stagePacks.selectDrama')}</span>
            <select className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={dramaId} onChange={(event) => setDramaId(event.target.value)}>
              <option value="">{t('stage.stagePacks.selectDramaPlaceholder')}</option>
              {dramas.map((drama) => <option key={drama.id} value={drama.id}>{drama.name}</option>)}
            </select>
          </label>
          {dramas.length === 0 && <p className="text-sm text-muted-foreground">{t('stage.stagePacks.noDramas')}</p>}
          <Button disabled={!dramaId} onClick={() => setOpen(true)}>{t('stage.stagePacks.title')}</Button>
        </div>
      )}
      {dramaId && <StagePacksDialog key={dramaId} open={open} onOpenChange={setOpen} dramaId={dramaId} />}
    </div>
  )
}
