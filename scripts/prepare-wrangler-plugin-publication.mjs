import { isUtf8 } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'

const runtimePackage = fileURLToPath(new URL('../packages/wrangler-plugin-runtimes/', import.meta.url))
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const idPattern = /^[a-z][a-z0-9-]{0,63}$/
const digestPattern = /^[a-f0-9]{64}$/
const relativeAsset = /^\.\/(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,127}\/)*[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,127}$/
const images = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif']
const media = ['.webm', '.mp4', '.mp3', '.wav', '.ogg', '.m4a']
const maxPathLength = 384
const maxBundleFiles = 512
const maxBundleBytes = 32 * 1024 * 1024
const maxUnpackedBundleBytes = 64 * 1024 * 1024
const maxRuntimeBytes = 8 * 1024 * 1024
const maxGuideBytes = 64 * 1024
const authoringFields = [
  'schemaVersion', 'name', 'thumbnailUrl', 'templates', 'paramsSchema', 'uiSchema', 'defaultConfig', 'choiceSlots', 'preview',
  'maxDrawOutcomes', 'agentGuide', 'interactionPaths',
]

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const matches = (pattern, value) => typeof value === 'string' && value === value.trim() && pattern.test(value)
export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const ref = ({ id, version }) => `${id}@${version}`
export const tag = ({ id, version }, prefix = '') => `${prefix}${id}-v${version}`
export const isPluginVersion = (value) => matches(versionPattern, value) && value.length <= 32

function parseJson(bytes, label) {
  try {
    if (!isUtf8(bytes)) throw new Error('Expected UTF-8')
    return JSON.parse(bytes.toString('utf8'))
  } catch (error) {
    throw new Error(`Invalid JSON in ${label}: ${error.message}`)
  }
}

export async function readJson(path) {
  return parseJson(await readFile(path), path)
}

export async function pinnedRuntimeVersions() {
  return (await readJson(join(runtimePackage, 'package.json'))).dependencies
}

function assetPath(url, extensions) {
  if (!matches(relativeAsset, url) || url.length > maxPathLength + 2 || !extensions.includes(extname(url).toLowerCase())) {
    throw new Error(`Unsupported asset path ${JSON.stringify(url)} (expected a local ${extensions.join(', ')} file)`)
  }
  return url.slice(2)
}

async function readAsset(root, path) {
  const file = await realpath(join(root, path))
  const location = relative(root, file)
  if (location === '..' || location.startsWith(`..${sep}`) || isAbsolute(location) || !(await stat(file)).isFile()) {
    throw new Error(`Asset must be a regular file inside its root: ${path}`)
  }
  return readFile(file)
}

function guidePath(url) {
  try {
    return assetPath(url, ['.md'])
  } catch (error) {
    throw new Error(`Invalid authoring.agentGuide: ${error.message}`)
  }
}

async function readAgentGuide(root, url) {
  const file = join(root, guidePath(url))
  const message = `authoring.agentGuide (${url})`
  const information = await stat(file).catch(() => undefined)
  if (!information?.isFile() || await realpath(file) !== file) {
    throw new Error(`${message} must be a regular file with no symlinks`)
  }
  if (information.size > maxGuideBytes) throw new Error(`${message} exceeds 64 KiB`)
  const bytes = await readFile(file)
  if (bytes.length > maxGuideBytes || !isUtf8(bytes) || !bytes.toString('utf8').trim()) {
    throw new Error(`${message} must contain nonempty UTF-8 Markdown up to 64 KiB`)
  }
  return bytes
}

