import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import wasm from 'vite-plugin-wasm'
import { defineConfig, normalizePath, type Plugin } from 'vite'
import { cp } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { basename, dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'

// @dreamerbird/* packages are vendored as prebuilt tarballs (see
// vendor/dreamerbird). Their "dist" builds are single-file bundles, but the
// web build compiles their sources (mirroring how the theatre monorepo
// consumes them): camera-studio's dist and the studio sources import deep
// subpaths such as `@dreamerbird/core/privateAPIs` that only exist in `src/`.
// All aliases below resolve through the installed packages — never through a
// machine-local checkout.
const requireFromWeb = createRequire(import.meta.url)
// Direct deps resolve from the web package; transitive ones (only needed for
// their sources, via aliases) resolve from the studio install, which declares
// them as dependencies.
const dreamerbirdRoot = (name: string): string => {
  const entryDir = dirname(requireFromWeb.resolve(`@dreamerbird/${name}`))
  // All vendored packages ship their entry in dist/; the package root sits
  // one level up (package.json subpath resolution is unavailable for the
  // packages that declare an exports map).
  return basename(entryDir) === 'dist' ? dirname(entryDir) : entryDir
}
const transitiveDreamerbirdRoot = (name: string): string =>
  dirname(
    createRequire(`${dreamerbirdRoot('studio')}/package.json`).resolve(
      `@dreamerbird/${name}/package.json`,
    ),
  )
const TRANSITIVE = new Set(['dataverse', 'react', 'utils', 'saaz', 'sync-server'])
const dreamerbirdSrc = (name: string): string =>
  `${TRANSITIVE.has(name) ? transitiveDreamerbirdRoot(name) : dreamerbirdRoot(name)}/src`

const { version: theatreVersion } = requireFromWeb('@dreamerbird/core/package.json') as {
  version: string
}
const definedGlobals = {
  'global.Set': 'Set',
  'process.env.BUILT_FOR_PLAYGROUND': JSON.stringify('false'),
  'process.env.THEATRE_VERSION': JSON.stringify(theatreVersion),
  'process.env.BACKEND_URL': JSON.stringify('https://app.theatrejs.com'),
}

// Subpath aliases that must win over the generic `<pkg>/*` -> `src/*` mapping
// (mirrors the theatre tsconfig.base.json path mappings).
const dreamerbirdSubpathAliases = [
  {
    find: /^@dreamerbird\/camera-studio\/library-source$/,
    replacement: `${dreamerbirdSrc('camera-studio')}/assetLibrary/source.ts`,
  },
  {
    find: /^@dreamerbird\/camera-studio\/contract-tests$/,
    replacement: `${dreamerbirdSrc('camera-studio')}/assetLibrary/contractTests.ts`,
  },
  {
    find: /^@dreamerbird\/camera-studio\/scene-sync$/,
    replacement: `${dreamerbirdSrc('camera-studio')}/sceneSync.ts`,
  },
  {
    find: /^@dreamerbird\/r3f\/dist\/extension$/,
    replacement: `${dreamerbirdSrc('r3f')}/extension/index.ts`,
  },
]

// Packages compiled from source. `dataverse` and `react` expose no subpath
// imports in the graph (dataverse's `src/types` resolves via the filesystem).
const dreamerbirdSourcePackages = [
  'camera-studio',
  'core',
  'studio',
  'r3f',
  'dataverse',
  'react',
  'utils',
  'saaz',
  'sync-server',
]
const dreamerbirdSourceAliases = dreamerbirdSourcePackages.flatMap((name) => [
  {
    find: new RegExp(`^@dreamerbird/${name}$`),
    replacement: `${dreamerbirdSrc(name)}/index.ts`,
  },
  {
    find: new RegExp(`^@dreamerbird/${name}/(.*)$`),
    replacement: `${dreamerbirdSrc(name)}/$1`,
  },
])

function cameraCatalog(): Plugin {
  const prefix = '/camera-studio-catalog/'
  const source = normalizePath(join(dreamerbirdRoot('camera-studio'), 'assets'))
  let output: string
  return {
    name: 'dreamloom-camera-catalog',
    configResolved(config) {
      output = resolve(config.root, config.build.outDir, prefix.slice(1))
    },
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        if (request.url?.startsWith(prefix)) {
          request.url = `/@fs/${source}/${request.url.slice(prefix.length)}`
        }
        next()
      })
    },
    async writeBundle() {
      await cp(source, output, { recursive: true })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), wasm(), cameraCatalog()],
  assetsInclude: ['**/*.glb', '**/*.gltf', '**/*.fbx'],
  define: definedGlobals,
  optimizeDeps: {
    // camera-studio 的源码会 import scene.glb;esbuild 预打包没有 .glb loader
    // (assetsInclude 只管 Vite 自身管线)。这些包本来就按源码别名编译,
    // 与 core/studio 一样跳过预打包。
    exclude: ['@dreamerbird/core', '@dreamerbird/studio', '@dreamerbird/camera-studio'],
    include: [
      '@dreamerbird/core > fast-deep-equal',
      '@dreamerbird/core > timing-function/lib/UnitBezier',
      '@dreamerbird/studio > blob-compare',
      '@dreamerbird/studio > fuzzy',
      '@dreamerbird/studio > shallowequal',
      '@dreamerbird/camera-studio > @gltf-transform/core',
      '@dreamerbird/camera-studio > @gltf-transform/extensions',
      '@dreamerbird/camera-studio > @gltf-transform/functions',
      '@dreamerbird/camera-studio > draco3dgltf',
      '@react-three/drei',
      '@react-three/fiber',
      'three',
    ],
  },
  build: {
    // Keep native top-level await for WASM. Rewriting lazy chunks can break
    // Three.js class static initializers that refer to the class itself.
    target: 'esnext',
  },
  server: {
    port: 5173,
    fs: {
      allow: [fileURLToPath(new URL('../..', import.meta.url))],
    },
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', ws: true },
    },
  },
  resolve: {
    dedupe: ['react', 'react-dom', 'three', '@react-three/fiber', '@dreamerbird/core'],
    alias: [
      ...dreamerbirdSubpathAliases,
      ...dreamerbirdSourceAliases,
      {
        find: /^@dreamloom\/script-core$/,
        replacement: fileURLToPath(
          new URL('../../packages/script-core/src/index.ts', import.meta.url),
        ),
      },
      {
        find: /^@dreamloom\/script-react$/,
        replacement: fileURLToPath(
          new URL('../../packages/script-react/src/index.ts', import.meta.url),
        ),
      },
      {
        find: /^@$/,
        replacement: fileURLToPath(new URL('./src', import.meta.url)),
      },
      {
        find: /^@\/(.*)$/,
        replacement: fileURLToPath(new URL('./src/$1', import.meta.url)),
      },
    ],
  },
})
