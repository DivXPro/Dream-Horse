import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const cli = fileURLToPath(new URL('./prepare-wrangler-plugin-publication.mjs', import.meta.url))
const publisher = fileURLToPath(new URL('./publish-wrangler-plugin-registry.mjs', import.meta.url))
const releaseCli = fileURLToPath(new URL('./release-wrangler-plugin.mjs', import.meta.url))
const pluginSource = 'export default { apiVersion: 1 }\n'
const runtimeSource = '/*! Three.js Authors SPDX-License-Identifier: MIT */\nexport const version = "0.185.1"\n'
const media = Buffer.from([128, 0, 255])
const thumbnail = Buffer.from([255, 8, 7])
const authoring = {
  schemaVersion: 1,
  name: 'Example component',
  thumbnailUrl: '/interaction-thumbnails/example.webp',
  templates: ['choice'],
  paramsSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  uiSchema: { fields: {} },
  defaultConfig: {},
  choiceSlots: [],
  preview: {
    manifestUrl: './samples/example.json',
    startAt: { flowId: 'demo', nodeId: 'start' },
    media: { clip: './samples/example.webm' },
  },
}

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const jsonFrom = (path) => JSON.parse(readFileSync(path, 'utf8'))
const release = (out, tag, asset) => join(out, 'releases', tag, asset)

function write(path, data) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}

function fixture(context) {
  const directory = mkdtempSync(join(tmpdir(), 'plugin-publication-'))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  const root = join(directory, 'input')
  const publicRoot = join(directory, 'public')
  const catalog = join(directory, 'player.json')
  const input = {
    schemaVersion: 1,
    plugins: [{
      id: 'example',
      version: '1.0.0',
      moduleUrl: './example/1.0.0/entry.mjs',
      requires: ['three'],
      authoring: structuredClone(authoring),
    }],
    runtimes: { three: { version: '0.185.1', moduleUrl: './runtimes/three/0.185.1/three.mjs' } },
  }
  const manifest = '{"schemaVersion":2,"entry":{"flowId":"demo","nodeId":"start"}}\n'
  write(join(root, 'example/1.0.0/entry.mjs'), pluginSource)
  write(join(root, 'example/1.0.0/entry.mjs.map'), 'private source map')
  write(join(root, 'samples/example.json'), manifest)
  write(join(root, 'samples/example.webm'), media)
  write(join(root, 'samples/unlisted.webm'), 'unlisted video')
  write(join(root, 'runtimes/three/0.185.1/three.mjs'), runtimeSource)
  write(join(publicRoot, 'interaction-thumbnails/example.webp'), thumbnail)
  return {
    directory, root, input, manifest, catalog, publicRoot,
    run(name, ...args) {
      write(catalog, JSON.stringify(input))
      return spawnSync(process.execPath, [
        cli, '--catalog', catalog, '--root', root, '--public-root', publicRoot,
        '--out', join(directory, name), ...args,
      ], { encoding: 'utf8' })
    },
  }
}

test('packages only declared files and hashes the exact release assets', (context) => {
  const { directory, manifest, run } = fixture(context)
  const result = run('out')
  assert.equal(result.status, 0, result.stderr)

  const out = join(directory, 'out')
  const gzip = readFileSync(release(out, 'example-v1.0.0', 'plugin.json.gz'))
  const runtime = readFileSync(release(out, 'runtime-three-v0.185.1', 'runtime.mjs'))
  assert.deepEqual(JSON.parse(gunzipSync(gzip)), {
    schemaVersion: 1,
    files: {
      'plugin.mjs': Buffer.from(pluginSource).toString('base64'),
      'samples/example.json': Buffer.from(manifest).toString('base64'),
      'samples/example.webm': media.toString('base64'),
      'samples/interaction-thumbnails/example.webp': thumbnail.toString('base64'),
    },
  })
  assert.equal(runtime.toString(), runtimeSource)
  assert.match(readFileSync(release(out, 'runtime-three-v0.185.1', 'LICENSE.txt'), 'utf8'), /The MIT License/)
  assert.deepEqual(jsonFrom(join(out, 'catalog.json')), {
    schemaVersion: 1,
    plugins: [{
      id: 'example',
      version: '1.0.0',
      hostApi: 1,
      sha256: hash(gzip),
      requires: { three: '0.185.1' },
      authoring: {
        ...authoring,
        thumbnailUrl: './samples/interaction-thumbnails/example.webp',
      },
    }],
    runtimes: [{ id: 'three', version: '0.185.1', sha256: hash(runtime) }],
  })
})

