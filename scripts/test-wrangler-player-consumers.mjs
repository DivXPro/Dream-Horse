import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const root = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)
const packages = join(root, 'packages')
const fixture = join(packages, 'wrangler', 'test', 'consumer-fixture')
const workshopAssets = join(root, 'apps', 'web', 'interaction-assets')
const target = process.argv.find((argument) => argument.startsWith('--target='))?.slice(9)
if (target && target !== 'authoring' && target !== 'consumer') throw new Error(`Unknown acceptance target: ${target}`)
const offline = process.argv.includes('--offline')
const platformPackages = [
  ['wrangler', '@dreamloom/wrangler'],
  ['wrangler-plugin-sdk', '@dreamloom/wrangler-plugin-sdk'],
  ['wrangler-player', '@dreamloom/wrangler-player'],
  ['wrangler-plugin-runtimes', '@dreamloom/wrangler-plugin-runtimes'],
  ['wrangler-plugin-incoming-call', '@dreamloom/wrangler-plugin-incoming-call'],
  ['wrangler-plugin-incoming-call-3d', '@dreamloom/wrangler-plugin-incoming-call-3d'],
]
const runtimePath = '/runtimes/gsap/3.15.1/gsap.mjs'
const threePath = '/runtimes/three/0.185.1/three.mjs'
const incomingPath = '/incoming-call/1.0.0/plugin.mjs'
const nextIncomingPath = '/incoming-call/1.0.1/plugin.mjs'
const handsetPath = '/incoming-call-3d/1.0.0/phone.mjs'
const workshopHandsetPath = '/incoming-call-3d/1.1.0/phone.mjs'
const pathHandsetPath = '/incoming-call-3d/1.2.0/phone.mjs'
const sourcePath = '/api/interaction-plugins/incoming-call-blob/1.0.0/source'
const workshopSourcePath = '/api/interaction-plugins/incoming-call-3d/1.1.0/source'
const pathHandsetSourcePath = '/api/interaction-plugins/incoming-call-3d/1.2.0/source'
const sourcePaths = new Set([sourcePath, workshopSourcePath, pathHandsetSourcePath])
const corepack = process.platform === 'win32' ? 'corepack.cmd' : 'corepack'
const rootManifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const packageManager = rootManifest.packageManager
if (!packageManager?.startsWith('pnpm@')) throw new Error('The repository must pin pnpm through packageManager.')
const temp = process.env.DREAMLOOM_TEMP_ROOT || join(root, '.tmp')
mkdirSync(temp, { recursive: true })
const workspace = mkdtempSync(join(temp, 'wrangler-consumers-'))

function pnpmSync(args) {
  return execFileSync(corepack, ['pnpm', ...args], {
    cwd: root,
    encoding: 'utf8',
    shell: corepack.endsWith('.cmd'),
  }).trim()
}

function pnpmRun(args, options) {
  return run(corepack, ['pnpm', ...args], options)
}

function run(command, args, { cwd = root, env = process.env } = {}) {
  console.log(`\n${command} ${args.join(' ')}`)
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: 'inherit', shell: command.endsWith('.cmd') })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code === 0) resolve()
      else reject(new Error(`${command} exited with ${signal ?? code}`))
    })
  })
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function evidence(name, buffer) {
  console.log(`${name}: SHA-256 ${sha256(buffer)}, ${buffer.length} bytes, gzip ${gzipSync(buffer).length} bytes`)
}

function assertIsolatedRuntimes() {
  for (const name of [
    'wrangler-player',
    'wrangler-plugin-incoming-call',
    'wrangler-plugin-incoming-call-3d',
    'wrangler-plugin-runtimes',
  ]) {
    const metadata = JSON.parse(readFileSync(join(packages, name, 'dist', 'metafile-esm.json'), 'utf8'))
    for (const [output, { inputs, imports }] of Object.entries(metadata.outputs)) {
      for (const runtime of ['gsap', 'three']) {
        const bundled = Object.keys(inputs).some((path) => path.split(/[/\\]/)
          .some((part) => part === runtime || part.startsWith(`${runtime}@`)))
        const external = imports.some(({ path }) => path === runtime || path.startsWith(`${runtime}/`)
          || path.endsWith(`/${runtime}.mjs`))
        const expected = name === 'wrangler-plugin-runtimes' && output.endsWith(`/${runtime}.mjs`)
        if (bundled !== expected || external) throw new Error(`Unexpected ${runtime} dependency in ${name}/${output}`)
      }
    }
    console.log(`${name}: GSAP and Three.js bundle isolation verified`)
  }
}

