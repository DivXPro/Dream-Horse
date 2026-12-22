import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const manifest = JSON.parse(await readFile(join(root, 'apps/web/package.json'), 'utf8'))
const rootManifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const lock = await readFile(join(root, 'pnpm-lock.yaml'), 'utf8')
const cwd = await mkdtemp(join(tmpdir(), 'stage-sdk-'))
try {
  const packages = {}
  for (const name of ['core', 'dataverse', 'react', 'r3f', 'workbench']) {
    const id = '@dreamerbird/' + name
    const version = manifest.dependencies['@dreamerbird/workbench']
    assert.match(version, /^\d+\.\d+\.\d+$/)
    const marker = `  '${id}@${version}':\n    resolution: {integrity: `
    const start = lock.indexOf(marker)
    assert.notEqual(start, -1, id)
    const integrity = lock.slice(start + marker.length).split('}', 1)[0]
    assert.match(integrity, /^sha512-[a-zA-Z0-9+/=]+$/, id)
    packages[id] = version
  }
  const dependencies = {
    ...packages, react: '19.2.8', 'react-dom': '19.2.8', three: '0.187.0', '@types/three': '0.187.0',
    '@react-three/fiber': '9.8.2', '@types/react': '19.2.18', '@types/react-dom': '19.2.4',
  }
  // Offline resolution must not select metadata newer than the cached tarballs.
  const workbench = lock.split("  '@dreamerbird/workbench@" + packages['@dreamerbird/workbench'] + '(')[1]
  const baseUi = workbench?.split('\n\n')[0].match(/'@base-ui\/react': (\d+\.\d+\.\d+)/)?.[1]
  assert.ok(baseUi, 'Missing Workbench Base UI dependency in lockfile')
  const overrides = { '@base-ui/react': baseUi }
  for (const [, id, version] of lock.matchAll(/^  '(@floating-ui\/[\w-]+)@(\d+\.\d+\.\d+)':/gm)) {
    if (id in overrides) assert.equal(overrides[id], version)
    overrides[id] = version
  }
  const patchedDependencies = rootManifest.pnpm?.patchedDependencies ?? {}
  const packageExtensions = rootManifest.pnpm?.packageExtensions ?? {}
  for (const relativePath of Object.values(patchedDependencies)) {
    const destination = join(cwd, relativePath)
    await mkdir(dirname(destination), { recursive: true })
    await copyFile(join(root, relativePath), destination)
  }
  await writeFile(join(cwd, 'package.json'), JSON.stringify({
    private: true, dependencies,
    pnpm: {
      overrides,
      ...(Object.keys(packageExtensions).length > 0 && { packageExtensions }),
      ...(Object.keys(patchedDependencies).length > 0 && { patchedDependencies }),
    },
  }))
  for (const mode of ['--lockfile-only', '--frozen-lockfile']) {
    execFileSync('pnpm', ['install', mode, '--offline', '--ignore-workspace', '--ignore-scripts'], {
      cwd, stdio: 'inherit', shell: process.platform === 'win32',
    })
  }
  const installed = await realpath(join(cwd, 'node_modules'))
  for (const id of Object.keys(packages)) {
    assert.ok((await realpath(join(installed, id))).startsWith(installed + sep), id)
  }
  const dist = join(installed, '@dreamerbird/workbench/dist')
  const consumers = ['web', 'server'].map(app => join(root, 'apps', app, 'node_modules/@dreamerbird/workbench/dist'))
  consumers.push(join(root, 'packages/stage-runtime/node_modules/@dreamerbird/workbench/dist'))
  if (process.argv[2]) consumers.push(resolve(process.argv[2]))
  const core = await readFile(join(installed, '@dreamerbird/core/dist/index.js'))
  assert.ok(core.length)
  console.log('core/dist/index.js', createHash('sha256').update(core).digest('hex'))
  const sdk = await import(pathToFileURL(join(dist, 'collaboration.mjs')).href)
  assert.equal(typeof sdk.createSharedAuthority, 'function')
  for (const file of [
    'runtime.js', 'collaboration.mjs', 'scene/modeling/kernel.wasm', 'scene/modeling/modeling.worker.js',
    'scene/uniformScalePlane.js', 'scene/assetLibrary/gltfResourceSet.js',
    'scene/collaboration/domainIK.js', 'scene/collaboration/rigCatalog.js', 'scene/poseMode/PoseModeRig.js',
    'scene/poseMode/fullbodyControls.js', 'scene/TopToolbar.js',
    'scene/WorkbenchViewport.js',
    'scene/poseMode/controlSpec.js', 'scene/poseMode/fullbodyPoints.js', 'scene/poseMode/jointEditing.js',
    'scene/modeling/inspector.js', 'scene/collaboration/SharedInspectorContents.js',
    'scene/collaboration/sharedUiPanel.js', 'scene/selectionOutline.js', 'scene/assetLibrary/library.js',
    'scene/poseMode/poseFrame.js', 'scene/poseMode/poseTrack.js', 'scene/poseMode/PosePropEditor.js',
    'scene/animationStrips/sharedAction.js', 'scene/animationStrips/model.js',
    'scene/collaboration/domainSequence.js',
    'scene/collaboration/domain.js', 'scene/collaboration/domainBake.js',
    'scene/collaboration/authority.js', 'scene/collaboration/editCapabilities.js',
  ]) {
    const data = await readFile(join(dist, file))
    assert.ok(data.length, file)
    if (file === 'scene/modeling/inspector.js') {
      assert.match(data.toString(), /import \{[^}]*PropertyPanelField[^}]*\} from ['"]\.\.\/\.\.\/runtime['"]/)
    }
    if (file === 'scene/collaboration/sharedUiPanel.js') assert.ok(data.includes('SharedAgentOutline'))
    for (const consumer of consumers) {
      const path = join(consumer, file)
      assert.ok(data.equals(await readFile(path)), 'Workbench file differs from isolated installation: ' + path)
    }
    if (file.endsWith('.wasm')) await WebAssembly.compile(data)
    console.log(file, createHash('sha256').update(data).digest('hex'))
  }
} finally {
  await rm(cwd, { recursive: true, force: true })
}
