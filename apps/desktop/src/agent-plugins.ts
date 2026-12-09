import { createHash, randomUUID } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { validateAgentPluginSkill } from '@dreamloom/agent-runtime/agent/skills'
import { serialByKey } from '@dreamloom/agent-runtime/serial-by-key'
import type { AgentPluginLocalizations, AgentPluginView } from './agent-plugins-protocol.js'
import { formaEntryPath, formaWasmPath, readFormaRuntimeArchive } from './forma-runtime-archive.js'

const PLUGIN_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const VERSION = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/
const SHA256 = /^[a-f0-9]{64}$/
const MAX_CATALOG_BYTES = 2 * 1024 * 1024
const MAX_PLUGIN_BYTES = 16 * 1024 * 1024
const MAX_UNPACKED_BYTES = 64 * 1024 * 1024
const MAX_FILES = 512
const MAX_RUNTIME_BYTES = 64 * 1024 * 1024
const MAX_REDIRECTS = 5
const SKILL_FILE = /^(?:SKILL(?:\.en)?\.md|references\/[A-Za-z0-9][A-Za-z0-9._-]*\.md)$/
const mutate = serialByKey()

export type AgentPluginRuntime = {
  id: string
  version: string
  source: 'npm'
  url: string
  sha512: string
  maxBytes: number
  entry: string
  wasm: string
  license?: string
  sourceUrl?: string
}

export type AgentPluginEntry = Omit<AgentPluginView, 'installedVersion' | 'updateAvailable'> & {
  runtime?: AgentPluginRuntime
  tools?: string[]
  engines?: Record<string, string>
  archive: string
  downloadUrl: string
  sha256: string
  size: number
}

export type AgentPluginCatalog = {
  schemaVersion: 2
  releaseTag: string
  plugins: AgentPluginEntry[]
}

export type InstalledAgentPlugin = Omit<AgentPluginEntry, 'archive' | 'downloadUrl' | 'size'> & {
  installedAt: number
}

type InstalledAgentPluginState = {
  schemaVersion: 1
  plugins: Record<string, InstalledAgentPlugin>
}

type InstallOptions = {
  catalog: AgentPluginCatalog
  pluginId: string
  version?: string
  rootDir: string
  fetcher?: typeof fetch
  signal?: AbortSignal
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && PLUGIN_ID.test(value)
}

function isVersion(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && VERSION.test(value)
}

function httpsUrl(value: unknown): URL | undefined {
  const url = typeof value === 'string' ? URL.parse(value) : null
  if (url?.protocol === 'https:' && !url.username && !url.password) return url
  return undefined
}

function isSha512(digest: unknown): digest is string {
  return typeof digest === 'string' && /^[A-Za-z0-9+/]{86}==$/.test(digest)
    && Buffer.from(digest, 'base64').toString('base64') === digest
}

export function comparePluginVersions(left: string, right: string): number {
  const rightParts = right.split('.').map(BigInt)
  for (const [index, part] of left.split('.').map(BigInt).entries()) {
    const other = rightParts[index]!
    if (part !== other) return part > other ? 1 : -1
  }
  return 0
}

function parseSkill(value: unknown, pluginId: string): AgentPluginView['skills'][number] {
  if (!isRecord(value) || !isId(value.id)
    || (value.group !== 'system' && value.group !== 'creative')
    || !isVersion(value.version)) {
    throw new Error(`${pluginId}: invalid skill reference`)
  }
  return { id: value.id, group: value.group, version: value.version }
}

function parseRuntime(value: unknown, pluginId: string): AgentPluginRuntime {
  if (!isRecord(value) || !isId(value.id)
    || !isVersion(value.version) || value.source !== 'npm'
    || typeof value.url !== 'string' || !httpsUrl(value.url)
    || !isSha512(value.sha512)
    || !Number.isSafeInteger(value.maxBytes) || (value.maxBytes as number) <= 0
    || (value.maxBytes as number) > MAX_RUNTIME_BYTES
    || typeof value.entry !== 'string' || !safePackageEntry(value.entry)
    || typeof value.wasm !== 'string' || !safePackageEntry(value.wasm)) {
    throw new Error(`${pluginId}: invalid runtime metadata`)
  }
  return {
    id: value.id,
    version: value.version,
    source: 'npm',
    url: value.url,
    sha512: value.sha512,
    maxBytes: value.maxBytes as number,
    entry: value.entry,
    wasm: value.wasm,
    ...(typeof value.license === 'string' ? { license: value.license } : {}),
    ...(typeof value.sourceUrl === 'string' ? { sourceUrl: value.sourceUrl } : {}),
  }
}

