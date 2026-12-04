import { useEffect, useState } from 'react'
import { createHttpPluginCatalog } from '@dreamloom/wrangler-player'
import type { HttpPluginCatalog, InteractionComponentDefinition, PluginCatalog } from '@dreamloom/wrangler-player'

const registryPath = '/api/interaction-plugins'
type ComponentRef = Pick<InteractionComponentDefinition, 'id' | 'version'>

export function createPlaybackPluginCatalog(browser: Window): PluginCatalog {
  return {
    resolve(ref, signal) {
      const query = new URLSearchParams({ id: ref.id, version: ref.version })
      return createHttpPluginCatalog({
        window: browser,
        url: `${registryPath}/catalog.json?${query}`,
      }).resolve(ref, signal)
    },
  }
}

export function createInteractionCatalog(browser: Window) {
  const loadCatalog = (refresh = false) => createHttpPluginCatalog({
    window: browser,
    url: `${registryPath}/catalog.json${refresh ? '?refresh=1' : ''}`,
    ignoreInvalidComponents: true,
  })
  let registry = loadCatalog()

  async function list(signal: AbortSignal, refresh = false) {
    if (!refresh) return { components: await registry.listComponents(signal), syncFailed: false }
    try {
      const components = await loadCatalog(true).listComponents(signal)
      registry = loadCatalog()
      return { components, syncFailed: false }
    } catch {
      signal.throwIfAborted()
      return { components: await registry.listComponents(signal), syncFailed: true }
    }
  }

  const pluginCatalog: HttpPluginCatalog = {
    resolve: (ref, signal) => registry.resolve(ref, signal),
    listComponents: (signal) => registry.listComponents(signal),
    readSource: (ref, signal) => registry.readSource(ref, signal),
  }
  return {
    pluginCatalog,
    list,
    async install(ref: ComponentRef, signal = new AbortController().signal) {
      const path = `${registryPath}/plugins/${encodeURIComponent(ref.id)}/${encodeURIComponent(ref.version)}/install`
      const response = await browser.fetch(path, { method: 'POST', signal, redirect: 'error' })
      if (!response.ok) throw new Error('Plugin installation failed')
    },
  }
}

type CatalogRequest =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; components: readonly InteractionComponentDefinition[] }

export function useInteractionComponents() {
  const [catalog] = useState(() => createInteractionCatalog(window))
  const [request, setRequest] = useState<CatalogRequest>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [syncFailed, setSyncFailed] = useState(false)
  useEffect(() => {
    const abort = new AbortController()
    void catalog.list(abort.signal, attempt > 0).then(({ components, syncFailed }) => {
      if (abort.signal.aborted) return
      setRequest({ status: 'ready', components })
      setSyncFailed(syncFailed)
    }).catch(() => {
      if (abort.signal.aborted) return
      setRequest((current) => current.status === 'ready' ? current : { status: 'failed' })
      setSyncFailed(attempt > 0)
    }).finally(() => {
      if (!abort.signal.aborted) setRefreshing(false)
    })
    return () => abort.abort()
  }, [attempt, catalog])

  return {
    catalog,
    request,
    refreshing,
    syncFailed,
    retry() {
      setRequest((current) => current.status === 'ready' ? current : { status: 'loading' })
      setSyncFailed(false)
      setRefreshing(true)
      setAttempt((current) => current + 1)
    },
  }
}
