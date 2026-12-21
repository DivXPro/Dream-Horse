import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { mergeCatalog, presentCatalog, presentPlugin, requiredRuntimes, serializeCatalog, versionKey } from './catalog.js'
import type { PluginRelease, RegistryCatalog, RuntimeRelease, VersionRef } from './catalog.js'
import { fetchArtifact, releaseLimit } from './github.js'
import { decodeAgentGuide, packageContentType, parseJson, runtimeEntryFile, unpackPlugin, validateModule } from './package.js'

export const interactionPluginCacheDirectory = 'interaction-plugins'
const catalogTtlMs = 5 * 60_000
const refreshRetryMs = 30_000
const maxCatalogCacheBytes = 16 * 1024 * 1024

export class InteractionPluginRegistryError extends Error {
  constructor(readonly statusCode: 502 | 503, cause?: unknown) {
    super(statusCode === 503 ? 'Interaction plugin catalog unavailable' : 'Interaction plugin release unavailable', { cause })
  }
}

async function readCachedFile(path: string, limit: number) {
  const file = await open(path, 'r').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  if (!file) return undefined
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > limit) return undefined
    const bytes = await file.readFile()
    return bytes.length <= limit ? { bytes, mtimeMs: stat.mtimeMs } : undefined
  } finally {
    await file.close()
  }
}

async function persistFile(path: string, bytes: Buffer): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600, flush: true })
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

