import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// These assertions guard the desktop-release reproducible-build requirement:
// a clean checkout must resolve @dreamerbird/* from the npm registry and the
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
  '@dreamerbird/camera-studio',
  '@dreamerbird/core',
  '@dreamerbird/r3f',
  '@dreamerbird/studio',
]

describe('reproducible build', () => {
  it('runs from the web package root', () => {
    expect(() => readWebPackageJson()).not.toThrow()
  })

  it('pins the direct @dreamerbird packages to the same registry release', () => {
    const { dependencies } = readWebPackageJson()
    const versions = DIRECT_DREAMERBIRD_DEPS.map((name) => {
      const version = dependencies[name]
      expect(version, `${name} must use an exact registry version`).toMatch(/^\d+\.\d+\.\d+$/)
      return version
    })
    expect(new Set(versions).size).toBe(1)
  })

  it('vite.config.ts contains no machine-local or theatre checkout paths', () => {
    const source = readViteConfigSource()
    expect(source).not.toContain('/Users/')
    expect(source).not.toContain('../theatre')
  })

  it('pnpm-lock.yaml uses portable paths and registry Theatre packages', () => {
    const source = readLockfileSource()
    expect(source).not.toContain('/Users/')
    expect(source).not.toMatch(/file:\//)
    expect(source.includes('vendor/dreamerbird/'), 'lockfile still references local Theatre files').toBe(false)
  })

  it.each(DIRECT_DREAMERBIRD_DEPS)('resolves %s from installed packages', (name) => {
    expect(() => requireFromWeb.resolve(name)).not.toThrow()
  })

  it.each(['library-source', 'scene-sync', 'contract-tests'])(
    'resolves the @dreamerbird/camera-studio/%s subpath from dist',
    (name) => {
      expect(() => requireFromWeb.resolve(`@dreamerbird/camera-studio/${name}`)).not.toThrow()
    },
  )

  it.each(['draco_encoder.wasm', 'draco_decoder_gltf.wasm'])(
    'serves %s from the same Draco release as the camera-studio glue',
    (name) => {
      const requireFromCamera = createRequire(requireFromWeb.resolve('@dreamerbird/camera-studio'))
      const bundled = readFileSync(requireFromCamera.resolve(`draco3dgltf/${name}`))
      expect(readFileSync(join(webRoot, 'public/draco', name)).equals(bundled)).toBe(true)
    },
  )
})