test('stages a draw plugin with its supported number of outcomes', (context) => {
  const { directory, input, run } = fixture(context)
  Object.assign(input.plugins[0].authoring, { templates: ['draw'], maxDrawOutcomes: 8 })
  delete input.plugins[0].authoring.choiceSlots

  const result = run('draw')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(jsonFrom(join(directory, 'draw/catalog.json')).plugins[0].authoring.maxDrawOutcomes, 8)

  input.plugins[0].authoring.maxDrawOutcomes = 0
  const invalid = run('invalid-draw')
  assert.notEqual(invalid.status, 0)
  assert.match(invalid.stderr, /maxDrawOutcomes/)
})

test('preserves interaction path groups for path-choice components', (context) => {
  const { directory, input, run } = fixture(context)
  const interactionPaths = [
    { path: 'answer', label: '接听', kind: 'group' },
    { path: 'decline', label: '拒接' },
  ]
  Object.assign(input.plugins[0].authoring, { templates: ['path-choice'], interactionPaths })
  delete input.plugins[0].authoring.choiceSlots

  const result = run('paths')
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(jsonFrom(join(directory, 'paths/catalog.json')).plugins[0].authoring.interactionPaths, interactionPaths)
})

test('includes the configured guide in the immutable release', (context) => {
  const { directory, input, root, run } = fixture(context)
  const guide = '# 组件用法\n\n完成选择后继续。\n'
  input.plugins[0].authoring.agentGuide = './example/1.0.0/guide.md'
  write(join(root, 'example/1.0.0/guide.md'), guide)
  const result = run('with-guide')
  assert.equal(result.status, 0, result.stderr)

  const out = join(directory, 'with-guide')
  const gzip = readFileSync(release(out, 'example-v1.0.0', 'plugin.json.gz'))
  const [entry] = jsonFrom(join(out, 'catalog.json')).plugins
  assert.equal(entry.authoring.agentGuide, './agent-guide.md')
  assert.equal(entry.sha256, hash(gzip))
  assert.equal(JSON.parse(gunzipSync(gzip)).files['agent-guide.md'], Buffer.from(guide).toString('base64'))
})

test('rejects missing, invalid, oversized, and non-local guide files', (context) => {
  const { input, root, run } = fixture(context)
  const plugin = input.plugins[0]
  for (const [name, url, content] of [
    ['missing', './samples/missing.md'],
    ['not-markdown', './samples/example.webm'],
    ['outside', './samples/../guide.md'],
    ['external', 'https://example.test/guide.md'],
    ['empty', './samples/empty.md', ' \n '],
    ['invalid-utf8', './samples/invalid.md', Buffer.from([0xff])],
    ['oversized', './samples/large.md', 'a'.repeat(64 * 1024 + 1)],
  ]) {
    plugin.authoring.agentGuide = url
    if (content !== undefined) write(join(root, url), content)
    const result = run(name)
    assert.notEqual(result.status, 0, name)
    assert.match(result.stderr, /agentGuide/)
  }
})

test('rejects a guide symlink even when the target is in the asset root', { skip: process.platform === 'win32' }, (context) => {
  const { input, root, run } = fixture(context)
  write(join(root, 'samples/actual.md'), '# Guide')
  symlinkSync('actual.md', join(root, 'samples/linked.md'))
  input.plugins[0].authoring.agentGuide = './samples/linked.md'
  const result = run('linked')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /agentGuide.*regular file/)
})

test('rebuilding produces identical artifacts and leaves an existing output intact', (context) => {
  const { directory, run } = fixture(context)
  for (const name of ['first', 'second']) {
    const result = run(name)
    assert.equal(result.status, 0, result.stderr)
  }
  const plugin = (name) => readFileSync(release(join(directory, name), 'example-v1.0.0', 'plugin.json.gz'))
  assert.deepEqual(plugin('first'), plugin('second'))
  assert.deepEqual(readFileSync(join(directory, 'first/catalog.json')), readFileSync(join(directory, 'second/catalog.json')))

  const result = run('first')
  assert.notEqual(result.status, 0)
  assert.deepEqual(plugin('first'), plugin('second'))
})

