import { ArrowClockwise, BookOpenText, CircleNotch, DotsThree, MagnifyingGlass, Plugs, Plus } from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AgentPluginCatalogView, AgentPluginView, AgentPlugins,
} from '../../../desktop/src/agent-plugins-protocol.js'
import type { ExtensionsSection } from '../router.js'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'

declare global {
  interface Window {
    dreamloomPlugins?: AgentPlugins
  }
}

const sections = [
  { id: 'plugins', icon: Plugs },
  { id: 'skills', icon: BookOpenText },
] as const

function extensionName(extension: AgentPluginView) {
  return extension.id === 'forma' ? 'Forma' : extension.id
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

export function ExtensionsView({ section, onSectionChange }: {
  section: ExtensionsSection
  onSectionChange: (section: ExtensionsSection) => void
}) {
  const { t } = useTranslation()
  const bridge = window.dreamloomPlugins
  const [catalog, setCatalog] = useState<AgentPluginCatalogView | null>(null)
  const [loading, setLoading] = useState(Boolean(bridge))
  const [pending, setPending] = useState<{ id: string; action: 'install' | 'remove' } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [searches, setSearches] = useState({ plugins: '', skills: '' })
  const [detail, setDetail] = useState<{ plugin: AgentPluginView; open: boolean } | null>(null)
  const scrollArea = useRef<HTMLDivElement>(null)
  const mainArea = useRef<HTMLElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const detailTrigger = useRef<HTMLButtonElement>(null)
  const allEntries = catalog?.plugins ?? []
  const installed = allEntries.filter((entry) => entry.installedVersion !== undefined)
  const selected = allEntries.find((entry) => entry.id === detail?.plugin.id) ?? detail?.plugin
  const query = searches[section].trim().toLowerCase()
  const kind = section === 'plugins' ? 'skills+runtime' : 'skills-only'
  const visible = allEntries.filter((entry) => (
    entry.kind === kind && (
      !query || [extensionName(entry), entry.description, ...entry.skills.map(({ id }) => id)]
        .some((text) => text.toLowerCase().includes(query))
    )
  ))
  const groups = [
    { id: 'availableTitle', entries: visible.filter((entry) => entry.installedVersion === undefined) },
    { id: 'installedTitle', entries: visible.filter((entry) => entry.installedVersion !== undefined) },
  ] as const
  const blocked = loading || pending !== null
  const selectedIsInstalled = selected?.installedVersion !== undefined

  const load = useCallback(async () => {
    if (!bridge) return
    setLoading(true)
    setError(null)
    try {
      setCatalog(await bridge.list())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('extensions.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [bridge, t])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (scrollArea.current) scrollArea.current.scrollTop = 0
    if (mainArea.current) mainArea.current.scrollTop = 0
  }, [section])

  async function change(plugin: AgentPluginView, action: 'install' | 'remove') {
    if (!bridge || pending) return
    setPending({ id: plugin.id, action })
    setError(null)
    try {
      if (action === 'install') await bridge.install(plugin.id, plugin.version)
      else await bridge.remove(plugin.id)
      await load()
      setDetail((current) => current?.plugin.id === plugin.id ? { ...current, open: false } : current)
    } catch (cause) {
      const message = t(action === 'install' ? 'extensions.installFailed' : 'extensions.removeFailed')
      setError(cause instanceof Error ? `${message} ${cause.message.replace(/^Error invoking remote method '[^']+': Error: /, '')}` : message)
    } finally {
      setPending(null)
    }
  }

  function showDetails(plugin: AgentPluginView, trigger: HTMLButtonElement) {
    detailTrigger.current = trigger
    setError(null)
    setDetail({ plugin, open: true })
  }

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
                aria-current={section === id ? 'page' : undefined}
                className="h-9 min-w-0 justify-start gap-2.5 px-2.5 text-muted-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground"
                onClick={() => onSectionChange(id)}
              >
                <Icon aria-hidden="true" />
                {t(`extensions.title.${id}`)}
              </Button>
            ))}
          </nav>
          {installed.length > 0 && (
            <div className="min-w-0 space-y-1.5 border-t border-sidebar-border pt-3">
              <p id="extensions-installed" className="px-2 text-xs font-medium text-muted-foreground">{t('extensions.installedTitle')}</p>
              <ul aria-labelledby="extensions-installed" className="flex gap-1 overflow-x-auto p-1 md:flex-col md:overflow-visible">
                {installed.map((plugin) => (
                  <li key={plugin.id} className="min-w-0 max-w-48 shrink-0 md:w-full md:max-w-full">
                    <Button type="button" variant="ghost" aria-haspopup="dialog"
                      className="h-9 w-full min-w-0 justify-start gap-2 px-2 font-normal md:max-w-full"
                      onClick={(event) => showDetails(plugin, event.currentTarget)}
                    >
                      <ExtensionIcon kind={plugin.kind} compact />
                      <span className="truncate">{extensionName(plugin)}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      )}

      <main ref={mainArea} aria-labelledby="extensions-title" className="@container min-w-0 flex-1 md:overflow-auto">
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
                    ref={searchInput}
                    type="search"
                    aria-label={t(`extensions.search.${section}`)}
                    placeholder={t(`extensions.search.${section}`)}
                    className="h-9 rounded-full pl-9 placeholder:text-muted-foreground"
                    value={searches[section]}
                    onChange={(event) => {
                      const value = event.target.value
                      setSearches((current) => ({ ...current, [section]: value }))
                    }}
                  />
                </div>
                <Button variant="outline" size="icon-lg" className="rounded-full ring-1 ring-inset ring-border"
                  aria-label={t('extensions.refresh')} title={t('extensions.refresh')}
                  onClick={() => void load()} disabled={blocked}
                >
                  <ArrowClockwise aria-hidden="true" className={cn(loading && 'animate-spin motion-reduce:animate-none')} />
                </Button>
              </div>
            )}
          </div>
        </header>

        <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-5 sm:px-6 lg:px-10 lg:py-7">
          {error && !detail?.open && (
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
          {!loading && catalog && visible.length === 0 && (query || !catalog.catalogUnavailable) && (
            <p role="status" className="rounded-xl border border-dashed bg-card p-5 text-sm text-muted-foreground">
              {query ? t('extensions.noMatches') : t(`extensions.empty.${section}`)}
            </p>
          )}
          {groups.map(({ id, entries }) => entries.length > 0 && (
            <section key={id} aria-labelledby={`extensions-${id}`} className="space-y-3">
              <h2 id={`extensions-${id}`} className="text-sm font-semibold">{t(`extensions.${id}`)}</h2>
              <ul role="list" aria-busy={loading} className="grid grid-cols-1 gap-2.5 @2xl:grid-cols-2">
                {entries.map((plugin) => {
                  const name = extensionName(plugin)
                  const installLabel = `${t('extensions.install')} ${name}`
                  const manageLabel = t('extensions.manage', { name })
                  const busy = pending?.id === plugin.id
                  return (
                    <li key={plugin.id} className="flex min-w-0 items-center gap-3 rounded-xl border bg-card p-3">
                      <ExtensionIcon kind={plugin.kind} />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <button type="button" aria-haspopup="dialog"
                          className="block max-w-full rounded text-left text-sm font-semibold [overflow-wrap:anywhere] hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                          onClick={(event) => showDetails(plugin, event.currentTarget)}
                        >
                          {name}
                        </button>
                        <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{plugin.description}</p>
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
                          aria-label={manageLabel} aria-haspopup="dialog" title={manageLabel}
                          onClick={(event) => showDetails(plugin, event.currentTarget)}
                        >
                          {busy ? <CircleNotch aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : <DotsThree aria-hidden="true" className="size-5" weight="bold" />}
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
      </main>

      <Dialog open={detail?.open ?? false} onOpenChange={(open) => setDetail((current) => current && { ...current, open })}>
        {selected && (
          <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto"
            finalFocus={() => detailTrigger.current?.isConnected ? detailTrigger.current : searchInput.current}
          >
            <DialogHeader>
              <div className="mb-2 flex items-center gap-3">
                <ExtensionIcon kind={selected.kind} />
                <div className="min-w-0 space-y-1">
                  <DialogTitle className="[overflow-wrap:anywhere]">{extensionName(selected)}</DialogTitle>
                  <Badge variant="outline">{t(selected.kind === 'skills+runtime' ? 'extensions.kind.skillsRuntime' : 'extensions.kind.skillsOnly')}</Badge>
                </div>
              </div>
              <DialogDescription className="[overflow-wrap:anywhere]">{selected.description}</DialogDescription>
            </DialogHeader>
            <div className="space-y-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
              <p>{selectedIsInstalled && !selected.updateAvailable
                ? t('extensions.installed', { version: selected.installedVersion })
                : t('extensions.packageVersion', { version: selected.version })}</p>
              {selectedIsInstalled && selected.updateAvailable && <p>{t('extensions.installed', { version: selected.installedVersion })}</p>}
              {selected.skills.length > 0 && <p>{t('extensions.includes', { list: selected.skills.map(({ id }) => id).join(', ') })}</p>}
              {selected.permissions && selected.permissions.length > 0 && <p>{t('extensions.permissions', { list: selected.permissions.join(', ') })}</p>}
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter className="flex-wrap">
              <DialogClose>{t('common.close')}</DialogClose>
              {selectedIsInstalled && (
                <Button variant="destructive" disabled={blocked}
                  aria-label={`${t('extensions.remove')} ${extensionName(selected)}`}
                  onClick={() => void change(selected, 'remove')}
                >
                  {pending?.action === 'remove' ? t('extensions.removing') : t('extensions.remove')}
                </Button>
              )}
              {(!selectedIsInstalled || selected.updateAvailable) && (
                <Button variant="accent" disabled={blocked}
                  aria-label={`${t(selectedIsInstalled ? 'extensions.update' : 'extensions.install')} ${extensionName(selected)}`}
                  onClick={() => void change(selected, 'install')}
                >
                  {pending?.action === 'install' ? t('extensions.installing') : t(selectedIsInstalled ? 'extensions.update' : 'extensions.install')}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