function safePackageEntry(path: string): boolean {
  return path.length <= 384 && /^package(?:\/[A-Za-z0-9_.-]+)+$/.test(path)
    && !path.split('/').some((part) => part === '.' || part === '..')
}

export function isFormaRuntime(pluginId: string, runtime: AgentPluginRuntime | undefined): runtime is AgentPluginRuntime {
  return pluginId === 'forma' && runtime?.id === 'forma-3d'
    && runtime.url === `https://registry.npmjs.org/forma-3d/-/forma-3d-${runtime.version}.tgz`
    && runtime.entry === formaEntryPath && runtime.wasm === formaWasmPath
}

function localizedText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text && text.length <= maxLength ? text : undefined
}

function parseLocalizations(value: unknown): AgentPluginLocalizations | undefined {
  if (!isRecord(value)) return undefined
  const localizations: AgentPluginLocalizations = {}
  for (const language of ['en', 'zh-CN'] as const) {
    const strings = value[language]
    if (!isRecord(strings)) continue
    const name = localizedText(strings.name, 120)
    const description = localizedText(strings.description, 1024)
    if (name || description) {
      localizations[language] = { ...(name ? { name } : {}), ...(description ? { description } : {}) }
    }
  }
  return Object.keys(localizations).length > 0 ? localizations : undefined
}

function parsePluginMetadata(raw: unknown): Omit<AgentPluginEntry, 'archive' | 'downloadUrl' | 'size'> {
  if (!isRecord(raw) || !isId(raw.id) || !isVersion(raw.version)
    || (raw.kind !== 'skills-only' && raw.kind !== 'skills+runtime')
    || typeof raw.description !== 'string' || !raw.description.trim() || raw.description.length > 1024
    || !Array.isArray(raw.skills) || raw.skills.length === 0
    || typeof raw.sha256 !== 'string' || !SHA256.test(raw.sha256)
    || (raw.permissions !== undefined && !isStringArray(raw.permissions))
    || (raw.tools !== undefined && !isStringArray(raw.tools))
    || (raw.engines !== undefined && (!isRecord(raw.engines)
      || !Object.values(raw.engines).every((item) => typeof item === 'string')))) {
    throw new Error(`Invalid Agent plugin entry: ${String(isRecord(raw) ? raw.id : 'unknown')}`)
  }
  if (raw.kind === 'skills+runtime' && raw.runtime === undefined) {
    throw new Error(`${raw.id}: runtime metadata is required`)
  }
  if (raw.kind === 'skills-only' && (raw.runtime !== undefined || (raw.tools as string[] | undefined)?.length)) {
    throw new Error(`${raw.id}: skills-only plugins cannot declare a runtime or tools`)
  }
  const { id } = raw
  const localizations = parseLocalizations(raw.localizations)
  const skills = raw.skills.map((skill) => parseSkill(skill, id))
  if (new Set(skills.map((skill) => skill.id)).size !== skills.length) throw new Error(`${id}: duplicate skill`)
  return {
    id,
    kind: raw.kind,
    version: raw.version,
    description: raw.description.trim(),
    ...(localizations ? { localizations } : {}),
    sha256: raw.sha256,
    skills,
    ...(raw.runtime !== undefined ? { runtime: parseRuntime(raw.runtime, id) } : {}),
    ...(raw.permissions !== undefined ? { permissions: raw.permissions } : {}),
    ...(raw.tools !== undefined ? { tools: raw.tools } : {}),
    ...(raw.engines !== undefined ? { engines: raw.engines as Record<string, string> } : {}),
  }
}