test('merges a new ID from a separate player catalog and assets root', (context) => {
  const original = fixture(context)
  const added = fixture(context)
  const seed = original.run('seed')
  assert.equal(seed.status, 0, seed.stderr)
  added.input.plugins[0].id = 'new-component'
  delete added.input.runtimes

  const base = join(original.directory, 'seed/catalog.json')
  const result = added.run('add', '--base-catalog', base)
  assert.equal(result.status, 0, result.stderr)
  const out = join(added.directory, 'add')
  const catalog = jsonFrom(join(out, 'catalog.json'))
  assert.deepEqual(catalog.plugins.slice(0, 1), jsonFrom(base).plugins)
  assert.equal(catalog.plugins[1].id, 'new-component')
  assert.deepEqual(catalog.plugins[1].requires, { three: '0.185.1' })
  assert.deepEqual(catalog.runtimes, jsonFrom(base).runtimes)
  assert.deepEqual(readdirSync(join(out, 'releases')), ['new-component-v1.0.0'])
})

test('an identical repeat stages the same assets against the current catalog', (context) => {
  const { directory, run } = fixture(context)
  const seed = run('seed')
  assert.equal(seed.status, 0, seed.stderr)
  const base = join(directory, 'seed/catalog.json')
  const result = run('repeat', '--base-catalog', base)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(readFileSync(join(directory, 'repeat/catalog.json')), readFileSync(base))
  assert.deepEqual(
    readFileSync(release(join(directory, 'repeat'), 'example-v1.0.0', 'plugin.json.gz')),
    readFileSync(release(join(directory, 'seed'), 'example-v1.0.0', 'plugin.json.gz')),
  )
})

for (const [description, change, key] of [
  ['plugin bytes', ({ root }) => write(join(root, 'samples/example.webm'), 'different sample'), 'example@1.0.0'],
  ['authoring metadata', ({ input }) => { input.plugins[0].authoring.name = 'Renamed' }, 'example@1.0.0'],
  ['runtime bytes', ({ root }) => write(join(root, 'runtimes/three/0.185.1/three.mjs'), `${runtimeSource}\n`), 'three@0.185.1'],
]) {
  test(`rejects changed ${description} for an existing version`, (context) => {
    const setup = fixture(context)
    const seed = setup.run('seed')
    assert.equal(seed.status, 0, seed.stderr)
    change(setup)

    const result = setup.run('collision', '--base-catalog', join(setup.directory, 'seed/catalog.json'))
    assert.notEqual(result.status, 0)
    assert.ok(result.stderr.includes(key), result.stderr)
    assert.equal(existsSync(join(setup.directory, 'collision')), false)
  })
}

test('rejects a plugin whose pinned runtime is absent from both catalogs', (context) => {
  const { directory, input, run } = fixture(context)
  delete input.runtimes
  const result = run('out')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /missing runtime three/)
  assert.equal(existsSync(join(directory, 'out')), false)
})

for (const url of ['../outside.webm', './samples/%2e%2e/outside.webm', 'https://example.com/clip.webm', './samples/example.mjs']) {
  test(`rejects unsupported preview asset ${url}`, (context) => {
    const { directory, input, run } = fixture(context)
    input.plugins[0].authoring.preview.media.clip = url
    const result = run('out')
    assert.notEqual(result.status, 0)
    assert.ok(result.stderr.includes(url), result.stderr)
    assert.equal(existsSync(join(directory, 'out')), false)
  })
}

test('rejects a declared asset symlink that leaves the supplied root', { skip: process.platform === 'win32' }, (context) => {
  const { directory, input, root, run } = fixture(context)
  write(join(directory, 'outside.webm'), 'private bytes')
  symlinkSync(join(directory, 'outside.webm'), join(root, 'samples/linked.webm'))
  input.plugins[0].authoring.preview.media.clip = './samples/linked.webm'
  const result = run('out')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /samples\/linked\.webm/)
  assert.equal(existsSync(join(directory, 'out')), false)
})

