import { useEffect, useState } from 'react'
import { createHttpPluginCatalog } from '@dreamloom/wrangler-player'
import type { InteractionComponentDefinition } from '@dreamloom/wrangler-player'

export function createInteractionCatalog(browser: Window) {
  const origin = import.meta.env.VITE_WRANGLER_PLUGIN_ORIGIN?.trim()
  const remoteUrl = origin && URL.canParse('/catalog.json', origin)
    ? new URL('/catalog.json', origin)
    : undefined
  const trustedPluginOrigins = remoteUrl ? [remoteUrl.origin] : []
  return {
    pluginCatalog: createHttpPluginCatalog({
      window: browser,
      url: remoteUrl ?? '/wrangler-plugins/catalog.json',
      trustedOrigins: trustedPluginOrigins,
    }),
    trustedPluginOrigins,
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
  useEffect(() => {
    const abort = new AbortController()
    void catalog.pluginCatalog.listComponents(abort.signal).then((components) => {
      if (!abort.signal.aborted) setRequest({ status: 'ready', components })
    }).catch(() => {
      if (!abort.signal.aborted) setRequest({ status: 'failed' })
    })
    return () => abort.abort()
  }, [attempt, catalog])

  return {
    catalog,
    request,
    retry() {
      setRequest({ status: 'loading' })
      setAttempt((current) => current + 1)
    },
  }
}