async function readModule(root, url) {
  const bytes = await readAsset(root, assetPath(url, ['.mjs']))
  const source = bytes.toString('utf8')
  if (!isUtf8(bytes) || !source.trim()) throw new Error(`Expected a UTF-8 module: ${url}`)
  if (/(?:\/\/[#@]|\/\*[#@])\s*sourceMappingURL\s*=/.test(source)) {
    throw new Error(`Build the module without a source map reference: ${url}`)
  }
  return bytes
}

function previewFiles(authoring, allowRootedThumbnail) {
  if (!isRecord(authoring) || authoring.schemaVersion !== 1
    || Object.keys(authoring).some((key) => !authoringFields.includes(key))
    || !isRecord(authoring.preview) || !isRecord(authoring.preview.media)) {
    throw new Error('Expected schemaVersion 1 player authoring metadata with a preview media map')
  }
  const { maxDrawOutcomes, templates } = authoring
  if (maxDrawOutcomes !== undefined && (!Number.isSafeInteger(maxDrawOutcomes) || maxDrawOutcomes < 1
    || !Array.isArray(templates) || !templates.includes('draw'))) {
    throw new Error('Expected maxDrawOutcomes to be a positive integer for a draw template')
  }
  const add = (url, extensions) => {
    const path = assetPath(url, extensions)
    return { name: path, path, rooted: false }
  }
  const { preview, thumbnailUrl } = authoring
  const manifest = add(preview.manifestUrl, ['.json'])
  const files = [manifest, ...Object.values(preview.media).map((url) => add(url, media))]
  if (thumbnailUrl === undefined) return { authoring, files, manifest }
  if (allowRootedThumbnail && typeof thumbnailUrl === 'string' && thumbnailUrl.startsWith('/')) {
    const path = assetPath(`.${thumbnailUrl}`, images)
    const name = assetPath(`./samples/${path}`, images)
    files.push({ name, path, rooted: true })
    return { authoring: { ...authoring, thumbnailUrl: `./${name}` }, files, manifest }
  }
  files.push(add(thumbnailUrl, images))
  return { authoring, files, manifest }
}

function indexEntries(kind, entries) {
  const indexed = new Map()
  for (const entry of entries) {
    if (!isRecord(entry) || !matches(idPattern, entry.id) || !isPluginVersion(entry.version)) {
      throw new Error(`Invalid ${kind} ID or version`)
    }
    const key = ref(entry)
    if (indexed.has(key)) throw new Error(`Duplicate ${kind} ${key}`)
    indexed.set(key, entry)
  }
  return indexed
}

function mergeEntries(kind, base, additions) {
  const entries = indexEntries(kind, base)
  for (const [key, entry] of indexEntries(kind, additions)) {
    const previous = entries.get(key)
    if (!previous) entries.set(key, entry)
    else if (!isDeepStrictEqual(previous, entry)
      || JSON.stringify(previous.authoring) !== JSON.stringify(entry.authoring)) {
      throw new Error(`Immutable ${kind} collision for ${key}. Use a new version.`)
    }
  }
  return [...entries.values()]
}

export function validateRegistry(catalog, pins) {
  if (catalog?.schemaVersion !== 1 || !Array.isArray(catalog.plugins) || !Array.isArray(catalog.runtimes)
    || Object.keys(catalog).some((key) => !['schemaVersion', 'plugins', 'runtimes'].includes(key))) {
    throw new Error('Expected a schemaVersion 1 registry catalog with plugins and runtimes arrays')
  }
  const runtimes = indexEntries('runtime', catalog.runtimes)
  const tags = new Set()
  for (const runtime of runtimes.values()) {
    if (!Object.hasOwn(pins, runtime.id) || !matches(digestPattern, runtime.sha256)
      || Object.keys(runtime).some((key) => !['id', 'version', 'sha256'].includes(key))) {
      throw new Error(`Invalid registry runtime ${ref(runtime)}`)
    }
    tags.add(tag(runtime, 'runtime-'))
  }
  const plugins = indexEntries('plugin', catalog.plugins)
  for (const plugin of plugins.values()) {
    if (plugin.hostApi !== 1 || !matches(digestPattern, plugin.sha256)
      || Object.keys(plugin).some((key) => !['id', 'version', 'hostApi', 'sha256', 'requires', 'authoring'].includes(key))) {
      throw new Error(`Invalid registry plugin ${ref(plugin)}`)
    }
    if (tags.has(tag(plugin))) throw new Error(`Duplicate release tag ${tag(plugin)}`)
    if (plugin.authoring !== undefined) {
      previewFiles(plugin.authoring, false)
      if (plugin.authoring.agentGuide !== undefined) guidePath(plugin.authoring.agentGuide)
    }
    if (plugin.requires === undefined) continue
    if (!isRecord(plugin.requires)) throw new Error(`Invalid requirements for ${ref(plugin)}`)
    for (const [id, version] of Object.entries(plugin.requires)) {
      if (!matches(versionPattern, version) || !runtimes.has(`${id}@${version}`)) {
        throw new Error(`${ref(plugin)} requires missing runtime ${id}@${version}`)
      }
    }
  }
}

export function mergeRegistry(base, additions, pins) {
  validateRegistry(base, pins)
  validateRegistry(additions, pins)
  const catalog = {
    schemaVersion: 1,
    plugins: mergeEntries('plugin', base.plugins, additions.plugins),
    runtimes: mergeEntries('runtime', base.runtimes, additions.runtimes),
  }
  validateRegistry(catalog, pins)
  return catalog
}

async function stageRuntime(runtime, root, pins) {
  const { id, version, moduleUrl } = runtime
  if (!Object.hasOwn(pins, id) || version !== pins[id]) {
    throw new Error(`Runtime ${ref(runtime)} does not match a pinned build dependency`)
  }
  const bytes = await readModule(root, moduleUrl)
  if (bytes.length > maxRuntimeBytes) throw new Error(`Runtime exceeds the host size limit for ${ref(runtime)}`)
  const files = { 'runtime.mjs': bytes }
  if (id === 'three') {
    const installed = join(runtimePackage, 'node_modules/three')
    if ((await readJson(join(installed, 'package.json'))).version !== version) {
      throw new Error(`Install three@${version} before staging its MIT license`)
    }
    if (!/(?:Three\.js Authors|SPDX-License-Identifier:\s*MIT)/.test(bytes.toString('utf8'))) {
      throw new Error(`Missing retained Three.js MIT license comment in ${moduleUrl}`)
    }
    files['LICENSE.txt'] = await readFile(join(installed, 'LICENSE'))
  } else {
    const comments = bytes.toString('utf8').match(/\/\*![\s\S]*?\*\//g) ?? []
    const licenses = comments.filter((comment) => comment.includes('Copyright')
      && comment.includes('GreenSock') && comment.includes('gsap.com/standard-license'))
    if (!['GSAP', 'CSSPlugin'].every((name) => licenses.some((notice) => notice.includes(`${name} ${version}`)))) {
      throw new Error(`Missing bundled GSAP copyright and license comments in ${moduleUrl}`)
    }
    files['NOTICE.txt'] = Buffer.from(`${licenses.join('\n\n')}\n`)
  }
  return { entry: { id, version, sha256: hash(bytes) }, tag: tag(runtime, 'runtime-'), files }
}

function pinPreviewVersion(bytes, manifest, plugin, releaseVersion) {
  const flows = Array.isArray(manifest?.flows) ? manifest.flows : []
  const { flowId, nodeId } = plugin.authoring.preview.startAt ?? {}
  const startFlow = flows.find((flow) => flow?.id === flowId)
  const start = Array.isArray(startFlow?.nodes) && startFlow.nodes.find((node) => node?.id === nodeId)
  const reference = start?.interactionPlugin
  if (reference?.id !== plugin.id || reference.version !== plugin.version) {
    throw new Error(`Preview entry must reference ${ref(plugin)}`)
  }
  if (releaseVersion === plugin.version) return bytes
  for (const flow of flows) {
    if (!Array.isArray(flow?.nodes)) continue
    for (const node of flow.nodes) {
      const entry = node?.interactionPlugin
      if (entry?.id === plugin.id && entry.version === plugin.version) entry.version = releaseVersion
    }
  }
  return Buffer.from(`${JSON.stringify(manifest)}\n`)
}

async function stagePlugin(plugin, root, getPublicRoot, runtimes, releaseVersion) {
  const { id, moduleUrl, requires = [] } = plugin
  if (!Array.isArray(requires) || new Set(requires).size !== requires.length
    || requires.some((runtime) => typeof runtime !== 'string')) {
    throw new Error(`Invalid runtime requirements for ${ref(plugin)}`)
  }
  const missing = requires.find((runtime) => !runtimes.has(runtime))
  if (missing) throw new Error(`${ref(plugin)} requires missing runtime ${missing}`)
  const contents = new Map([['plugin.mjs', await readModule(root, moduleUrl)]])
  let authoring
  if (plugin.authoring !== undefined) {
    const preview = previewFiles(plugin.authoring, true)
    authoring = preview.authoring
    const sources = new Map()
    for (const file of preview.files) {
      const assetRoot = file.rooted ? await getPublicRoot() : root
      const source = join(assetRoot, file.path)
      if (sources.get(file.name) === source) continue
      if (sources.has(file.name)) throw new Error(`Conflicting preview paths for ${file.name}`)
      sources.set(file.name, source)
      let bytes = await readAsset(assetRoot, file.path)
      if (file === preview.manifest) {
        const manifest = parseJson(bytes, file.path)
        if (releaseVersion) bytes = pinPreviewVersion(bytes, manifest, plugin, releaseVersion)
      }
      contents.set(file.name, bytes)
    }
    if (authoring.agentGuide !== undefined) {
      contents.set('agent-guide.md', await readAgentGuide(root, authoring.agentGuide))
      authoring = { ...authoring, agentGuide: './agent-guide.md' }
    }
  }
  const files = Object.fromEntries([...contents.keys()].sort().map((name) => [
    name, contents.get(name).toString('base64'),
  ]))
  const archive = JSON.stringify({ schemaVersion: 1, files })
  if (contents.size > maxBundleFiles || Buffer.byteLength(archive) > maxUnpackedBundleBytes) {
    throw new Error(`Plugin bundle exceeds the host limits for ${ref(plugin)}`)
  }
  const gzip = gzipSync(archive, { level: 9 })
  if (gzip.length > maxBundleBytes) throw new Error(`Compressed bundle exceeds the host size limit for ${ref(plugin)}`)
  const entry = { id, version: releaseVersion ?? plugin.version, hostApi: 1, sha256: hash(gzip) }
  if (requires.length) entry.requires = Object.fromEntries([...requires].sort().map((id) => [id, runtimes.get(id).version]))
  if (authoring) entry.authoring = authoring
  return { entry, tag: tag(entry), files: { 'plugin.json.gz': gzip } }
}

async function writeOutput(output, catalog, releases) {
  await mkdir(dirname(output), { recursive: true })
  await mkdir(output)
  try {
    for (const release of releases) {
      const directory = join(output, 'releases', release.tag)
      await mkdir(directory, { recursive: true })
      for (const [filename, bytes] of Object.entries(release.files)) {
        await writeFile(join(directory, filename), bytes)
      }
    }
    await writeFile(join(output, 'catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`)
  } catch (error) {
    await rm(output, { recursive: true, force: true })
    throw error
  }
}

export async function readPlayerCatalog(path) {
  const input = await readJson(path)
  if (input?.schemaVersion !== 1 || !Array.isArray(input.plugins)
    || (input.runtimes !== undefined && !isRecord(input.runtimes))) {
    throw new Error('Expected a schemaVersion 1 bundled player catalog')
  }
  indexEntries('plugin', input.plugins)
  return input
}

export async function preparePublication({ input, assetRoot, publicRoot, base, output, releaseVersion }) {
  const root = await realpath(assetRoot)
  const getPublicRoot = () => realpath(publicRoot)
  const pins = await pinnedRuntimeVersions()
  validateRegistry(base, pins)
  if (releaseVersion !== undefined && (input.plugins.length !== 1 || !isPluginVersion(releaseVersion))) {
    throw new Error('Expected one plugin and a valid release version')
  }
  const runtimeInputs = Object.entries(input.runtimes ?? {}).map(([id, runtime]) => ({ ...runtime, id }))
  indexEntries('runtime', runtimeInputs)
  const runtimes = await Promise.all(runtimeInputs.map((runtime) => stageRuntime(runtime, root, pins)))
  const runtimesById = new Map([
    ...base.runtimes.filter((runtime) => runtime.version === pins[runtime.id]).map((runtime) => [runtime.id, runtime]),
    ...runtimes.map(({ entry }) => [entry.id, entry]),
  ])
  const plugins = await Promise.all(input.plugins.map((plugin) =>
    stagePlugin(plugin, root, getPublicRoot, runtimesById, releaseVersion)))
  const catalog = {
    schemaVersion: 1,
    plugins: mergeEntries('plugin', base.plugins, plugins.map(({ entry }) => entry)),
    runtimes: mergeEntries('runtime', base.runtimes, runtimes.map(({ entry }) => entry)),
  }
  validateRegistry(catalog, pins)
  await writeOutput(output, catalog, [...runtimes, ...plugins])
}

async function main() {
  const { values } = parseArgs({ options: {
    out: { type: 'string' },
    catalog: { type: 'string' },
    root: { type: 'string' },
    'public-root': { type: 'string' },
    'base-catalog': { type: 'string' },
    help: { type: 'boolean' },
  } })
  const usage = 'Usage: node scripts/prepare-wrangler-plugin-publication.mjs --out <new-directory> '
    + '(--catalog <player-catalog.json> | --root <asset-root>) [--public-root <thumbnail-root>] '
    + '[--base-catalog <registry-catalog.json>]'
  if (values.help) return console.log(usage)
  if (!values.out || (!values.root && !values.catalog)) throw new Error(usage)

  const catalogPath = resolve(values.catalog ?? join(values.root, 'catalog.json'))
  const assetRoot = values.root ?? dirname(catalogPath)
  const publicRoot = values['public-root'] ?? assetRoot
  const base = values['base-catalog']
    ? await readJson(resolve(values['base-catalog']))
    : { schemaVersion: 1, plugins: [], runtimes: [] }
  const input = await readPlayerCatalog(catalogPath)
  const output = resolve(values.out)
  await preparePublication({ input, assetRoot, publicRoot, base, output })
  console.log(output)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    await main()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
