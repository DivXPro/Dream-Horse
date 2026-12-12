import {
  ArrowClockwise, ArrowLeft, BookOpenText, CaretRight, CircleNotch, CopySimple, DotsThree as MoreHorizontal,
  Cube, GearSix, MagnifyingGlass, PersonArmsSpread, PersonSimpleRun, Plugs, Plus, Trash,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type {
  AgentPluginCatalogView, AgentPluginView, AgentPlugins,
} from '../../../desktop/src/agent-plugins-protocol.js'
import { buildHash, type AppRoute } from '../router.js'
import { StagePacksDialog } from '../stage/components/StagePacksDialog.js'
import { stageFetch } from '../stage/api.js'
import { localizedAssetName, type AssetNameTranslations } from '../stage/localizedAssetName.js'
import { appConfig } from '../config.js'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/i18n/index.js'
import { extensionExamples, extensionName, extensionText } from '@/i18n/extension-text.js'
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

function ExtensionIcon({ kind, compact = false, large = false }: {
  kind: AgentPluginView['kind']
  compact?: boolean
  large?: boolean
}) {
  const runtime = kind === 'skills+runtime'
  const Icon = runtime ? Plugs : BookOpenText
  return (
    <span className={cn(
      'grid shrink-0 place-items-center ring-1 ring-inset ring-foreground/8',
      runtime ? 'bg-accent-action/12 text-foreground' : 'bg-muted text-muted-foreground',
      compact ? 'size-6 rounded-md' : large ? 'size-16 rounded-2xl' : 'size-11 rounded-xl',
    )}>
      <Icon aria-hidden="true" className={compact ? 'size-3.5' : large ? 'size-8' : 'size-5'} />
    </span>
  )
}

function HeroIcon({ kind }: { kind: AgentPluginView['kind'] }) {
  const Icon = kind === 'skills+runtime' ? Plugs : BookOpenText
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/10 text-white ring-1 ring-inset ring-white/15">
      <Icon aria-hidden="true" className="size-4" />
    </span>
  )
}