test('rejects a module containing a source map reference', (context) => {
  const { directory, root, run } = fixture(context)
  write(join(root, 'example/1.0.0/entry.mjs'), `${pluginSource}//# sourceMappingURL=data:application/json;base64,cHJpdmF0ZQ==\n`)
  const result = run('out')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /source map/)
  assert.equal(existsSync(join(directory, 'out')), false)
})

test('requires the GSAP core and CSSPlugin notices and keeps the original runtime bytes', (context) => {
  const { directory, input, root, run } = fixture(context)
  input.plugins[0].requires = ['gsap']
  input.runtimes = { gsap: { version: '3.15.1', moduleUrl: './gsap.mjs' } }
  const core = '/*! GSAP 3.15.1, Copyright GreenSock, https://gsap.com/standard-license */'
  const css = '/*! CSSPlugin 3.15.1, Copyright GreenSock, https://gsap.com/standard-license */'
  const source = 'export const version = "3.15.1"\n'
  write(join(root, 'gsap.mjs'), `${core}\n${source}`)
  const stripped = run('stripped')
  assert.notEqual(stripped.status, 0)
  assert.match(stripped.stderr, /Missing bundled GSAP copyright/)
  assert.equal(existsSync(join(directory, 'stripped')), false)

  write(join(root, 'gsap.mjs'), `${core}\n${css}\n${source}`)
  const result = run('out')
  assert.equal(result.status, 0, result.stderr)
  const out = join(directory, 'out')
  const runtime = readFileSync(release(out, 'runtime-gsap-v3.15.1', 'runtime.mjs'), 'utf8')
  assert.equal(runtime, `${core}\n${css}\n${source}`)
  assert.equal(readFileSync(release(out, 'runtime-gsap-v3.15.1', 'NOTICE.txt'), 'utf8'), `${core}\n\n${css}\n`)
})

function fakeGitHub(directory) {
  const bin = join(directory, 'bin')
  mkdirSync(bin)
  const stateFile = join(directory, 'remote.json')
  const previousSha = 'a'.repeat(40)
  const initial = Buffer.from(JSON.stringify({ schemaVersion: 1, plugins: [], runtimes: [] })).toString('base64')
  writeFileSync(stateFile, JSON.stringify({ sha: previousSha, content: initial, releases: {}, calls: [] }))
  const gh = join(bin, 'gh')
  writeFileSync(gh, `#!${process.execPath}
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { basename } = require('node:path')
const stateFile = process.env.WRANGLER_TEST_GH_STATE
const state = JSON.parse(fs.readFileSync(stateFile))
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state))
const json = (value) => console.log(JSON.stringify(value))
const fail = (message) => { console.error(message); process.exit(1) }
const args = process.argv.slice(2)
const repo = 'DivXPro/Dream-Horse-Plugins'
const endpoint = args.at(-1)
if (args[0] === 'api' && args[2] === 'github.com') {
  if (endpoint === 'repos/' + repo) json({ full_name: repo, private: false, default_branch: 'main' })
  else if (endpoint.endsWith('/immutable-releases')) json({ enabled: true })
  else if (endpoint.includes('/releases/tags/')) {
    const tag = endpoint.split('/').at(-1)
    const assets = state.releases[tag]
    if (!assets) fail('gh: Not Found (HTTP 404)')
    json({ draft: false, immutable: true, tag_name: tag, assets: Object.entries(assets).map(([name, content]) => ({
      name, digest: 'sha256:' + createHash('sha256').update(Buffer.from(content, 'base64')).digest('hex'),
    })) })
  } else if (endpoint.endsWith('/contents/catalog.json') && args.includes('PUT')) {
    const update = JSON.parse(fs.readFileSync(0))
    if (update.branch !== 'main' || update.sha !== state.sha || state.rejectUpdate) fail('gh: Conflict (HTTP 409)')
    state.calls.push(['put', update.sha])
    state.sha = createHash('sha1').update(update.content).digest('hex')
    state.content = update.content
    save()
    json({ commit: { sha: 'b'.repeat(40) } })
  } else if (endpoint.includes('/contents/catalog.json?ref=')) {
    json({ type: 'file', encoding: 'base64', sha: state.sha, content: state.content })
  } else fail('Unexpected API command ' + args.join(' '))
} else if (args[0] === 'release' && args[4] === 'github.com/' + repo) {
  const tag = args[2]
  if (args[1] === 'create') {
    if (state.releases[tag]) fail('Release already exists')
    const paths = args.slice(args.indexOf('--notes') + 2)
    state.releases[tag] = Object.fromEntries(paths.map((path) => [basename(path), fs.readFileSync(path).toString('base64')]))
    state.calls.push(['create', tag])
    save()
  } else if (args[1] === 'download') {
    const asset = args[args.indexOf('--pattern') + 1]
    const content = state.releases[tag]?.[asset]
    if (!content) fail('Missing release asset')
    state.calls.push(['download', tag, asset])
    save()
    process.stdout.write(Buffer.from(content, 'base64'))
  }
} else fail('Unexpected command ' + args.join(' '))
`)
  chmodSync(gh, 0o755)
  return {
    stateFile, previousSha,
    runCli: (args) => spawnSync(process.execPath, args, {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, WRANGLER_TEST_GH_STATE: stateFile },
    }),
  }
}