export function parseAgentPluginCatalog(value: unknown): AgentPluginCatalog {
  if (!isRecord(value) || value.schemaVersion !== 2 || typeof value.releaseTag !== 'string'
    || !value.releaseTag.startsWith('skills-v') || !isVersion(value.releaseTag.slice('skills-v'.length))
    || !Array.isArray(value.plugins)) {
    throw new Error('Invalid Agent plugin catalog')
  }
  const ids = new Set<string>()
  const plugins = value.plugins.map((raw): AgentPluginEntry => {
    const metadata = parsePluginMetadata(raw)
    const archive = `${metadata.id}-${metadata.version}.json.gz`
    if (!isRecord(raw) || ids.has(metadata.id)
      || raw.archive !== archive
      || typeof raw.downloadUrl !== 'string' || !httpsUrl(raw.downloadUrl)
      || typeof raw.size !== 'number' || !Number.isSafeInteger(raw.size)
      || raw.size <= 0 || raw.size > MAX_PLUGIN_BYTES) {
      throw new Error(`Invalid Agent plugin download: ${metadata.id}`)
    }
    ids.add(metadata.id)
    return {
      ...metadata,
      archive,
      downloadUrl: raw.downloadUrl,
      size: raw.size,
    }
  })
  return { schemaVersion: 2, releaseTag: value.releaseTag, plugins }
}

export async function fetchAgentPluginCatalog(
  url: string,
  fetcher: typeof fetch = globalThis.fetch,
  signal?: AbortSignal,
): Promise<AgentPluginCatalog> {
  const bytes = await download(url, MAX_CATALOG_BYTES, fetcher, signal)
  return parseAgentPluginCatalog(JSON.parse(bytes.toString('utf8')))
}

function catalogCachePath(rootDir: string, url: string) {
  const source = createHash('sha256').update(url).digest('hex')
  return join(rootDir, `catalog-${source}.json`)
}

export async function readCachedAgentPluginCatalog(rootDir: string, url: string): Promise<AgentPluginCatalog | undefined> {
  const path = catalogCachePath(rootDir, url)
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size > MAX_CATALOG_BYTES) return undefined
    return parseAgentPluginCatalog(JSON.parse(await readFile(path, 'utf8')))
  } catch {
    return undefined
  }
}

export async function cacheAgentPluginCatalog(rootDir: string, url: string, catalog: AgentPluginCatalog): Promise<void> {
  const data = JSON.stringify(catalog)
  if (Buffer.byteLength(data) > MAX_CATALOG_BYTES) return
  await mkdir(rootDir, { recursive: true })
  await writePluginData(catalogCachePath(rootDir, url), data)
}

async function download(
  url: string, maxBytes: number, fetcher: typeof fetch, signal?: AbortSignal, maxRedirects = MAX_REDIRECTS,
): Promise<Buffer> {
  const timeout = AbortSignal.timeout(30_000)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const initial = httpsUrl(url)
  if (!initial) throw new Error('Agent plugin downloads require HTTPS')
  let target = initial
  let response = await fetcher(target.href, { redirect: 'manual', signal: combined })
  for (let redirects = 0; [301, 302, 303, 307, 308].includes(response.status); redirects++) {
    const location = response.headers.get('location')
    await response.body?.cancel()
    const next: URL | null = location ? URL.parse(location, target) : null
    if (!next || !httpsUrl(next.href) || redirects >= maxRedirects) throw new Error('Unexpected plugin download redirect')
    target = next
    response = await fetcher(target.href, { redirect: 'manual', signal: combined })
  }
  const contentLength = Number(response.headers.get('content-length'))
  if (contentLength > maxBytes) {
    await response.body?.cancel()
    throw new Error('Plugin download exceeds its size limit')
  }
  if (!response.ok || !response.body) throw new Error(`Plugin download failed (HTTP ${response.status})`)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) throw new Error('Plugin download exceeds its size limit')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return Buffer.concat(chunks, size)
}

function verifySha256(bytes: Buffer, expected: string, label: string) {
  if (createHash('sha256').update(bytes).digest('hex') !== expected) {
    throw new Error(`${label} failed its integrity check`)
  }
}

function verifySha512(bytes: Buffer, expected: string, label: string) {
  if (createHash('sha512').update(bytes).digest('base64') !== expected) {
    throw new Error(`${label} failed its integrity check`)
  }
}

