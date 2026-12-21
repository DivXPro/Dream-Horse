import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { buildWranglerPlugins, pluginSourceAssets } from './build-wrangler-plugins.mjs'
import { isPluginVersion, pinnedRuntimeVersions, preparePublication, readPlayerCatalog, validateRegistry } from './prepare-wrangler-plugin-publication.mjs'
import { officialRepo, publishRegistry, readOfficialCatalog } from './publish-wrangler-plugin-registry.mjs'

const rootDirectory = fileURLToPath(new URL('../', import.meta.url))
const pluginSourceCatalog = join(pluginSourceAssets, 'catalog.json')
const idPattern = /^[a-z][a-z0-9-]{0,63}$/
const bumps = ['major', 'minor', 'patch']

function compareVersions(left, right) {
  const a = left.split('.').map(BigInt)
  const b = right.split('.').map(BigInt)
  const difference = a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
  return difference > 0n ? 1 : -Number(difference < 0n)
}

function latestPlugin(plugins, id) {
  return plugins.filter((plugin) => plugin.id === id)
    .sort((left, right) => compareVersions(right.version, left.version))[0]
}

function chooseVersion(source, current, { version, bump = 'patch' }) {
  if (version !== undefined) return version
  if (!current || compareVersions(source, current) > 0) return source
  const parts = current.split('.').map(BigInt)
  const index = bumps.indexOf(bump)
  return [...parts.slice(0, index), parts[index] + 1n, ...Array(2 - index).fill(0n)].join('.')
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      catalog: { type: 'string' },
      root: { type: 'string' },
      'public-root': { type: 'string' },
      version: { type: 'string' },
      bump: { type: 'string' },
      out: { type: 'string' },
      publish: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean' },
    },
  })
  const usage = 'Usage: pnpm plugins:release <plugin-id> [--bump major|minor|patch | --version x.y.z] '
    + '[--dry-run | --publish] [--out <new-directory>] '
    + '[--catalog <player-catalog.json> [--root <asset-root>] [--public-root <thumbnail-root>]]'
  if (values.help) return console.log(usage)
  if (positionals.length !== 1 || !idPattern.test(positionals[0]) || (values.publish && values['dry-run'])) {
    throw new Error(usage)
  }
  if (values.bump !== undefined && (!bumps.includes(values.bump) || values.version !== undefined)) {
    throw new Error('Use --bump major, minor, or patch, or specify --version')
  }
  if (values.version !== undefined && !isPluginVersion(values.version)) throw new Error('Expected --version x.y.z')
  if (!values.catalog && (values.root !== undefined || values['public-root'] !== undefined)) throw new Error(usage)

  const pluginId = positionals[0]
  const catalogPath = resolve(values.catalog ?? pluginSourceCatalog)
  const sourceCatalog = await readPlayerCatalog(catalogPath)
  const source = latestPlugin(sourceCatalog.plugins, pluginId)
  if (!source) throw new Error(`Plugin ${pluginId} is not in ${catalogPath}`)

  const pins = await pinnedRuntimeVersions()
  const remote = readOfficialCatalog()
  validateRegistry(remote, pins)
  const current = latestPlugin(remote.plugins, pluginId)?.version
  const version = chooseVersion(source.version, current, values)
  if (!isPluginVersion(version)) throw new Error(`Computed release version is out of range: ${version}`)
  console.log(`${pluginId}: ${current ?? 'unreleased'} -> ${version} (source ${source.version})`)

  const tempRoot = join(rootDirectory, '.tmp')
  await mkdir(tempRoot, { recursive: true })
  const work = await mkdtemp(join(tempRoot, 'plugin-release-'))
  try {
    const assetRoot = values.catalog ? resolve(values.root ?? dirname(catalogPath)) : join(work, 'assets')
    if (!values.catalog) await buildWranglerPlugins(assetRoot)
    const publicRoot = resolve(values['public-root'] ?? assetRoot)
    const requires = source.requires ?? []
    if (!Array.isArray(requires) || requires.some((id) => typeof id !== 'string')) {
      throw new Error(`Invalid runtime requirements for ${pluginId}`)
    }
    const reused = remote.runtimes.filter(({ id, version }) => requires.includes(id) && version === pins[id])
    const runtimes = Object.fromEntries(Object.entries(sourceCatalog.runtimes ?? {}).filter(([id]) =>
      requires.includes(id) && !reused.some((entry) => entry.id === id)))
    const base = { schemaVersion: 1, plugins: [], runtimes: reused }
    const output = values.out ? resolve(values.out) : join(work, 'release')
    await preparePublication({
      input: { plugins: [source], runtimes }, assetRoot, publicRoot, base, output, releaseVersion: version,
    })
    if (values.out) console.log(`Prepared ${output}`)
    await publishRegistry(output, { publish: values.publish })
    if (values.publish) console.log(`https://github.com/${officialRepo}/releases/tag/${pluginId}-v${version}`)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

try {
  await main()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