function pluginFiles() {
  const incoming = readFileSync(join(packages, 'wrangler-plugin-incoming-call', 'dist', 'plugin.mjs'))
  const handset = readFileSync(join(packages, 'wrangler-plugin-incoming-call-3d', 'dist', 'phone.mjs'))
  const workshopHandset = readFileSync(join(packages, 'wrangler-plugin-incoming-call-3d', 'dist', 'phone-v1.1.mjs'))
  const pathHandset = readFileSync(join(packages, 'wrangler-plugin-incoming-call-3d', 'dist', 'phone-v1.2.mjs'))
  const workshopEntries = JSON.parse(readFileSync(join(workshopAssets, 'catalog.json'), 'utf8')).plugins
    .filter(({ id, authoring }) => id === 'incoming-call-3d' && authoring)
  if (workshopEntries.length < 2) throw new Error('The 3D workshop components are missing from the plugin source catalog.')
  const gsap = readFileSync(join(packages, 'wrangler-plugin-runtimes', 'dist', 'gsap.mjs'))
  const three = readFileSync(join(packages, 'wrangler-plugin-runtimes', 'dist', 'three.mjs'))
  const next = Buffer.concat([incoming, Buffer.from('\nexport const release = "1.0.1";\n')])
  const catalog = {
    schemaVersion: 1,
    runtimes: {
      gsap: { version: '3.15.1', moduleUrl: `.${runtimePath}` },
      three: { version: '0.185.1', moduleUrl: `.${threePath}` },
    },
    plugins: [
      { id: 'incoming-call', version: '1.0.0', moduleUrl: `.${incomingPath}`, requires: ['gsap'] },
      { id: 'incoming-call', version: '1.0.1', moduleUrl: `.${nextIncomingPath}`, requires: ['gsap'] },
      { id: 'incoming-call-blob', version: '1.0.0', sourceUrl: sourcePath, requires: ['gsap'] },
      { id: 'incoming-call-3d', version: '1.0.0', moduleUrl: `.${handsetPath}`, requires: ['three'] },
      ...workshopEntries,
    ],
  }
  evidence('incoming-call 1.0.0', incoming)
  evidence('incoming-call 1.0.1 (release fixture)', next)
  evidence('incoming-call-3d 1.0.0', handset)
  evidence('incoming-call-3d 1.1.0', workshopHandset)
  evidence('incoming-call-3d 1.2.0', pathHandset)
  evidence('GSAP 3.15.1', gsap)
  evidence('Three.js 0.185.1', three)
  return new Map([
    ['/catalog.json', Buffer.from(JSON.stringify(catalog))],
    [incomingPath, incoming],
    [nextIncomingPath, next],
    [sourcePath, incoming],
    [workshopSourcePath, workshopHandset],
    [pathHandsetSourcePath, pathHandset],
    [runtimePath, gsap],
    [handsetPath, handset],
    [workshopHandsetPath, workshopHandset],
    [pathHandsetPath, pathHandset],
    [threePath, three],
    ...['phone.json', 'phone-paths.json', 'phone.webm', 'interaction-thumbnails/incoming-call-3d.webp'].map((name) =>
      [`/samples/${name}`, readFileSync(join(workshopAssets, 'samples', name))]),
    ...['call-dialogue.mp3', 'call-reply-parking.mp3', 'call-reply-wait.mp3']
      .map((name) => [`/samples/${name}`, readFileSync(join(fixture, 'public', name))]),
  ])
}

function pluginContentType(path) {
  if (sourcePaths.has(path)) return 'text/plain; charset=utf-8'
  if (path.endsWith('.json')) return 'application/json'
  if (path.endsWith('.mp3')) return 'audio/mpeg'
  if (path.endsWith('.webm')) return 'video/webm'
  if (path.endsWith('.webp')) return 'image/webp'
  return 'text/javascript'
}

