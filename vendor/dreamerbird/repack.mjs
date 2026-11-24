#!/usr/bin/env node
/**
 * Re-vendor the @dreamerbird/* packages from the theatre source repo into
 * vendor/dreamerbird/*.tgz as source-augmented tarballs.
 *
 * Why source-augmented: the theatre "dist" builds of core/studio are single-file
 * bundles, while camera-studio's dist (and the studio source itself) imports
 * deep subpaths such as `@dreamerbird/core/privateAPIs` and
 * `@dreamerbird/studio/i18n` that only exist in the packages' `src/` trees.
 * The DreamLoom web build compiles these packages from source (mirroring how
 * theatre's own playground consumes them), so the vendored tarballs must ship
 * `src/` in addition to `dist/`. Dependency manifests are augmented with the
 * externals the reached source files actually import (theatre resolves these
 * via monorepo hoisting, which does not exist here).
 *
 * Usage:
 *   node vendor/dreamerbird/repack.mjs <theatreRepoDir> [publishedCameraStudioTarball]
 *
 * Then commit the resulting tarballs. The source commit used for the current
 * tarballs is recorded in vendor/dreamerbird/README.md.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const OUT_DIR = resolve(HERE)

/**
 * dirName in theatre/packages, plus manifest surgery.
 * addDeps: merged into dependencies (exact versions).
 * setDeps: replaces dependencies entirely.
 */
const PACKAGES = {
  core: {
    addDeps: {
      '@dreamerbird/utils': 'workspace:*',
      'fast-deep-equal': '3.1.3',
      'lodash-es': '4.17.21',
      'timing-function': '0.2.3',
    },
  },
  studio: {
    addDeps: {
      '@dreamerbird/react': 'workspace:*',
      '@dreamerbird/saaz': 'workspace:*',
      '@dreamerbird/sync-server': 'workspace:*',
      '@dreamerbird/utils': 'workspace:*',
      '@react-spring/web': '9.7.3',
      '@trpc/client': '10.43.0',
      'blob-compare': '1.1.0',
      'fuzzy': '0.1.3',
      'idb-keyval': '6.2.1',
      'immer': '9.0.6',
      'jose': '4.14.4',
      'lodash-es': '4.17.21',
      'marked': '4.3.0',
      'nanoid': '3.3.1',
      'oauth4webapi': '2.4.0',
      'polished': '4.1.3',
      'react-error-boundary': '3.1.3',
      'react-hot-toast': '2.4.0',
      'react-icons': '5.7.0',
      'react-merge-refs': '2.0.2',
      'react-use': '17.2.4',
      'reakit': '1.3.8',
      'shallowequal': '1.1.0',
      'styled-components': '6.5.3',
      'superjson': '1.13.1',
    },
  },
  r3f: {
    addDeps: {
      'react-merge-refs': '2.0.2',
      'zustand': '3.5.1',
    },
  },
  'camera-studio': {
    addDeps: {
      'draco3dgltf': '1.5.7',
      'react-icons': '5.7.0',
      'styled-components': '6.5.3',
    },
    addExports: {
      './scene-sync': {
        types: './dist/sceneSync.d.ts',
        default: './dist/sceneSync.js',
      },
    },
  },
  dataverse: {},
  react: {},
  utils: {
    alignReleaseVersion: true,
    addDeps: {
      'fast-deep-equal': '3.1.3',
      'lodash-es': '4.17.21',
      'propose': '0.0.5',
    },
  },
  saaz: {
    addDeps: {
      'fast-deep-equal': '3.1.3',
      'immer': '9.0.6',
      'jest-diff': '29.6.4',
      'lodash-es': '4.17.21',
      'nanoid': '3.3.1',
    },
  },
  'sync-server': {
    alignReleaseVersion: true,
    // Only src/state/schema.ts is part of the web build graph; give the staged
    // package the minimal deps that file needs. Its real theatre deps pull in
    // server-only packages (@dreamerbird/app, prisma) that must not install.
    setDeps: {
      'lodash-es': '4.17.21',
    },
  },
}

