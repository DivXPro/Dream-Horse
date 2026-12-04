import type { FilmPluginRef } from '@dreamloom/wrangler'
import type { PluginRuntimeId } from '@dreamloom/wrangler-plugin-sdk'
import { parseInteractionAuthoring } from './plugin-authoring.js'
import type { InteractionComponentDefinition } from './plugin-authoring.js'

type PluginRef = Pick<FilmPluginRef, 'id' | 'version'>
type RuntimeModule = { version: string; moduleUrl: URL }

export type PluginResolution = (
  | { moduleUrl: URL; sourceUrl?: never; loadSource?: never; revision?: never }
  | { moduleUrl?: never; sourceUrl: URL; loadSource?: never; revision?: never }
  | { moduleUrl?: never; sourceUrl?: never; loadSource: (signal: AbortSignal) => Promise<string>; revision?: string }
) & {
  requires?: readonly PluginRuntimeId[]
  runtimeModules?: Readonly<Partial<Record<PluginRuntimeId, RuntimeModule>>>
}

export type PluginCatalog = {
  resolve(ref: PluginRef, signal: AbortSignal): Promise<PluginResolution | undefined>
  resolveRuntime?(id: PluginRuntimeId, signal: AbortSignal):
    Promise<RuntimeModule | undefined>
}

export type HttpPluginCatalog = PluginCatalog & {
  listComponents(signal?: AbortSignal): Promise<readonly InteractionComponentDefinition[]>
  readSource(ref: PluginRef, signal?: AbortSignal): Promise<string | undefined>
}

export type ReadPluginSourceOptions = {
  window: Window
  signal?: AbortSignal | undefined
  trustedOrigins?: readonly string[] | undefined
}

export type PluginIssue = {
  ref: PluginRef
  code: 'not-found' | 'untrusted-url' | 'load-failed' | 'incompatible'
    | 'invalid-config' | 'renderer-failed' | 'not-ready' | 'runtime-unavailable' | 'unsupported-template'
}