function sha256(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function deduplicate<Value>(flights: Map<string, Promise<Value>>, key: string, load: () => Promise<Value>): Promise<Value> {
  const existing = flights.get(key)
  if (existing) return existing
  const pending = load().finally(() => flights.delete(key))
  flights.set(key, pending)
  return pending
}

export class InteractionPluginRegistry {
  readonly #directory: string
  readonly #packages = new Map<string, Promise<ReadonlyMap<string, Buffer>>>()
  readonly #runtimes = new Map<string, Promise<Buffer>>()
  #lastPackage: { key: string; files: ReadonlyMap<string, Buffer> } | undefined
  #storedCatalog: Promise<RegistryCatalog | undefined> | undefined
  #refresh: { forced: boolean; promise: Promise<RegistryCatalog> } | undefined
  #refreshAfter = 0

  constructor(
    dataDir: string,
    private readonly repository: string,
    private readonly fetcher: typeof fetch = globalThis.fetch,
  ) {
    this.#directory = join(dataDir, interactionPluginCacheDirectory, sha256(repository.toLowerCase()))
  }

  async catalog(forceRefresh: boolean, plugin?: VersionRef) {
    if (!forceRefresh && plugin) return presentCatalog(await this.#catalogFor(plugin, 'plugins'))
    return presentCatalog(await this.#loadCatalog(forceRefresh))
  }

  async listComponents() {
    const { plugins } = await this.#loadCatalog(false)
    return [...plugins.values()].map(({ id, version, authoring }) => ({
      id, version, name: authoring?.name ?? id, templates: authoring?.templates ?? [],
      hasGuide: authoring?.agentGuide !== undefined,
    }))
  }

  async componentGuide(ref: VersionRef, metadataOnly: boolean) {
    const { plugins } = await this.#catalogFor(ref, 'plugins')
    const plugin = plugins.get(versionKey(ref))
    if (!plugin) return undefined
    const { authoring } = presentPlugin(plugin)
    const path = plugin.authoring?.agentGuide
    let guide: string | null = null
    if (path !== undefined && !metadataOnly) {
      const files = await this.#ensurePlugin(plugin)
      try {
        guide = decodeAgentGuide(files.get(path))
      } catch (error) {
        throw new InteractionPluginRegistryError(502, error)
      }
    }
    return { ...ref, authoring: authoring ?? null, guide }
  }

  async pluginFile(ref: VersionRef, path: string) {
    const contentType = packageContentType(path)
    if (!contentType) return undefined
    const catalog = await this.#catalogFor(ref, 'plugins')
    const plugin = catalog.plugins.get(versionKey(ref))
    if (!plugin) return undefined
    const files = await this.#ensurePlugin(plugin)
    const bytes = files.get(path)
    return bytes && { bytes, contentType }
  }

  async runtimeModule(ref: VersionRef) {
    const catalog = await this.#catalogFor(ref, 'runtimes')
    const runtime = catalog.runtimes.get(versionKey(ref))
    return runtime && this.#ensureRuntime(runtime)
  }

  async install(ref: VersionRef): Promise<boolean> {
    const catalog = await this.#catalogFor(ref, 'plugins')
    const plugin = catalog.plugins.get(versionKey(ref))
    if (!plugin) return false
    const runtimes = requiredRuntimes(plugin).map((pin) => catalog.runtimes.get(versionKey(pin)))
    await Promise.all([
      this.#ensurePlugin(plugin),
      ...runtimes.map((runtime) => {
        if (!runtime) throw new InteractionPluginRegistryError(502)
        return this.#ensureRuntime(runtime)
      }),
    ])
    return true
  }

  #readCatalog(): Promise<RegistryCatalog | undefined> {
    return this.#storedCatalog ??= this.#readPersistedCatalog()
  }

  async #readPersistedCatalog(): Promise<RegistryCatalog | undefined> {
    try {
      const stored = await readCachedFile(join(this.#directory, 'catalog.json'), maxCatalogCacheBytes)
      if (!stored) return undefined
      const catalog = mergeCatalog(parseJson(stored.bytes))
      this.#refreshAfter = Math.min(stored.mtimeMs, Date.now()) + catalogTtlMs
      return catalog
    } catch {
      return undefined
    }
  }

  async #catalogFor(ref: VersionRef, section: keyof RegistryCatalog): Promise<RegistryCatalog> {
    const cached = await this.#readCatalog()
    return cached?.[section].has(versionKey(ref)) ? cached : this.#loadCatalog(false)
  }

  async #loadCatalog(forceRefresh: boolean): Promise<RegistryCatalog> {
    let previous = await this.#readCatalog()
    if (!forceRefresh && Date.now() < this.#refreshAfter) {
      if (previous) return previous
      throw new InteractionPluginRegistryError(503)
    }
    const active = this.#refresh
    if (forceRefresh && active && !active.forced) {
      previous = await active.promise.catch(() => previous)
    }
    this.#refresh ??= {
      forced: forceRefresh,
      promise: this.#refreshCatalog(previous, forceRefresh).finally(() => { this.#refresh = undefined }),
    }
    try {
      return await this.#refresh.promise
    } catch (error) {
      if (previous && !forceRefresh) return previous
      throw error
    }
  }

  async #refreshCatalog(previous: RegistryCatalog | undefined, forceRefresh: boolean): Promise<RegistryCatalog> {
    const query = forceRefresh ? `?refresh=${randomUUID()}` : ''
    const url = `https://raw.githubusercontent.com/${this.repository}/main/catalog.json${query}`
    try {
      const incoming = await fetchArtifact(this.fetcher, url, 'catalog', forceRefresh)
      const catalog = mergeCatalog(parseJson(incoming), previous)
      const bytes = serializeCatalog(catalog)
      if (bytes.length > maxCatalogCacheBytes) throw new Error('Plugin registry catalog cache is full')
      await persistFile(join(this.#directory, 'catalog.json'), bytes)
      this.#storedCatalog = Promise.resolve(catalog)
      this.#refreshAfter = Date.now() + catalogTtlMs
      return catalog
    } catch (error) {
      this.#refreshAfter = Date.now() + refreshRetryMs
      throw new InteractionPluginRegistryError(503, error)
    }
  }

  #ensurePlugin(plugin: PluginRelease): Promise<ReadonlyMap<string, Buffer>> {
    const key = versionKey(plugin)
    if (this.#lastPackage?.key === key) return Promise.resolve(this.#lastPackage.files)
    return deduplicate(this.#packages, key, async () => {
      const files = await this.#verifiedRelease(plugin, 'plugin', unpackPlugin)
      this.#lastPackage = { key, files }
      return files
    })
  }

  #ensureRuntime(runtime: RuntimeRelease): Promise<Buffer> {
    return deduplicate(this.#runtimes, versionKey(runtime), () => this.#verifiedRelease(runtime, 'runtime', validateModule))
  }

  async #verifiedRelease<Result>(
    release: PluginRelease | RuntimeRelease,
    kind: 'plugin' | 'runtime',
    decode: (value: Buffer) => Result | Promise<Result>,
  ): Promise<Result> {
    const asset = kind === 'plugin' ? 'plugin.json.gz' : runtimeEntryFile
    const tag = `${kind === 'runtime' ? 'runtime-' : ''}${release.id}-v${release.version}`
    const path = join(this.#directory, kind, `${versionKey(release)}-${release.sha256}.${asset}`)
    try {
      const saved = await readCachedFile(path, releaseLimit(kind))
      if (saved && sha256(saved.bytes) === release.sha256) return await decode(saved.bytes)

      const url = `https://github.com/${this.repository}/releases/download/${tag}/${asset}`
      const bytes = await fetchArtifact(this.fetcher, url, kind)
      if (sha256(bytes) !== release.sha256) throw new Error('Release SHA-256 mismatch')
      const decoded = await decode(bytes)
      await persistFile(path, bytes)
      return decoded
    } catch (error) {
      throw new InteractionPluginRegistryError(502, error)
    }
  }
}