async function servePlugins(files) {
  const server = createServer((request, response) => {
    const path = request.url?.split('?')[0]
    console.log(`plugin server: GET ${path}`)
    const file = files.get(path?.replace(/^\/wrangler-plugins\//, '/'))
    if (!file) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': pluginContentType(path),
      'Cache-Control': path.endsWith('.mjs') ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    response.end(file)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return server
}

function copyFixture(copy, files) {
  mkdirSync(copy, { recursive: true })
  for (const name of readdirSync(fixture)) {
    if (['node_modules', 'dist', 'test-results', 'playwright-report', 'pnpm-lock.yaml'].includes(name)) continue
    cpSync(join(fixture, name), join(copy, name), { recursive: true })
  }
  for (const [path, data] of files) {
    if (sourcePaths.has(path)) continue
    const destination = join(copy, 'public', 'wrangler-plugins', path)
    mkdirSync(dirname(destination), { recursive: true })
    writeFileSync(destination, data)
  }
  const source = JSON.parse(readFileSync(join(copy, 'public', 'manifest.json'), 'utf8'))
  const node = source.flows.find(({ id }) => id === 'call').nodes.find(({ id }) => id === 'incoming')
  node.interactionPlugin.version = '1.0.1'
  node.interactionPlugin.config.callerName += '·新版'
  writeFileSync(join(copy, 'public', 'incoming-call-v2.json'), JSON.stringify(source))
}

function fingerprintAssets(dist) {
  const assets = join(dist, 'assets')
  return readdirSync(assets).sort().map((name) => `${name}: ${sha256(readFileSync(join(assets, name)))}`).join('\n')
}

async function testConsumer(plugins, origin) {
  const consumer = join(workspace, 'consumer')
  copyFixture(consumer, plugins)
  const archives = join(workspace, 'archives')
  mkdirSync(archives)
  const manifestPath = join(consumer, 'package.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  manifest.packageManager = packageManager
  manifest.dependencies = {}
  for (const [directory, name] of platformPackages.slice(0, 3)) {
    const packageRoot = join(packages, directory)
    const { version } = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'))
    await pnpmRun(['pack', '--pack-destination', archives], { cwd: packageRoot })
    const archive = `${name.slice(1).replace('/', '-')}-${version}.tgz`
    manifest.dependencies[name] = `file:../archives/${archive}`
  }
  for (const key of Object.keys(manifest.devDependencies)) {
    manifest.devDependencies[key] = require(`${key}/package.json`).version
  }
  const requireFromVite = createRequire(require.resolve('vite/package.json'))
  manifest.pnpm = {
    overrides: {
      ...manifest.dependencies,
      'vite>rollup': requireFromVite('rollup/package.json').version,
      'vite>esbuild': requireFromVite('esbuild/package.json').version,
    },
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
  writeFileSync(join(consumer, 'pnpm-workspace.yaml'), 'packages:\n  - "."\n')
  const store = pnpmSync(['store', 'path'])
  const env = {
    ...process.env,
    WRANGLER_PLUGIN_ORIGIN: origin,
    WRANGLER_CONSUMER_PRODUCTION: '1',
  }
  const context = { cwd: consumer, env }
  await pnpmRun(['install', '--ignore-workspace', '--store-dir', store, ...(offline ? ['--offline'] : [])], context)
  for (const [, name] of platformPackages.slice(0, 3)) {
    const installed = join(consumer, 'node_modules', ...name.split('/'), 'package.json')
    const { version } = JSON.parse(readFileSync(installed, 'utf8'))
    console.log(`installed ${name}@${version}`)
  }
  await run(process.execPath, ['prepare-media.mjs'], context)
  await pnpmRun(['build'], context)
  const dist = join(consumer, 'dist')
  const before = fingerprintAssets(dist)
  const extraTests = process.env.DREAMLOOM_CONSUMER_TEST_ARGS?.split(' ').filter(Boolean) ?? []
  await pnpmRun(['test', ...extraTests], context)
  if (before !== fingerprintAssets(dist)) throw new Error('The consumer application assets changed during playback tests')
  console.log(`Consumer assets unchanged through both plugin versions:\n${before}`)
}

let server
try {
  console.log(`pnpm ${pnpmSync(['--version'])} via Corepack (${packageManager})`)
  for (const [, name] of platformPackages) await pnpmRun(['--filter', name, 'build'])
  assertIsolatedRuntimes()
  const plugins = pluginFiles()
  server = await servePlugins(plugins)
  const origin = `http://127.0.0.1:${server.address().port}`
  console.log(`Plugin catalog: ${origin}/catalog.json\nIncoming call: ${origin}${incomingPath}\nGSAP: ${origin}${runtimePath}`)
  if (target !== 'authoring') await testConsumer(plugins, origin)
  if (target !== 'consumer') {
    await pnpmRun(['--filter', '@dreamloom/script-core', 'build'])
    await run(process.execPath, [
      'scripts/with-temp-dir.mjs', '@playwright/test', 'test', '-c', 'playwright.app.config.ts',
      'apps/web/e2e/interactive-film-game.spec.ts', 'apps/web/e2e/interaction-workshop.spec.ts',
      '-g', 'loads the GitHub incoming-call plugin|authors a follow-up template|authors component paths|previews independent component code',
      '--reporter=list', '--output', join(workspace, 'authoring-results'),
    ], {
      env: {
        ...process.env,
        DREAMLOOM_E2E_USE_COREPACK: '1',
      },
    })
  }
} finally {
  if (server?.listening) await new Promise((resolve) => server.close(resolve))
  if (process.env.DREAMLOOM_KEEP_CONSUMER === '1') console.log(`Kept consumer workspace: ${workspace}`)
  else rmSync(workspace, { recursive: true, force: true })
}