test('publisher verifies existing and newly uploaded bytes before its conditional catalog update', {
  skip: process.platform === 'win32',
}, (context) => {
  const { directory, input, run } = fixture(context)
  const prepared = run('seed')
  assert.equal(prepared.status, 0, prepared.stderr)
  input.plugins[0].id = 'added-plugin'
  delete input.runtimes
  const addon = run('addon', '--base-catalog', join(directory, 'seed/catalog.json'))
  assert.equal(addon.status, 0, addon.stderr)

  const { stateFile, previousSha, runCli } = fakeGitHub(directory)
  const publish = (name, ...flags) => runCli([publisher, '--out', join(directory, name), ...flags])

  const dryRun = publish('seed')
  assert.equal(dryRun.status, 0, dryRun.stderr)
  assert.match(dryRun.stdout, /Would create example-v1\.0\.0: plugin\.json\.gz/)
  assert.match(dryRun.stdout, /Would create runtime-three-v0\.185\.1: runtime\.mjs, LICENSE\.txt/)
  assert.deepEqual(jsonFrom(stateFile).calls, [])

  const first = publish('seed', '--publish')
  assert.equal(first.status, 0, first.stderr)
  const seedState = jsonFrom(stateFile)
  assert.deepEqual(seedState.calls, [
    ['create', 'runtime-three-v0.185.1'],
    ['download', 'runtime-three-v0.185.1', 'runtime.mjs'],
    ['download', 'runtime-three-v0.185.1', 'LICENSE.txt'],
    ['create', 'example-v1.0.0'],
    ['download', 'example-v1.0.0', 'plugin.json.gz'],
    ['put', previousSha],
  ])

  writeFileSync(stateFile, JSON.stringify({ ...seedState, rejectUpdate: true }))
  const conflict = publish('addon', '--publish')
  assert.notEqual(conflict.status, 0)
  assert.match(conflict.stderr, /409/)
  const interrupted = jsonFrom(stateFile)
  assert.equal(interrupted.content, seedState.content)
  assert.ok(interrupted.releases['added-plugin-v1.0.0'])

  writeFileSync(stateFile, JSON.stringify({ ...interrupted, rejectUpdate: false }))
  const resumed = publish('addon', '--publish')
  assert.equal(resumed.status, 0, resumed.stderr)
  const updated = jsonFrom(stateFile)
  assert.deepEqual(updated.calls.slice(interrupted.calls.length), [
    ['download', 'runtime-three-v0.185.1', 'runtime.mjs'],
    ['download', 'runtime-three-v0.185.1', 'LICENSE.txt'],
    ['download', 'example-v1.0.0', 'plugin.json.gz'],
    ['download', 'added-plugin-v1.0.0', 'plugin.json.gz'],
    ['put', seedState.sha],
  ])
  assert.deepEqual(JSON.parse(Buffer.from(updated.content, 'base64')), jsonFrom(join(directory, 'addon/catalog.json')))

  updated.releases['added-plugin-v1.0.0']['plugin.json.gz'] = Buffer.from('wrong upload').toString('base64')
  writeFileSync(stateFile, JSON.stringify(updated))
  const corrupt = publish('addon', '--publish')
  assert.notEqual(corrupt.status, 0)
  assert.match(corrupt.stderr, /added-plugin-v1\.0\.0\/plugin\.json\.gz has SHA-256/)
  assert.equal(jsonFrom(stateFile).sha, updated.sha)
})