function ExtensionDetails({ plugin, section, blocked, pendingAction, onBack, onChange }: {
  plugin: AgentPluginView
  section: 'plugins' | 'skills'
  blocked: boolean
  pendingAction: ExtensionAction | undefined
  onBack: () => void
  onChange: (action: ExtensionAction) => void
}) {
  const { t, i18n } = useTranslation()
  const language = i18n.resolvedLanguage ?? i18n.language
  const { name, description } = extensionText(plugin, language)
  const examples = extensionExamples(plugin.id, language)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const installed = plugin.installedVersion !== undefined
  const canInstall = !installed || plugin.updateAvailable
  const installLabel = t(installed ? 'extensions.update' : 'extensions.install')
  const kindLabel = t(plugin.kind === 'skills+runtime' ? 'extensions.kind.skillsRuntime' : 'extensions.kind.skillsOnly')
  const components = [
    ...(plugin.kind === 'skills+runtime'
      ? [{
          key: 'runtime',
          kind: plugin.kind,
          name: t('extensions.runtimeName', { name }),
          description: t('extensions.runtimeDescription'),
        }]
      : []),
    ...plugin.skills.map((skill) => ({
      key: `skill-${skill.id}`,
      kind: 'skills-only' as const,
      name: extensionName(skill.id, language),
      description: `${t(`extensions.skillGroup.${skill.group}`)} · v${skill.version}`,
    })),
  ]
  const menuTrigger = useRef<HTMLButtonElement>(null)
  const settingsTrigger = useRef<HTMLButtonElement>(null)
  const removeReturnFocus = useRef<HTMLButtonElement | null>(null)

  async function copy(text: string, success: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(success)
    } catch {
      toast.error(t('extensions.copyFailed'))
    }
  }

  function copyLink() {
    const link = `${location.origin}${location.pathname}${buildHash(extensionRoute(plugin))}`
    void copy(link, t('extensions.copied'))
  }

  return (
    <>
      <nav aria-label={t('extensions.backToList')} className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={onBack}
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          {t(`extensions.title.${section}`)}
        </button>
        <CaretRight aria-hidden="true" className="size-3.5 shrink-0 opacity-60" />
        <span aria-current="page" className="truncate text-foreground">{name}</span>
      </nav>

      <header className="space-y-4 @xl:flex @xl:items-center @xl:justify-between @xl:gap-6 @xl:space-y-0">
        <div className="flex min-w-0 items-center gap-4">
          <ExtensionIcon kind={plugin.kind} large />
          <div className="min-w-0 flex-1 space-y-1">
            <h1 id="extensions-title" className="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">{name}</h1>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
              <span>{kindLabel}</span>
              {installed && <span>{t('extensions.installed', { version: plugin.installedVersion })}</span>}
              {(!installed || plugin.updateAvailable) && <span>{t('extensions.packageVersion', { version: plugin.version })}</span>}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger render={(
                <Button ref={menuTrigger} variant="ghost" size="icon-lg" className="rounded-full bg-muted" aria-label={t('extensions.manage', { name })}>
                  <MoreHorizontal aria-hidden="true" weight="bold" className="size-5" />
                </Button>
              )} />
              <DropdownMenuContent align="end" className="min-w-44">
                <DropdownMenuItem onClick={copyLink}>
                  <CopySimple aria-hidden="true" />
                  {t('extensions.copyLink')}
                </DropdownMenuItem>
                {installed && (
                  <DropdownMenuItem variant="destructive" className="text-destructive" disabled={blocked} onClick={() => {
                    removeReturnFocus.current = menuTrigger.current
                    setConfirmRemove(true)
                  }}>
                    <Trash aria-hidden="true" />
                    {t('extensions.uninstall')}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            {installed && (
              <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
                <DialogTrigger render={<Button ref={settingsTrigger} variant="secondary" size="lg" />}>
                  <GearSix aria-hidden="true" />
                  {t('settings.title')}
                </DialogTrigger>
                <DialogContent className="w-[calc(100%-2rem)] sm:max-w-md">
                  <DialogHeader>
                    <DialogTitle>{t('settings.title')}</DialogTitle>
                    <DialogDescription>{t('extensions.settingsDescription')}</DialogDescription>
                  </DialogHeader>
                  <p className="text-sm">{t('extensions.installed', { version: plugin.installedVersion })}</p>
                  <DialogFooter>
                    <DialogClose>{t('common.close')}</DialogClose>
                    <Button variant="destructive" disabled={blocked} onClick={() => {
                      removeReturnFocus.current = settingsTrigger.current
                      setSettingsOpen(false)
                      setConfirmRemove(true)
                    }}>
                      <Trash aria-hidden="true" />
                      {pendingAction === 'remove' ? t('extensions.removing') : t('extensions.uninstall')}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            )}
            {canInstall && (
              <Button variant="accent" size="lg" disabled={blocked} aria-label={`${installLabel} ${name}`} onClick={() => onChange('install')}>
                {pendingAction === 'install' ? t('extensions.installing') : installLabel}
              </Button>
            )}
        </div>
      </header>

      {examples && <section aria-label={t('extensions.examples')} className="relative isolate overflow-hidden rounded-2xl bg-[linear-gradient(135deg,#282040_0%,#1c3151_55%,#123e47_100%)] px-4 py-8 sm:px-8 sm:py-12">
        <div aria-hidden="true" className="absolute -z-10 -top-32 -right-12 size-80 rounded-full bg-teal-300/20 blur-3xl" />
        <div aria-hidden="true" className="absolute -z-10 -bottom-28 -left-12 size-72 rounded-full bg-violet-400/25 blur-3xl" />
        <div className="relative mx-auto flex w-full max-w-xl flex-col gap-3">
          {examples.map((prompt) => (
            <button
              key={prompt}
              type="button"
              title={t('extensions.copyPrompt')}
              className="group flex w-full items-center gap-3 rounded-2xl bg-slate-950/55 px-4 py-3.5 text-left text-sm leading-relaxed text-white ring-1 ring-inset ring-white/10 backdrop-blur-md transition-colors hover:bg-slate-950/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80"
              onClick={() => void copy(prompt, t('extensions.promptCopied'))}
            >
              <HeroIcon kind={plugin.kind} />
              <span className="min-w-0 flex-1">{prompt}</span>
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/10 ring-1 ring-inset ring-white/15 transition-colors group-hover:bg-white group-hover:text-slate-950">
                <CopySimple aria-hidden="true" className="size-4" />
              </span>
            </button>
          ))}
        </div>
      </section>}

      <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{description}</p>

      {components.length > 0 && (
        <section aria-labelledby="extension-components">
          <h2 id="extension-components" className="flex items-baseline gap-2 border-b border-border/70 pb-3 text-base font-semibold">
            {t('extensions.components')}
            <span className="text-sm font-normal text-muted-foreground">{components.length}</span>
          </h2>
          <ul role="list" className="divide-y divide-border/60">
            {components.map((component) => (
              <li key={component.key} className="flex min-w-0 items-center gap-3 py-3">
                <ExtensionIcon kind={component.kind} />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-sm font-medium [overflow-wrap:anywhere]">{component.name}</p>
                  <p className="text-xs text-muted-foreground">{component.description}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="extension-info">
        <h2 id="extension-info" className="border-b border-border/70 pb-3 text-base font-semibold">{t('extensions.info')}</h2>
        <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-3 gap-y-3 pt-4 text-sm sm:grid-cols-[9rem_minmax(0,1fr)]">
          <dt className="text-muted-foreground">{t('extensions.category')}</dt>
          <dd>{kindLabel}</dd>
          <dt className="text-muted-foreground">{t('extensions.version')}</dt>
          <dd>{plugin.installedVersion ?? plugin.version}</dd>
          {!!plugin.permissions?.length && (
            <>
              <dt className="text-muted-foreground">{t('extensions.permissionLabel')}</dt>
              <dd className="[overflow-wrap:anywhere]">{plugin.permissions.join(', ')}</dd>
            </>
          )}
        </dl>
      </section>

      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent finalFocus={() => removeReturnFocus.current}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('extensions.uninstall')}</AlertDialogTitle>
            <AlertDialogDescription>{t('extensions.confirmRemove', { name })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={blocked} onClick={() => {
              setConfirmRemove(false)
              onChange('remove')
            }}>
              {t('extensions.uninstall')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
          <StagePacksPage selectedId={extensionId} onNavigate={(id) => navigate({ name: 'customize', section: 'stage-packs', ...(id && { extensionId: id }) })} />
        ) : bridge && extensionId ? (
          <div className="mx-auto w-full max-w-5xl space-y-7 px-4 py-6 sm:px-6 lg:px-10 lg:py-9">
            {selected ? (
              <ExtensionDetails key={selected.id}
                plugin={selected}
                section={section === 'skills' ? 'skills' : 'plugins'}
                blocked={blocked}
                pendingAction={pending?.id === selected.id ? pending.action : undefined}
                onBack={() => navigate({ name: 'customize', section })}
                onChange={(action) => void change(selected, action)}
              />
            ) : (
              <>
                <Button variant="ghost" className="-ml-2 text-muted-foreground" onClick={() => navigate({ name: 'customize', section })}>
                  <ArrowLeft aria-hidden="true" />
                  {t('extensions.backToList')}
                </Button>
                <h1 id="extensions-title" className="text-2xl font-semibold tracking-tight">{t(`extensions.title.${section}`)}</h1>
              </>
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

type StagePackView = {
  id: string
  version: string
  name: string
  nameI18n?: AssetNameTranslations
  kind: 'animation' | 'pose' | 'model'
  previewUrls?: string[]
  categories: { id: string; name: string; nameI18n?: AssetNameTranslations; count: number; size: number; installed: boolean }[]
}

function PackIcon({ pack, className }: { pack: StagePackView; className: string }) {
  const Icon = pack.kind === 'model' ? Cube : pack.kind === 'pose' ? PersonArmsSpread : PersonSimpleRun
  return <Icon aria-hidden="true" className={className} />
}

function StagePacksPage({ selectedId, onNavigate }: { selectedId: string | undefined; onNavigate: (id?: string) => void }) {
  const { t, i18n } = useTranslation()
  const language = i18n.resolvedLanguage ?? i18n.language
  const [open, setOpen] = useState(false)
  const [packs, setPacks] = useState<StagePackView[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const root = `${appConfig.apiBase.replace(/\/api\/?$/, '')}/api/stage-packs`
  const load = useCallback(async (refresh = false) => {
    setLoading(true)
    setError(false)
    try {
      const response = await stageFetch<{ packs: StagePackView[] }>(fetch, `${root}${refresh ? '?refresh=1' : ''}`)
      const latest = new Map<string, StagePackView>()
      for (const pack of response.packs) {
        const previous = latest.get(pack.id)
        if (!previous || pack.version.localeCompare(previous.version, undefined, { numeric: true }) > 0) latest.set(pack.id, pack)
      }
      setPacks([...latest.values()])
      void stageFetch<{ packs: Pick<StagePackView, 'id' | 'version' | 'previewUrls'>[] }>(fetch, `${root}/previews`)
        .then((previews) => setPacks((current) => current.map((pack) => {
          const preview = previews.packs.find((item) => item.id === pack.id && item.version === pack.version)
          return preview?.previewUrls ? { ...pack, previewUrls: preview.previewUrls } : pack
        }))).catch(() => {})
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [root])
  useEffect(() => { void load() }, [load])
  const selected = packs.find((pack) => pack.id === selectedId)
  const nameOf = (pack: StagePackView) => localizedAssetName(pack.name, pack.nameI18n, language)

  return (
    <div className="mx-auto w-full max-w-5xl space-y-7 px-4 py-6 sm:px-6 lg:px-10 lg:py-9">
      {selectedId && (
        <nav aria-label={t('extensions.backToList')} className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <button type="button" className="inline-flex items-center gap-1.5 hover:text-foreground" onClick={() => onNavigate()}>
            <ArrowLeft aria-hidden="true" className="size-4" />{t('stage.stagePacks.menuTitle')}
          </button>
          <CaretRight aria-hidden="true" className="size-3.5" />
          {selected && <span aria-current="page" className="text-foreground">{nameOf(selected)}</span>}
        </nav>
      )}
      {selected ? (
        <>
          <header className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-4">
              <span className="grid size-16 shrink-0 place-items-center rounded-2xl bg-accent-action/12 ring-1 ring-inset ring-foreground/8">
                <PackIcon pack={selected} className="size-8" />
              </span>
              <div className="min-w-0 space-y-1">
                <h1 id="extensions-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">{nameOf(selected)}</h1>
                <p className="text-sm text-muted-foreground">{t('stage.stagePacks.menuTitle')} · v{selected.version}</p>
              </div>
            </div>
            <Button variant="accent" size="lg" onClick={() => setOpen(true)}>{t('stage.stagePacks.title')}</Button>
          </header>
          {!!selected.previewUrls?.length && (
            <section aria-label={nameOf(selected)} className="flex snap-x gap-3 overflow-x-auto rounded-2xl bg-muted p-4">
              {selected.previewUrls.map((url, index) => (
                <img key={url} src={url} alt={`${nameOf(selected)} ${index + 1}`} loading="lazy" referrerPolicy="no-referrer"
                  className="h-64 max-w-full shrink-0 snap-start rounded-xl object-contain"
                  onError={(event) => { event.currentTarget.hidden = true }} />
              ))}
            </section>
          )}
          <p className="text-sm leading-relaxed text-muted-foreground">{t('stage.stagePacks.description')}</p>
          <section>
            <h2 className="flex items-baseline gap-2 border-b border-border/70 pb-3 text-base font-semibold">
              {t('extensions.components')} <span className="text-sm font-normal text-muted-foreground">{selected.categories.length}</span>
            </h2>
            <ul className="divide-y divide-border/50">
              {selected.categories.map((category) => (
                <li key={category.id} className="flex items-center gap-4 py-4">
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-muted"><PackIcon pack={selected} className="size-5" /></span>
                  <span className="min-w-0 flex-1">{localizedAssetName(category.name, category.nameI18n, language)}</span>
                  <span className="text-xs text-muted-foreground">{category.installed ? t('stage.stagePacks.installed') : t('stage.stagePacks.count', { count: category.count, size: (category.size / 1024 / 1024).toFixed(1) })}</span>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h2 className="border-b border-border/70 pb-3 text-base font-semibold">{t('extensions.info')}</h2>
            <dl className="grid grid-cols-[8rem_1fr] gap-y-3 pt-4 text-sm">
              <dt className="text-muted-foreground">{t('extensions.category')}</dt><dd>{t('stage.stagePacks.menuTitle')}</dd>
              <dt className="text-muted-foreground">{t('extensions.version')}</dt><dd>{selected.version}</dd>
            </dl>
          </section>
        </>
      ) : (
        <>
          <header className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-2">
              <h1 id="extensions-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('stage.stagePacks.menuTitle')}</h1>
              <p className="text-sm text-muted-foreground">{t('stage.stagePacks.description')}</p>
            </div>
            <Button variant="outline" disabled={loading} onClick={() => void load(true)}>{t('stage.stagePacks.refresh')}</Button>
          </header>
          {loading && <p role="status" className="text-sm text-muted-foreground">{t('common.loading')}</p>}
          {error && <p role="alert" className="text-sm text-destructive">{t('extensions.loadFailed')}</p>}
          {!loading && !error && packs.length === 0 && <p className="text-sm text-muted-foreground">{t('stage.stagePacks.empty')}</p>}
          <ul className="divide-y divide-border/50">
            {packs.map((pack) => (
              <li key={`${pack.id}@${pack.version}`}>
                <button type="button" className="flex w-full items-center gap-4 rounded-xl px-2 py-4 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring" onClick={() => onNavigate(pack.id)}>
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-muted"><PackIcon pack={pack} className="size-5" /></span>
                  <span className="min-w-0 flex-1"><span className="block font-medium">{nameOf(pack)}</span><span className="text-sm text-muted-foreground">v{pack.version}</span></span>
                  <CaretRight aria-hidden="true" className="size-4 text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <StagePacksDialog packId={selected?.id} packVersion={selected?.version} open={open} onOpenChange={(value) => { setOpen(value); if (!value) void load() }} />
    </div>
  )
}
