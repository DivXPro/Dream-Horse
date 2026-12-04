import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { hash, mergeRegistry, pinnedRuntimeVersions, readJson, tag, validateRegistry } from './prepare-wrangler-plugin-publication.mjs'

export const officialRepo = 'DivXPro/Dream-Horse-Plugins'
const branch = 'main'
const repository = `repos/${officialRepo}`
const catalogEndpoint = `${repository}/contents/catalog.json`
const emptyCatalog = { schemaVersion: 1, plugins: [], runtimes: [] }

function gh(args, { input, allow404 = false } = {}) {
  const result = spawnSync('gh', args, { input, maxBuffer: 64 * 1024 * 1024 })
  if (result.error) throw result.error
  if (result.status === 0) return result.stdout
  const details = result.stderr.toString('utf8').trim()
  if (allow404 && /\bHTTP 404\b/.test(details)) return undefined
  throw new Error(details || `gh ${args[0]} exited with code ${result.status}`)
}

function api(endpoint, { input, allow404 } = {}) {
  const method = input === undefined ? [] : ['--method', 'PUT', '--input', '-']
  const bytes = gh(['api', '--hostname', 'github.com', ...method, endpoint], { input, allow404 })
  return bytes === undefined ? undefined : JSON.parse(bytes)
}

function readRemoteCatalog(endpoint, ref, allow404 = false) {
  const response = api(`${endpoint}?ref=${encodeURIComponent(ref)}`, { allow404 })
  if (!response) return { catalog: emptyCatalog }
  if (response.type !== 'file' || response.encoding !== 'base64' || !/^[a-f0-9]{40}$/.test(response.sha)) {
    throw new Error(`Expected a GitHub Contents file with a blob SHA at ${endpoint}`)
  }
  const text = Buffer.from(response.content, 'base64').toString('utf8')
  return { catalog: JSON.parse(text), sha: response.sha, text }
}

export function readOfficialCatalog() {
  return readRemoteCatalog(catalogEndpoint, branch, true).catalog
}

function expectedReleases({ runtimes, plugins }) {
  return [
    ...runtimes.map((entry) => ({
      tag: tag(entry, 'runtime-'),
      asset: 'runtime.mjs',
      sha256: entry.sha256,
      notice: entry.id === 'three' ? 'LICENSE.txt' : 'NOTICE.txt',
    })),
    ...plugins.map((entry) => ({ tag: tag(entry), asset: 'plugin.json.gz', sha256: entry.sha256 })),
  ]
}

function checkHash(bytes, sha256, label) {
  const actual = hash(bytes)
  if (actual !== sha256) throw new Error(`${label} has SHA-256 ${actual}, expected ${sha256}`)
}

function checkNotice(bytes, name, label) {
  const text = bytes.toString('utf8')
  const valid = name === 'LICENSE.txt'
    ? text.includes('MIT License') && text.includes('three.js authors') && text.includes('Permission is hereby granted')
    : text.includes('GreenSock') && text.includes('Copyright') && text.includes('gsap.com/standard-license')
  if (!valid) throw new Error(`Missing license notice in ${label}`)
}