test('one-command release bumps the GitHub version, pins preview references, and publishes only the selected plugin', {
  skip: process.platform === 'win32',
}, (context) => {
  const { directory, root, publicRoot, catalog, input } = fixture(context)
  const { stateFile, runCli } = fakeGitHub(directory)
  const remoteCatalog = () => JSON.parse(Buffer.from(jsonFrom(stateFile).content, 'base64'))
  const source = {
    schemaVersion: 2,
    flows: [{ id: 'demo', nodes: [
      { id: 'start', interactionPlugin: { id: 'example', version: '1.0.0', config: {} } },
      { id: 'other', interactionPlugin: { id: 'other-plugin', version: '1.0.0', config: {} } },
    ] }],
  }
  write(join(root, 'samples/example.json'), JSON.stringify(source))
  input.plugins.push({ id: 'other-plugin', version: '1.0.0', moduleUrl: './absent.mjs' })
  write(catalog, JSON.stringify(input))
  let attempt = 0
  const run = (...flags) => runCli([releaseCli, 'example', '--catalog', catalog, '--root', root,
    '--public-root', publicRoot, '--out', join(directory, `release-${++attempt}`), ...flags])

  const dryRun = run()
  assert.equal(dryRun.status, 0, dryRun.stderr)
  assert.match(dryRun.stdout, /Would create example-v1\.0\.0/)
  assert.deepEqual(jsonFrom(stateFile).calls, [])

  const first = run('--publish')
  assert.equal(first.status, 0, first.stderr)
  const original = remoteCatalog().plugins[0]
  assert.equal(original.version, '1.0.0')
  const updatedModule = `${pluginSource}export const changed = true\n`
  write(join(root, 'example/1.0.0/entry.mjs'), updatedModule)
  const second = run('--bump', 'minor', '--publish')
  assert.equal(second.status, 0, second.stderr)
  assert.match(second.stdout, /Verified example-v1\.1\.0/)
  assert.deepEqual(remoteCatalog().plugins.map(({ id, version }) => [id, version]),
    [['example', '1.0.0'], ['example', '1.1.0']])
  assert.deepEqual(remoteCatalog().plugins[0], original)
  const state = jsonFrom(stateFile)
  const gzip = Buffer.from(state.releases['example-v1.1.0']['plugin.json.gz'], 'base64')
  const { files } = JSON.parse(gunzipSync(gzip))
  assert.equal(Buffer.from(files['plugin.mjs'], 'base64').toString(), updatedModule)
  const preview = JSON.parse(Buffer.from(files['samples/example.json'], 'base64'))
  assert.deepEqual(preview.flows[0].nodes.map(({ interactionPlugin }) => interactionPlugin.version), ['1.1.0', '1.0.0'])
  assert.deepEqual(jsonFrom(join(root, 'samples/example.json')), source)
  assert.deepEqual(jsonFrom(catalog), input)
  assert.equal(state.calls.filter(([command, tag]) => command === 'create' && tag.startsWith('runtime-')).length, 1)

  const retry = run('--version', '1.1.0', '--publish')
  assert.equal(retry.status, 0, retry.stderr)
  assert.match(retry.stdout, /Catalog already current/)
  assert.equal(remoteCatalog().plugins.length, 2)

  const patch = run('--dry-run')
  assert.equal(patch.status, 0, patch.stderr)
  assert.match(patch.stdout, /Would create example-v1\.1\.1/)

  const beforeFailure = jsonFrom(stateFile)
  source.flows[0].nodes[0].interactionPlugin.version = '0.9.0'
  write(join(root, 'samples/example.json'), JSON.stringify(source))
  const invalidPreview = run('--publish')
  assert.notEqual(invalidPreview.status, 0)
  assert.match(invalidPreview.stderr, /Preview entry must reference example@1\.0\.0/)
  assert.deepEqual(jsonFrom(stateFile), beforeFailure)
})