function unpack(files: Readonly<Record<string, unknown>>, plugin: AgentPluginEntry): Map<string, Buffer> {
  const entries = Object.entries(files)
  if (entries.length > MAX_FILES) throw new Error('Plugin package contains too many files')
  const unpacked = new Map<string, Buffer>()
  const skillIds = new Set(plugin.skills.map(({ id }) => id))
  for (const [path, encoded] of entries) {
    const [, skillId, file] = /^skills\/([^/]+)\/(.+)$/.exec(path) ?? []
    if ((path !== 'plugin.json' && !(skillId && skillIds.has(skillId) && file && SKILL_FILE.test(file)))
      || typeof encoded !== 'string' || path.length > 384) {
      throw new Error('Plugin package contains an unsafe or undeclared file')
    }
    const bytes = Buffer.from(encoded, 'base64')
    if (bytes.toString('base64') !== encoded) throw new Error('Plugin package contains invalid base64')
    unpacked.set(path, bytes)
  }
  const manifest = unpacked.get('plugin.json')
  if (!manifest) throw new Error('Plugin package is missing plugin.json')
  let document: unknown
  try {
    document = JSON.parse(manifest.toString('utf8'))
  } catch {
    throw new Error('Plugin package has an invalid plugin.json')
  }
  if (!isRecord(document) || document.id !== plugin.id || document.version !== plugin.version
    || document.kind !== plugin.kind || !isDeepStrictEqual(document.skills, plugin.skills)
    || !isDeepStrictEqual(document.runtime, plugin.runtime)
    || !isDeepStrictEqual(document.tools, plugin.tools)
    || !isDeepStrictEqual(document.permissions, plugin.permissions)
    || !isDeepStrictEqual(document.engines, plugin.engines)) {
    throw new Error('Plugin package manifest does not match the catalog')
  }
  for (const skill of plugin.skills) {
    if (!unpacked.has(`skills/${skill.id}/SKILL.md`)) throw new Error(`Plugin package is missing ${skill.id}/SKILL.md`)
  }
  return unpacked
}

function emptyState(): InstalledAgentPluginState {
  return { schemaVersion: 1, plugins: Object.create(null) as Record<string, InstalledAgentPlugin> }
}

async function readState(rootDir: string): Promise<InstalledAgentPluginState> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(rootDir, 'installed.json'), 'utf8'))
    if (!isRecord(parsed) || parsed.schemaVersion !== 1 || !isRecord(parsed.plugins)) {
      throw new Error('Invalid installed plugin state')
    }
    const state = emptyState()
    for (const [id, data] of Object.entries(parsed.plugins)) {
      const plugin = parsePluginMetadata(data)
      if (!isRecord(data) || id !== plugin.id || typeof data.installedAt !== 'number') {
        throw new Error('Invalid installed plugin state')
      }
      state.plugins[id] = { ...plugin, installedAt: data.installedAt }
    }
    return state
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyState()
    throw error
  }
}

async function writePluginData(path: string, data: string) {
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, data)
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

function writeState(rootDir: string, state: InstalledAgentPluginState) {
  return writePluginData(join(rootDir, 'installed.json'), JSON.stringify(state, null, 2) + '\n')
}

export function installedPluginDir(rootDir: string, plugin: { id: string; version: string }): string {
  return join(rootDir, 'packages', plugin.id, plugin.version)
}

function runtimePath(packageRoot: string, runtime: AgentPluginRuntime): string {
  return join(packageRoot, 'runtime', `${runtime.id}-${runtime.version}.tgz`)
}

function validateInstallable(plugin: AgentPluginEntry) {
  if (plugin.kind === 'skills+runtime' && (!isFormaRuntime(plugin.id, plugin.runtime)
    || !plugin.tools?.includes('create_camera_studio_forma_model')
    || !plugin.skills.some(({ id, group }) => id === 'forma' && group === 'system'))) {
    throw new Error(`${plugin.id}: this version of DreamHorse does not support the plugin runtime`)
  }
  if (plugin.skills.some(({ id, group }) => group === 'system' && !(plugin.id === 'forma' && id === 'forma'
    && plugin.kind === 'skills+runtime'))) {
    throw new Error(`${plugin.id}: the plugin declares an unsupported system skill`)
  }
}