export class PluginLoadError extends Error {
  constructor(readonly code: PluginIssue['code'], message: string = code) {
    super(message)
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

function resolveRuntimeModule(entry: unknown, url: URL): RuntimeModule {
  if (!isRecord(entry) || typeof entry.version !== 'string' || !entry.version.trim()
    || typeof entry.moduleUrl !== 'string' || !entry.moduleUrl.trim()) {
    throw new PluginLoadError('runtime-unavailable')
  }
  return { version: entry.version, moduleUrl: resolveUrl(entry.moduleUrl, url.href) }
}

function resolveEntry(entry: Record<string, unknown>, url: URL):
  Extract<PluginResolution, { moduleUrl: URL } | { sourceUrl: URL }> {
  const hasSourceUrl = Object.hasOwn(entry, 'sourceUrl')
  if (hasSourceUrl && Object.hasOwn(entry, 'moduleUrl')) throw new PluginLoadError('load-failed')
  const address = hasSourceUrl ? entry.sourceUrl : entry.moduleUrl
  if (typeof address !== 'string' || !address.trim()) throw new PluginLoadError('untrusted-url')
  const resolved = resolveUrl(address, url.href)
  const source = hasSourceUrl ? { sourceUrl: resolved } : { moduleUrl: resolved }
  const { requires, runtimeModules } = entry
  if (requires !== undefined && (!Array.isArray(requires) || !requires.every(isRuntimeId))) {
    throw new PluginLoadError('runtime-unavailable')
  }
  if (runtimeModules === undefined) return requires ? { ...source, requires } : source
  if (!isRecord(runtimeModules)) throw new PluginLoadError('runtime-unavailable')
  const pinned = Object.fromEntries((requires ?? []).map((id) => [id, resolveRuntimeModule(runtimeModules[id], url)]))
  return { ...source, requires: requires ?? [], runtimeModules: pinned }
}

export async function readPluginSource(
  catalog: PluginCatalog,
  ref: PluginRef,
  { window, signal = new AbortController().signal, trustedOrigins = [] }: ReadPluginSourceOptions,
): Promise<string | undefined> {
  signal.throwIfAborted()
  const resolution = await catalog.resolve(ref, signal)
  signal.throwIfAborted()
  if (!resolution) return undefined

  let source: string
  if (resolution.loadSource) {
    source = await resolution.loadSource(signal)
  } else {
    const address = resolution.moduleUrl ?? resolution.sourceUrl
    const url = assertTrustedPluginUrl(resolveUrl(address.href), window.location.origin, trustedOrigins)
    const response = await window.fetch(url.href, { signal, redirect: 'error' })
    if (!response.ok) throw new PluginLoadError('load-failed')
    source = await response.text()
  }
  signal.throwIfAborted()
  if (typeof source !== 'string' || !source.trim()) throw new PluginLoadError('load-failed')
  return source
}

type CatalogData = {
  url: URL
  plugins: unknown[]
  runtimes: Record<string, unknown> | undefined
  components?: readonly InteractionComponentDefinition[]
}

function readComponents(data: CatalogData, window: Window, trustedOrigins: readonly string[], ignoreInvalidComponents: boolean) {
  const entries = data.plugins.filter(isRecord)
  const versions = new Map<string, number>()
  for (const { id, version } of entries) {
    if (typeof id !== 'string' || typeof version !== 'string') continue
    const key = `${id}@${version}`
    versions.set(key, (versions.get(key) ?? 0) + 1)
  }
  const trustedUrl = (url: URL) => assertTrustedPluginUrl(url, window.location.origin, trustedOrigins).href
  const components = entries.filter((entry) => Object.hasOwn(entry, 'authoring')).flatMap((entry) => {
    try {
      const { id, version } = entry
      if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(id)
        || typeof version !== 'string' || !/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(version)) {
        throw new PluginLoadError('load-failed', 'Expected an immutable component ID and version')
      }
      const key = `${id}@${version}`
      if (versions.get(key) !== 1) throw new PluginLoadError('load-failed', `Duplicate component version ${key}`)
      const code = resolveEntry(entry, data.url)
      trustedUrl(code.moduleUrl ?? code.sourceUrl)
      for (const runtime of Object.values(code.runtimeModules ?? {})) trustedUrl(runtime.moduleUrl)
      const authoring = parseInteractionAuthoring(entry.authoring, (address) => trustedUrl(resolveUrl(address, data.url.href)))
      return [Object.freeze({ id, version, authoring })]
    } catch (error) {
      if (!ignoreInvalidComponents) throw error
      return []
    }
  })
  return Object.freeze(components)
}

function createCatalog(
  window: Window, getUrl: () => URL, trustedOrigins: readonly string[], ignoreInvalidComponents: boolean,
): HttpPluginCatalog {
  let cached: CatalogData | undefined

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

  const catalog: HttpPluginCatalog = {
    async resolve(ref, signal) {
      const data = await read(signal)
      const { url, plugins } = data
      const entry = plugins.find((item) => isRecord(item) && item.id === ref.id && item.version === ref.version)
      if (!isRecord(entry)) {
        if (cached === data) cached = undefined
        return undefined
      }
      return resolveEntry(entry, url)
    },
    async resolveRuntime(id, signal) {
      const { url, runtimes } = await read(signal)
      const entry = runtimes?.[id]
      return entry === undefined ? undefined : resolveRuntimeModule(entry, url)
    },
    async listComponents(signal = new AbortController().signal) {
      const data = await read(signal)
      signal.throwIfAborted()
      try {
        return data.components ??= readComponents(data, window, trustedOrigins, ignoreInvalidComponents)
      } catch (error) {
        if (cached === data) cached = undefined
        throw error
      }
    },
    readSource(ref, signal) {
      return readPluginSource(catalog, ref, { window, signal, trustedOrigins })
    },
  }
  return catalog
}

export function createHttpPluginCatalog({ window, url, trustedOrigins = [], ignoreInvalidComponents = false }: {
  window: Window
  url: URL | string
  trustedOrigins?: readonly string[] | undefined
  ignoreInvalidComponents?: boolean
}): HttpPluginCatalog {
  return createCatalog(window, () => resolveUrl(typeof url === 'string' ? url : url.href, window.document.baseURI),
    trustedOrigins, ignoreInvalidComponents)
}

export function createDefaultPluginCatalog(window: Window, trustedOrigins?: readonly string[]): PluginCatalog {
  return createHttpPluginCatalog({ window, url: './wrangler-plugins/catalog.json', trustedOrigins })
}
