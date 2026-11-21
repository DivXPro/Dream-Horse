import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// These assertions guard the desktop-release reproducible-build requirement:
// a clean checkout must resolve @dreamerbird/* from vendored tarballs and the
// Vite config must not reference any machine-local checkout of the theatre repo.
// Vitest runs with the package root as cwd (both `cd apps/web && npx vitest run`
// and `turbo run test` guarantee this); import.meta.url is unusable here because
// importing node:module makes the jsdom-transformed module lose its file URL.
const webRoot = process.cwd()
const requireFromWeb = createRequire(join(webRoot, 'package.json'))

const readWebPackageJson = (): Record<string, string> =>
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

  it('apps/web/package.json pins @dreamerbird deps without link: specifiers', () => {
    const pkg = readWebPackageJson()
    const dreamerbirdEntries = Object.entries(pkg.dependencies ?? {}).filter(([name]) =>
      name.startsWith('@dreamerbird/'),
    )
    expect(dreamerbirdEntries).toHaveLength(DIRECT_DREAMERBIRD_DEPS.length)
    for (const [name, specifier] of dreamerbirdEntries) {
      expect(specifier, `${name} must not use a link: specifier`).not.toMatch(/^link:/)
    }
  })

  it('vite.config.ts contains no machine-local or theatre checkout paths', () => {
    const source = readViteConfigSource()
    expect(source).not.toContain('/Users/')
    expect(source).not.toContain('../theatre')
  })

  it('pnpm-lock.yaml contains no machine-local absolute paths', () => {
    const source = readLockfileSource()
    // No user-home or other absolute paths may leak into the lockfile: it must
    // resolve identically on any machine (the vendored @dreamerbird tarballs
    // are referenced by relative `file:vendor/...` specifiers only).
    expect(source).not.toContain('/Users/')
    // An absolute file: specifier starts with `file:/`; relative ones such as
    // `file:vendor/dreamerbird/...` are expected and fine.
    expect(source).not.toMatch(/file:\//)
  })

  it.each(DIRECT_DREAMERBIRD_DEPS)('resolves %s from installed packages', (name) => {
    expect(() => requireFromWeb.resolve(name)).not.toThrow()
  })

  it('resolves the @dreamerbird/camera-studio/library-source subpath from dist', () => {
    expect(() => requireFromWeb.resolve('@dreamerbird/camera-studio/library-source')).not.toThrow()
  })

  it.each(['draco_encoder.wasm', 'draco_decoder_gltf.wasm'])(
    'serves %s from the same Draco release as the camera-studio glue',
    (name) => {
      const requireFromCamera = createRequire(requireFromWeb.resolve('@dreamerbird/camera-studio'))
      const bundled = readFileSync(requireFromCamera.resolve(`draco3dgltf/${name}`))
      expect(readFileSync(join(webRoot, 'public/draco', name)).equals(bundled)).toBe(true)
    },
  )
})
