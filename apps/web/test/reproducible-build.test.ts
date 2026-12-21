import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// These assertions guard the desktop-release reproducible-build requirement:
// a clean checkout must resolve the immutable release or checked-in candidate and the
// Vite config must not reference any machine-local checkout of the theatre repo.
// Vitest runs with the package root as cwd (both `cd apps/web && npx vitest run`
// and `turbo run test` guarantee this); import.meta.url is unusable here because
// importing node:module makes the jsdom-transformed module lose its file URL.
const webRoot = process.cwd()
const requireFromWeb = createRequire(join(webRoot, 'package.json'))

const readWebPackageJson = (): { dependencies: Record<string, string> } =>
  JSON.parse(readFileSync(join(webRoot, 'package.json'), 'utf8'))

const readViteConfigSource = (): string =>
  readFileSync(join(webRoot, 'vite.config.ts'), 'utf8')

// Two levels up from apps/web: the workspace root, where pnpm-lock.yaml lives.
const readLockfileSource = (): string =>
  readFileSync(join(webRoot, '..', '..', 'pnpm-lock.yaml'), 'utf8')

const DIRECT_DREAMERBIRD_DEPS = [
  '@dreamerbird/workbench',
  '@dreamerbird/core',
  '@dreamerbird/r3f',
]

describe('reproducible build', () => {
  it('runs from the web package root', () => {
    expect(() => readWebPackageJson()).not.toThrow()
  })

  it('pins the direct @dreamerbird packages to the same exact release', () => {
    const { dependencies } = readWebPackageJson()
    const versions = DIRECT_DREAMERBIRD_DEPS.map((name) => {
      const version = dependencies[name]
      expect(version, `${name} must use an exact release version`).toMatch(/^\d+\.\d+\.\d+(?:-rc\.\d+)?$/)
      return version
    })
    expect(new Set(versions).size).toBe(1)
  })

  it('vite.config.ts contains no machine-local or theatre checkout paths', () => {
    const source = readViteConfigSource()
    expect(source).not.toContain('/Users/')
    expect(source).not.toContain('../theatre')
  })

  it('pnpm-lock.yaml uses portable paths and integrity-pinned SDK packages', () => {
    const source = readLockfileSource()
    expect(source).not.toContain('/Users/')
    expect(source).not.toMatch(/file:\//)
    const version = readWebPackageJson().dependencies['@dreamerbird/workbench']!
    if (!version.includes('-rc.')) {
      expect(source).not.toContain('vendor/dreamerbird/')
      for (const name of ['core', 'r3f', 'dataverse', 'react', 'workbench']) {
        const marker = `  '@dreamerbird/${name}@${version}':\n    resolution: {integrity: `
        const entry = source.split(marker)[1]?.split('}', 1)[0]
        expect(entry, name).toMatch(/^sha512-[a-zA-Z0-9+/=]+$/)
      }
      for (const consumer of ['apps/server', 'packages/stage-runtime']) {
        const { dependencies } = JSON.parse(readFileSync(join(webRoot, '../..', consumer, 'package.json'), 'utf8'))
        expect(dependencies['@dreamerbird/core']).toBe(version)
        expect(dependencies['@dreamerbird/workbench']).toBe(version)
      }
      return
    }
    const root = JSON.parse(readFileSync(join(webRoot, '../../package.json'), 'utf8'))
    for (const name of ['core', 'r3f', 'dataverse', 'react', 'workbench']) {
      const file = 'vendor/dreamerbird/dreamerbird-' + name + '-' + version +
        (name === 'workbench' ? '-studio.7.12' : name === 'core' ? '-studio.6' : '') + '.tgz'
      const selector = name === 'core' ? '@dreamloom/web>@dreamerbird/core' : '@dreamerbird/' + name
      expect(root.pnpm.overrides[selector]).toBe('file:' + file)
      const digest = createHash('sha512').update(readFileSync(join(webRoot, '../..', file))).digest('base64')
      expect(source).toContain('integrity: sha512-' + digest + ', tarball: file:' + file)
    }
  })

  it.each(DIRECT_DREAMERBIRD_DEPS)('resolves %s from installed packages', (name) => {
    expect(() => requireFromWeb.resolve(name)).not.toThrow()
  })

  it.each(['library-source', 'scene-sync', 'contract-tests'])(
    'resolves the @dreamerbird/workbench/%s subpath from dist',
    (name) => {
      expect(() => requireFromWeb.resolve(`@dreamerbird/workbench/${name}`)).not.toThrow()
    },
  )

  it.each(['draco_encoder.wasm', 'draco_decoder_gltf.wasm'])(
    'serves %s from the same Draco release as the camera-studio glue',
    (name) => {
      const requireFromCamera = createRequire(requireFromWeb.resolve('@dreamerbird/workbench'))
      const bundled = readFileSync(requireFromCamera.resolve(`draco3dgltf/${name}`))
      expect(readFileSync(join(webRoot, 'public/draco', name)).equals(bundled)).toBe(true)
    },
  )
})

it('keeps a single Core and Dataverse instance across the installed Workbench and R3F adapters', () => {
  const fromWorkbench = createRequire(requireFromWeb.resolve('@dreamerbird/workbench'))
  const fromR3f = createRequire(fromWorkbench.resolve('@dreamerbird/r3f'))
  const fromReact = createRequire(fromWorkbench.resolve('@dreamerbird/react'))
  const release = readWebPackageJson().dependencies['@dreamerbird/workbench']
  for (const name of ['core', 'workbench', 'react', 'dataverse']) {
    expect(fromWorkbench(`@dreamerbird/${name}/package.json`).version, name).toBe(release)
  }
  expect(fromWorkbench.resolve('@dreamerbird/r3f')).toBe(requireFromWeb.resolve('@dreamerbird/r3f'))
  expect(fromWorkbench.resolve('@dreamerbird/core')).toBe(requireFromWeb.resolve('@dreamerbird/core'))
  expect(fromR3f.resolve('@dreamerbird/core')).toBe(requireFromWeb.resolve('@dreamerbird/core'))
  for (const peer of ['react', 'react-dom']) {
    expect(fromReact.resolve(peer), peer).toBe(requireFromWeb.resolve(peer))
  }
  for (const loader of [fromReact, fromR3f, createRequire(requireFromWeb.resolve('@dreamerbird/core'))]) {
    expect(loader.resolve('@dreamerbird/dataverse')).toBe(fromWorkbench.resolve('@dreamerbird/dataverse'))
  }
})

it('shares React and Three.js with the Workbench and R3F renderers', () => {
  for (const adapter of ['@dreamerbird/workbench', '@dreamerbird/r3f', '@react-three/fiber']) {
    const fromAdapter = createRequire(requireFromWeb.resolve(adapter))
    for (const peer of ['react', 'three']) {
      expect(fromAdapter.resolve(peer), adapter).toBe(requireFromWeb.resolve(peer))
    }
  }
})