async function install(options: InstallOptions): Promise<InstalledAgentPlugin> {
  const plugin = options.catalog.plugins.find((entry) => entry.id === options.pluginId
    && (options.version === undefined || entry.version === options.version))
  if (!plugin) throw new Error('Agent plugin is not available in the catalog')
  validateInstallable(plugin)
  const state = await readState(options.rootDir)
  const current = state.plugins[plugin.id]
  if (current) {
    const comparison = comparePluginVersions(plugin.version, current.version)
    if (comparison < 0) throw new Error('The installed plugin is newer than the catalog version')
    if (comparison === 0) {
      if (current.sha256 !== plugin.sha256) throw new Error('This plugin version changed since it was installed')
      return current
    }
  }
  const skillIds = new Set(plugin.skills.map(({ id }) => id))
  if (Object.values(state.plugins).some((entry) => entry.id !== plugin.id
    && entry.skills.some(({ id }) => skillIds.has(id)))) {
    throw new Error('A skill in this package is already supplied by another installed plugin')
  }
  const fetcher = options.fetcher ?? globalThis.fetch
  await mkdir(options.rootDir, { recursive: true })
  const packageRoot = installedPluginDir(options.rootDir, plugin)
  const stage = await mkdtemp(join(options.rootDir, '.staging-'))
  let stagedAt = stage
  try {
    const archive = await download(plugin.downloadUrl, plugin.size, fetcher, options.signal)
    if (archive.byteLength !== plugin.size) throw new Error('Plugin package failed its size check')
    verifySha256(archive, plugin.sha256, 'Plugin package')
    let payload: unknown
    try {
      payload = JSON.parse(gunzipSync(archive, { maxOutputLength: MAX_UNPACKED_BYTES }).toString('utf8'))
    } catch {
      throw new Error('Plugin package is not a valid gzip archive')
    }
    if (!isRecord(payload) || payload.schemaVersion !== 1 || !isRecord(payload.files)) {
      throw new Error('Plugin package has an invalid schema')
    }
    const files = unpack(payload.files, plugin)
    for (const [path, bytes] of files) {
      const destination = join(stage, path)
      await mkdir(dirname(destination), { recursive: true })
      await writeFile(destination, bytes, { flag: 'wx' })
    }
    for (const skill of plugin.skills) {
      validateAgentPluginSkill({ ...skill, root: pathToFileURL(join(stage, 'skills', skill.id) + sep) })
    }

    if (plugin.runtime) {
      const runtime = plugin.runtime
      const bytes = await download(runtime.url, runtime.maxBytes, fetcher, options.signal, 0)
      verifySha512(bytes, runtime.sha512, 'Plugin runtime')
      await readFormaRuntimeArchive(bytes)
      const path = runtimePath(stage, runtime)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, bytes, { flag: 'wx' })
    }

    const installed = { ...parsePluginMetadata(plugin), installedAt: Date.now() }
    await rm(packageRoot, { recursive: true, force: true })
    await mkdir(dirname(packageRoot), { recursive: true })
    await rename(stage, packageRoot)
    stagedAt = packageRoot
    state.plugins[plugin.id] = installed
    await writeState(options.rootDir, state)
    return installed
  } catch (error) {
    await rm(stagedAt, { recursive: true, force: true })
    throw error
  }
}

export function installAgentPlugin(options: InstallOptions): Promise<InstalledAgentPlugin> {
  return mutate(resolve(options.rootDir), () => install(options))
}

export async function listInstalledAgentPlugins(rootDir: string): Promise<Record<string, InstalledAgentPlugin>> {
  return (await readState(rootDir)).plugins
}

export function removeAgentPlugin(rootDir: string, pluginId: string): Promise<boolean> {
  return mutate(resolve(rootDir), async () => {
    const state = await readState(rootDir)
    if (!state.plugins[pluginId]) return false
    delete state.plugins[pluginId]
    await writeState(rootDir, state)
    await rm(join(rootDir, 'packages', pluginId), { recursive: true, force: true }).catch((error: unknown) => {
      console.warn('[desktop] Unable to remove uninstalled Agent plugin files:', error)
    })
    return true
  })
}

export async function hasInstalledFormaRuntime(rootDir: string, plugin: InstalledAgentPlugin): Promise<boolean> {
  if (!isFormaRuntime(plugin.id, plugin.runtime)) return false
  const archive = await stat(runtimePath(installedPluginDir(rootDir, plugin), plugin.runtime)).catch(() => undefined)
  return Boolean(archive?.isFile() && archive.size > 0 && archive.size <= plugin.runtime.maxBytes)
}

export async function readInstalledRuntime(rootDir: string, pluginId: string): Promise<Buffer | undefined> {
  const installed = (await readState(rootDir)).plugins[pluginId]
  if (!installed || !isFormaRuntime(installed.id, installed.runtime)) return undefined
  if (!await hasInstalledFormaRuntime(rootDir, installed)) return undefined
  const bytes = await readFile(runtimePath(installedPluginDir(rootDir, installed), installed.runtime))
  verifySha512(bytes, installed.runtime.sha512, 'Installed plugin runtime')
  return bytes
}
