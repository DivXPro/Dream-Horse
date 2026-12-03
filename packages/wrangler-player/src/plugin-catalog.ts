import type { FilmPluginRef } from '@dreamloom/wrangler'
import type { PluginRuntimeId } from '@dreamloom/wrangler-plugin-sdk'

type PluginRef = Pick<FilmPluginRef, 'id' | 'version'>

export type PluginResolution = (
  | { moduleUrl: URL; sourceUrl?: never; loadSource?: never; revision?: never }
  | { moduleUrl?: never; sourceUrl: URL; loadSource?: never; revision?: never }
  | { moduleUrl?: never; sourceUrl?: never; loadSource: (signal: AbortSignal) => Promise<string>; revision?: string }
) & { requires?: readonly PluginRuntimeId[] }

export type PluginCatalog = {
  resolve(ref: PluginRef, signal: AbortSignal): Promise<PluginResolution | undefined>
  resolveRuntime?(id: PluginRuntimeId, signal: AbortSignal):
    Promise<{ version: string; moduleUrl: URL } | undefined>
}

export type PluginIssue = {
  ref: PluginRef
  code: 'not-found' | 'untrusted-url' | 'load-failed' | 'incompatible'
    | 'invalid-config' | 'renderer-failed' | 'not-ready' | 'runtime-unavailable' | 'unsupported-template'
}

export class PluginLoadError extends Error {
  constructor(readonly code: PluginIssue['code']) {
    super(code)
  }
}

export function assertTrustedPluginUrl(url: URL, origin: string, trustedOrigins: readonly string[]): URL {
  const loopback = url.hostname === 'localhost' || url.hostname === '[::1]'
    || /^127(?:\.\d{1,3}){3}$/.test(url.hostname)
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
    || url.username || url.password
    || (url.origin !== origin && !trustedOrigins.includes(url.origin))) {
    throw new PluginLoadError('untrusted-url')
  }
  return url
}

function resolveUrl(value: string, base?: string): URL {
  try {
    return new URL(value, base)
  } catch {
    throw new PluginLoadError('untrusted-url')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isRuntimeId(value: unknown): value is PluginRuntimeId {
  return value === 'gsap' || value === 'three'
}

function createCatalog(window: Window, getUrl: () => URL, trustedOrigins: readonly string[]): PluginCatalog {
  let cached: { url: URL; plugins: unknown[]; runtimes: Record<string, unknown> | undefined } | undefined

  async function read(signal: AbortSignal) {
    signal.throwIfAborted()
    if (cached) return cached
    const url = assertTrustedPluginUrl(getUrl(), window.location.origin, trustedOrigins)
    const response = await window.fetch(url.href, { signal, redirect: 'error' })
    if (!response.ok) throw new PluginLoadError('load-failed')
    const data: unknown = await response.json()
    signal.throwIfAborted()
    if (!isRecord(data) || data.schemaVersion !== 1 || !Array.isArray(data.plugins)
      || (data.runtimes !== undefined && !isRecord(data.runtimes))) {
      throw new PluginLoadError('load-failed')
    }
    cached = { url, plugins: data.plugins, runtimes: data.runtimes }
    return cached
  }

  return {
    async resolve(ref, signal) {
      const data = await read(signal)
      const { url, plugins } = data
      const entry = plugins.find((item) => isRecord(item) && item.id === ref.id && item.version === ref.version)
      if (!isRecord(entry)) {
        if (cached === data) cached = undefined
        return undefined
      }
      const hasSourceUrl = Object.hasOwn(entry, 'sourceUrl')
      if (hasSourceUrl && Object.hasOwn(entry, 'moduleUrl')) throw new PluginLoadError('load-failed')
      const address = hasSourceUrl ? entry.sourceUrl : entry.moduleUrl
      if (typeof address !== 'string' || !address.trim()) throw new PluginLoadError('untrusted-url')
      const resolved = resolveUrl(address, url.href)
      const source = hasSourceUrl ? { sourceUrl: resolved } : { moduleUrl: resolved }
      const { requires } = entry
      if (requires === undefined) return source
      if (!Array.isArray(requires) || !requires.every(isRuntimeId)) {
        throw new PluginLoadError('runtime-unavailable')
      }
      return { ...source, requires }
    },
    async resolveRuntime(id, signal) {
      const { url, runtimes } = await read(signal)
      const entry = runtimes?.[id]
      if (entry === undefined) return undefined
      if (!isRecord(entry) || typeof entry.version !== 'string' || !entry.version.trim()
        || typeof entry.moduleUrl !== 'string' || !entry.moduleUrl.trim()) {
        throw new PluginLoadError('runtime-unavailable')
      }
      return { version: entry.version, moduleUrl: resolveUrl(entry.moduleUrl, url.href) }
    },
  }
}

export function createHttpPluginCatalog({ window, url, trustedOrigins = [] }: {
  window: Window
  url: URL | string
  trustedOrigins?: readonly string[] | undefined
}): PluginCatalog {
  return createCatalog(window, () => resolveUrl(typeof url === 'string' ? url : url.href, window.document.baseURI),
    trustedOrigins)
}

export function createDefaultPluginCatalog(window: Window, trustedOrigins?: readonly string[]): PluginCatalog {
  return createHttpPluginCatalog({ window, url: './wrangler-plugins/catalog.json', trustedOrigins })
}
