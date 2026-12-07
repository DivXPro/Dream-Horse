import { ArrowClockwise, BookOpenText, CircleNotch, Plugs } from '@phosphor-icons/react'
import { useCallback, useEffect, useState } from 'react'
import type {
  AgentPluginCatalogView, AgentPluginView, AgentPlugins,
} from '../../../desktop/src/agent-plugins-protocol.js'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/index.js'

declare global {
  interface Window {
    dreamloomPlugins?: AgentPlugins
  }
}

export function ExtensionsView({ section }: { section: 'plugins' | 'skills' }) {
  const { t } = useTranslation()
  const bridge = window.dreamloomPlugins
  const [catalog, setCatalog] = useState<AgentPluginCatalogView | null>(null)
  const [loading, setLoading] = useState(Boolean(bridge))
  const [pending, setPending] = useState<{ id: string; action: 'install' | 'remove' } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const runtime = section === 'plugins'
  const kind = runtime ? 'skills+runtime' : 'skills-only'
  const Icon = runtime ? Plugs : BookOpenText
  const entries = catalog?.plugins.filter((entry) => entry.kind === kind) ?? []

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

  async function change(plugin: AgentPluginView, action: 'install' | 'remove') {
    if (!bridge || pending) return
    setPending({ id: plugin.id, action })
    setError(null)
    try {
      if (action === 'install') await bridge.install(plugin.id, plugin.version)
      else await bridge.remove(plugin.id)
      await load()
    } catch (cause) {
      const message = t(action === 'install' ? 'extensions.installFailed' : 'extensions.removeFailed')
      setError(cause instanceof Error ? `${message} ${cause.message.replace(/^Error invoking remote method '[^']+': Error: /, '')}` : message)
    } finally {
      setPending(null)
    }
  }

  return (
    <main aria-labelledby="extensions-title" className="min-h-0 flex-1 overflow-auto bg-background">
      <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-5 sm:px-8 sm:py-6 lg:px-10 lg:py-8">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-2xl space-y-1">
            <h1 id="extensions-title" className="text-2xl font-semibold">{t(`extensions.title.${section}`)}</h1>
            <p className="text-sm text-muted-foreground">
              {bridge ? t(`extensions.description.${section}`) : t('extensions.desktopOnly')}
            </p>
            {catalog?.releaseTag && <p className="text-xs text-muted-foreground">{t('extensions.release', { tag: catalog.releaseTag })}</p>}
          </div>
          {bridge && (
            <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading || pending !== null}>
              <ArrowClockwise aria-hidden="true" className={`size-4 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
              {t('extensions.refresh')}
            </Button>
          )}
        </header>

        {error && (
          <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            {error}
          </div>
        )}

        {!loading && catalog?.catalogUnavailable && (
          <p role="status" className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
            {t('extensions.catalogUnavailable')}
          </p>
        )}

        {loading && (
          <div role="status" className="flex items-center gap-2 rounded-xl border bg-card p-4 text-sm text-muted-foreground">
            <CircleNotch aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
            {t('extensions.loading')}
          </div>
        )}

        {!loading && catalog && !catalog.catalogUnavailable && entries.length === 0 && (
          <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">{t(`extensions.empty.${section}`)}</p>
        )}

        {entries.length > 0 && (
          <ul aria-busy={loading} className="divide-y divide-border/60 border-y border-border/60">
            {entries.map((plugin) => {
              const installed = plugin.installedVersion !== undefined
              const name = plugin.id === 'forma' ? 'Forma' : plugin.id
              const installText = t(plugin.updateAvailable ? 'extensions.update' : 'extensions.install')
              const removeText = t('extensions.remove')
              const busy = pending?.id === plugin.id
              return (
                <li key={plugin.id} className="flex flex-wrap items-start justify-between gap-4 py-4">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                      <span className="font-medium [overflow-wrap:anywhere]">{name}</span>
                      <Badge variant="outline">{t(runtime ? 'extensions.kind.skillsRuntime' : 'extensions.kind.skillsOnly')}</Badge>
                      {(!installed || plugin.updateAvailable) && <span className="font-mono text-xs text-muted-foreground">{plugin.version}</span>}
                    </div>
                    <p className="text-sm text-muted-foreground">{plugin.description}</p>
                    {(runtime || plugin.skills.length > 1 || plugin.skills[0]?.id !== plugin.id) && (
                      <p className="text-xs text-muted-foreground">
                        {t('extensions.includes', { list: plugin.skills.map(({ id }) => id).join(', ') })}
                      </p>
                    )}
                    {plugin.permissions && plugin.permissions.length > 0 && (
                      <p className="text-xs text-muted-foreground">
                        {t('extensions.permissions', { list: plugin.permissions.join(', ') })}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {installed && (
                      <span className="text-xs text-muted-foreground">
                        {t('extensions.installed', { version: plugin.installedVersion })}
                      </span>
                    )}
                    {(!installed || plugin.updateAvailable) && (
                      <Button
                        size="sm"
                        variant={plugin.updateAvailable ? 'default' : 'outline'}
                        aria-label={`${installText} ${name}`}
                        onClick={() => void change(plugin, 'install')}
                        disabled={pending !== null || loading}
                      >
                        {busy && pending.action === 'install' ? t('extensions.installing') : installText}
                      </Button>
                    )}
                    {installed && (
                      <Button
                        size="sm" variant="ghost" aria-label={`${removeText} ${name}`}
                        onClick={() => void change(plugin, 'remove')} disabled={pending !== null || loading}
                      >
                        {busy && pending.action === 'remove' ? t('extensions.removing') : removeText}
                      </Button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </main>
  )
}