const theatreDir = resolve(process.argv[2] ?? '')
if (!theatreDir || !existsSync(join(theatreDir, 'packages', 'core', 'package.json'))) {
  console.error('usage: node vendor/dreamerbird/repack.mjs <theatreRepoDir> [publishedCameraStudioTarball]')
  process.exit(1)
}

const publishedCameraStudioTarball = process.argv[3] && resolve(process.argv[3])
const stagingRoot = mkdtempSync(join(tmpdir(), 'dreamerbird-repack-'))
const manifests = Object.fromEntries(
  Object.keys(PACKAGES).map((dirName) => [
    dirName,
    JSON.parse(readFileSync(join(theatreDir, 'packages', dirName, 'package.json'), 'utf8')),
  ]),
)
for (const [dirName, cfg] of Object.entries(PACKAGES)) {
  if (cfg.alignReleaseVersion) manifests[dirName].version = manifests.core.version
}
const workspaceVersions = Object.fromEntries(
  Object.values(manifests).map(({ name, version }) => [name, version]),
)

for (const [dirName, cfg] of Object.entries(PACKAGES)) {
  const srcDir = join(theatreDir, 'packages', dirName)
  const pkg = manifests[dirName]
  const staging = join(stagingRoot, dirName)
  rmSync(staging, { recursive: true, force: true })

  const stagedFiles = []
  for (const entry of ['package.json', 'README.md', 'LICENSE', 'LICENSE.md', 'LICENSE.fullbody-pose-maker', 'NOTICE']) {
    if (existsSync(join(srcDir, entry))) {
      cpSync(join(srcDir, entry), join(staging, entry))
      stagedFiles.push(entry)
    }
  }
  for (const dir of ['dist', 'src', 'assets']) {
    if (existsSync(join(srcDir, dir))) {
      cpSync(join(srcDir, dir), join(staging, dir), { recursive: true })
      stagedFiles.push(`${dir}/**/*`)
    }
  }

  if (dirName === 'camera-studio' && publishedCameraStudioTarball) {
    // Use the released runtime, declarations and catalogue. The tagged src/
    // contains build-time imports (e.g. scene.glb) omitted by npm publishing.
    rmSync(join(staging, 'dist'), { recursive: true, force: true })
    rmSync(join(staging, 'assets'), { recursive: true, force: true })
    execFileSync('tar', [
      '-xf', publishedCameraStudioTarball, '-C', staging, '--strip-components=1',
      'package/dist', 'package/assets',
    ])
  }

  const rewriteDeps = (deps) =>
    Object.fromEntries(
      Object.entries(deps ?? {}).map(([name, spec]) => [
        name,
        spec.startsWith('workspace:')
          ? (workspaceVersions[name] ?? spec.replace(/^workspace:/, ''))
          : spec,
      ]),
    )

  const dependencies = rewriteDeps(cfg.setDeps ?? { ...pkg.dependencies, ...cfg.addDeps })

  const stagedPkg = {
    ...pkg,
    exports: cfg.addExports ? { ...pkg.exports, ...cfg.addExports } : pkg.exports,
    scripts: undefined,
    devDependencies: undefined,
    // @dreamerbird peers resolve through vite aliases, not node resolution;
    // declaring them makes pnpm report spurious "unmet peer" warnings because
    // the installed identity is a file: tarball rather than a registry version.
    peerDependencies: Object.fromEntries(
      Object.entries(pkg.peerDependencies ?? {}).filter(
        ([name]) => !name.startsWith('@dreamerbird/'),
      ),
    ),
    dependencies,
    files: stagedFiles.filter((f) => !f.endsWith('.md') && f !== 'LICENSE' && f !== 'NOTICE'),
  }
  writeFileSync(join(staging, 'package.json'), JSON.stringify(stagedPkg, null, 2) + '\n')

  const tarball = `${pkg.name.replace('@', '').replace('/', '-')}-${pkg.version}.tgz`
  execFileSync('pnpm', ['pack', '--pack-destination', OUT_DIR], {
    cwd: staging,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const packed = join(OUT_DIR, tarball)
  if (!existsSync(packed)) {
    console.error(`pack did not produce ${tarball}`)
    process.exit(1)
  }
  console.log(`packed ${tarball}`)
}

rmSync(stagingRoot, { recursive: true, force: true })
console.log('done')