async function readPreparedRelease(output, release) {
  const directory = join(output, 'releases', release.tag)
  const payload = join(directory, release.asset)
  let bytes
  try {
    bytes = await readFile(payload)
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
  checkHash(bytes, release.sha256, payload)
  const files = { [release.asset]: bytes }
  let noticeSha256
  if (release.notice) {
    const path = join(directory, release.notice)
    const notice = await readFile(path)
    checkNotice(notice, release.notice, path)
    noticeSha256 = hash(notice)
    files[release.notice] = notice
  }
  return { files, noticeSha256 }
}

async function createRelease(repo, release) {
  const directory = await mkdtemp(join(tmpdir(), 'wrangler-plugin-publish-'))
  try {
    const paths = await Promise.all(Object.entries(release.local.files).map(async ([name, bytes]) => {
      const path = join(directory, name)
      await writeFile(path, bytes)
      return path
    }))
    gh(['release', 'create', release.tag, '--repo', `github.com/${repo}`, '--target', branch,
      '--latest=false', '--title', release.tag, '--notes', `Wrangler registry release ${release.tag}.`, ...paths])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

function verifyRelease(repo, release, remote, local) {
  if (remote.draft !== false || remote.immutable !== true || remote.tag_name !== release.tag) {
    throw new Error(`Expected a published immutable Release for ${release.tag}`)
  }
  const names = [release.asset, ...(release.notice ? [release.notice] : [])]
  if (remote.assets.length !== names.length || names.some((name) => !remote.assets.some((asset) => asset.name === name))) {
    throw new Error(`${release.tag} must have exactly ${names.join(', ')}`)
  }
  for (const name of names) {
    const bytes = gh(['release', 'download', release.tag, '--repo', `github.com/${repo}`,
      '--pattern', name, '--output', '-'])
    const label = `${release.tag}/${name}`
    if (name === release.asset) checkHash(bytes, release.sha256, label)
    else {
      checkNotice(bytes, name, label)
      const remoteDigest = remote.assets.find((asset) => asset.name === name).digest
      const expected = local?.noticeSha256 ?? remoteDigest?.match(/^sha256:([a-f0-9]{64})$/)?.[1]
      if (!expected) throw new Error(`No SHA-256 available to verify ${label}`)
      checkHash(bytes, expected, label)
    }
  }
  console.log(`Verified ${release.tag}`)
}

export async function publishRegistry(output, { publish = false } = {}) {
  const pins = await pinnedRuntimeVersions()
  const prepared = await readJson(join(output, 'catalog.json'))
  validateRegistry(prepared, pins)
  const releases = await Promise.all(expectedReleases(prepared).map(async (release) => ({
    ...release, local: await readPreparedRelease(output, release),
  })))
  const remoteRepo = api(repository)
  if (remoteRepo.full_name?.toLowerCase() !== officialRepo.toLowerCase()
    || remoteRepo.private !== false || remoteRepo.default_branch !== branch) {
    throw new Error(`Expected public repository ${officialRepo} with default branch ${branch}`)
  }
  if (!api(`${repository}/immutable-releases`, { allow404: true })?.enabled) {
    throw new Error(`Could not confirm immutable releases are enabled for ${officialRepo}`)
  }

  const current = readRemoteCatalog(catalogEndpoint, branch, true)
  const next = mergeRegistry(current.catalog, prepared, pins)
  const releaseEndpoint = (release) => `${repository}/releases/tags/${release.tag}`
  const missing = []
  for (const release of releases) {
    const remote = api(releaseEndpoint(release), { allow404: true })
    if (remote) verifyRelease(officialRepo, release, remote, release.local)
    else {
      if (!release.local) throw new Error(`Missing ${release.tag} both locally and on GitHub`)
      missing.push(release)
    }
  }
  const catalogChanged = JSON.stringify(next) !== JSON.stringify(current.catalog) || !current.sha
  if (!publish) {
    for (const release of missing) {
      console.log(`Would create ${release.tag}: ${Object.keys(release.local.files).join(', ')}`)
    }
    console.log(catalogChanged ? `Would update ${officialRepo}:${branch}/catalog.json` : 'Catalog already current')
    return
  }

  for (const release of missing) {
    await createRelease(officialRepo, release)
    verifyRelease(officialRepo, release, api(releaseEndpoint(release)), release.local)
  }
  if (!catalogChanged) return console.log('Catalog already current')

  const text = `${JSON.stringify(next, null, 2)}\n`
  const result = api(catalogEndpoint, { input: JSON.stringify({
    branch,
    message: 'Update Wrangler plugin registry catalog',
    content: Buffer.from(text).toString('base64'),
    ...(current.sha && { sha: current.sha }),
  }) })
  const verified = readRemoteCatalog(catalogEndpoint, result.commit.sha)
  if (verified.text !== text) throw new Error('Catalog readback differed from the submitted content')
  console.log(`Updated ${officialRepo}:${branch}/catalog.json at ${result.commit.sha}`)
}

async function main() {
  const { values } = parseArgs({ options: {
    out: { type: 'string' },
    repo: { type: 'string', default: officialRepo },
    publish: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    help: { type: 'boolean' },
  } })
  const usage = 'Usage: node scripts/publish-wrangler-plugin-registry.mjs --out <prepared-directory> '
    + `[--repo ${officialRepo}] [--dry-run | --publish]`
  if (values.help) return console.log(usage)
  if (!values.out || (values.publish && values['dry-run'])) throw new Error(usage)
  if (values.repo.toLowerCase() !== officialRepo.toLowerCase()) throw new Error(`Expected repository ${officialRepo}`)
  await publishRegistry(resolve(values.out), { publish: values.publish })
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    await main()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
