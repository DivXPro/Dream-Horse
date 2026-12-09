import type { IpcMainInvokeEvent } from 'electron'
import type { BrowserWindow } from 'electron'
import {
  cacheAgentPluginCatalog, comparePluginVersions, fetchAgentPluginCatalog, installAgentPlugin,
  listInstalledAgentPlugins, readCachedAgentPluginCatalog, removeAgentPlugin,
} from './agent-plugins.js'
import type { AgentPluginCatalog, AgentPluginEntry, InstalledAgentPlugin } from './agent-plugins.js'
import {
  agentPluginChannels, defaultAgentPluginCatalogUrl, type AgentPluginCatalogView, type AgentPluginView,
} from './agent-plugins-protocol.js'

type Options = {
  origin: string
  rootDir: string
  catalogUrl?: string
  fetcher?: typeof fetch
}

function pluginView(plugin: AgentPluginEntry | InstalledAgentPlugin): AgentPluginView {
  const { id, kind, version, description, localizations, skills, permissions } = plugin
  return {
    id, kind, version, description, skills,
    ...(localizations ? { localizations } : {}),
    ...(permissions ? { permissions } : {}),
  }
}

export function attachAgentPluginIpc(win: BrowserWindow, options: Options): void {
  const { webContents } = win
  const catalogUrl = options.catalogUrl ?? defaultAgentPluginCatalogUrl
  const fetcher = options.fetcher
  let installing = false
  let refreshInFlight: Promise<AgentPluginCatalog | undefined> | undefined
  function requireMainFrame(event: IpcMainInvokeEvent) {
    const frame = event.senderFrame
    if (event.sender !== webContents || frame?.parent !== null || URL.parse(frame.url)?.origin !== options.origin) {
      throw new Error('Unknown Agent plugin renderer')
    }
  }

  function refreshCatalog() {
    refreshInFlight ??= fetchAgentPluginCatalog(catalogUrl, fetcher)
      .then(async (catalog) => {
        await cacheAgentPluginCatalog(options.rootDir, catalogUrl, catalog).catch((error: unknown) => {
          console.warn('[desktop] Unable to cache the Agent plugin catalog:', error)
        })
        return catalog
      }).catch((error: unknown) => {
        console.warn('[desktop] Unable to refresh the Agent plugin catalog:', error)
        return undefined
      }).finally(() => { refreshInFlight = undefined })
    return refreshInFlight
  }

  webContents.ipc.handle(agentPluginChannels.list, async (event, cacheOnly?: unknown): Promise<AgentPluginCatalogView> => {
    requireMainFrame(event)
    const fresh = cacheOnly === true ? undefined : await refreshCatalog()
    const [catalog, installed] = await Promise.all([
      fresh ?? readCachedAgentPluginCatalog(options.rootDir, catalogUrl),
      listInstalledAgentPlugins(options.rootDir),
    ])
    const plugins = new Map<string, AgentPluginView>(Object.values(installed).map((plugin) => [
      plugin.id, { ...pluginView(plugin), installedVersion: plugin.version },
    ]))
    for (const plugin of catalog?.plugins ?? []) {
      const current = installed[plugin.id]
      const updateAvailable = current && comparePluginVersions(plugin.version, current.version) > 0
      if (!current || updateAvailable) {
        plugins.set(plugin.id, {
          ...pluginView(plugin),
          ...(current ? { installedVersion: current.version, updateAvailable: true } : {}),
        })
      } else if (current.version === plugin.version && plugin.localizations) {
        plugins.set(plugin.id, {
          ...pluginView(current),
          description: plugin.description,
          localizations: plugin.localizations,
          installedVersion: current.version,
        })
      }
    }
    return {
      ...(catalog && { releaseTag: catalog.releaseTag }),
      ...(!fresh && cacheOnly !== true && { catalogUnavailable: true }),
      plugins: [...plugins.values()].sort((left, right) => left.id.localeCompare(right.id)),
    }
  })

  webContents.ipc.handle(agentPluginChannels.install, async (event, id: unknown, version: unknown) => {
    requireMainFrame(event)
    if (typeof id !== 'string' || (version !== undefined && typeof version !== 'string')) {
      throw new Error('Agent plugin id and version are required')
    }
    if (installing) throw new Error('Another Agent plugin is already installing')
    installing = true
    try {
      const catalog = await fetchAgentPluginCatalog(catalogUrl, fetcher)
      await installAgentPlugin({
        catalog, pluginId: id, ...(version !== undefined ? { version } : {}), rootDir: options.rootDir,
        ...(fetcher ? { fetcher } : {}),
      })
    } finally {
      installing = false
    }
  })

  webContents.ipc.handle(agentPluginChannels.remove, async (event, id: unknown) => {
    requireMainFrame(event)
    if (typeof id !== 'string') throw new Error('Agent plugin id is required')
    return removeAgentPlugin(options.rootDir, id)
  })
}
