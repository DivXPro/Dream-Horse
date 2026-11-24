# Vendored `@dreamerbird/*` packages

DreamLoom vendors the Theatre release as source-augmented tarballs pinned via
`pnpm.overrides` in the root `package.json`. The staged source comes from the
tagged checkout and the published packages supply their matching `dist/` files.

## Source

- Source repo: `DivXPro/theatre`.
- Source release: `v1.2.0` (`46ab50d7ffefcc22b947a2a3950603a5ca4f5dae`)
- Pack date: 2026-11-24

## Vendored packages

| Package                      | Version | License        | Role in web build            |
| ---------------------------- | ------- | -------------- | ---------------------------- |
| `@dreamerbird/camera-studio` | 1.2.0   | Apache-2.0     | direct dep (stage feature)   |
| `@dreamerbird/core`          | 1.2.0   | Apache-2.0     | direct dep                   |
| `@dreamerbird/r3f`           | 1.2.0   | Apache-2.0     | direct dep                   |
| `@dreamerbird/studio`        | 1.2.0   | AGPL-3.0-only  | direct dep                   |
| `@dreamerbird/dataverse`     | 1.2.0   | Apache-2.0     | transitive (core/studio/…)   |
| `@dreamerbird/react`         | 1.2.0   | Apache-2.0     | transitive (camera-studio)   |
| `@dreamerbird/utils`         | 1.2.0   | Apache-2.0     | transitive (studio source)   |
| `@dreamerbird/saaz`          | 1.2.0   | Apache-2.0     | transitive (studio source)   |
| `@dreamerbird/sync-server`   | 1.2.0   | none declared* | transitive (studio source)   |

The internal `utils` and `sync-server` packages are stamped with the Theatre
release version during repacking. Their upstream manifests at this tag use
`0.7.0` and `1.0.0` respectively.

* `@dreamerbird/sync-server` declares no `license` field; only its
  `src/state/schema.ts` is part of the web bundle. See the theatre repo for
  terms.

`@dreamerbird/threeik` (camera-studio dependency) is **not** vendored: it is
published to the npm registry and pinned at `0.2.2` by camera-studio's
dependency manifest.

### License notes (distribution obligations)

- `@dreamerbird/studio` is **AGPL-3.0-only**. Shipping it inside the DreamLoom
  desktop/web distribution triggers AGPL obligations for the distributed work
  (source offer, license notice). This was accepted in the desktop-release
  design review; re-verify before any closed-source SaaS distribution.
- All other vendored packages are Apache-2.0; retain their bundled `LICENSE`
  files (included in each tarball).

## Why the tarballs ship `src/` too (not just `dist/`)

The theatre `dist` builds of `core` and `studio` are single-file bundles, and
`@dreamerbird/camera-studio`'s dist imports deep subpaths
(`@dreamerbird/core/privateAPIs`, `@dreamerbird/studio/i18n`,
`@dreamerbird/studio/uiComponents/...`) that only exist in the packages'
`src/` trees. The DreamLoom web build compiles these packages **from source**,
mirroring how theatre's own playground consumes them (tsconfig path aliases).
`apps/web/vite.config.ts` therefore maps `@dreamerbird/<pkg>` and
`@dreamerbird/<pkg>/*` onto the vendored `src/` trees via the installed
packages (resolved with `createRequire` from the web package — no machine-local
paths), with explicit aliases for `camera-studio/library-source`,
`camera-studio/contract-tests`, `camera-studio/scene-sync`, and
`r3f/dist/extension`. The `scene-sync` export gives tests access to the
HTTP adapter without loading Studio.

Because theatre resolves these packages' external dependencies via monorepo
hoisting (which does not exist in a consumer), each tarball's `dependencies`
were augmented with the exact versions of the externals its in-graph sources
actually import (e.g. `styled-components`, `reakit`, `lodash-es`, `zustand`).
The augmentation is encoded in `repack.mjs`. Camera Studio uses the
published declarations and catalogue with the tagged source tree, which
contains the demo GLB referenced by the published JS. Vite serves the
catalogue at `/camera-studio-catalog/` and copies it into the packaged web
bundle. The Camera Studio 1.2.0 registry tarball has integrity
`sha512-J2wU01Y8oGlG0n/M+M5RlrBOWPazwX0XhW/MtEcvbAPn84NBgVx4VOcanlGXjHQpzoRhap5MehzFuRYjuI9XWw==`.
The Draco glue is pinned to the version in Theatre's lockfile so it pairs
with the encoder and decoder WASM in `apps/web/public/draco/`.

## Re-vendoring (e.g. after theatre updates)

Prereqs: the theatre repo checked out at the desired commit, with `dist/`
built (`pnpm -r build` or theatre's own release flow).

```bash
# from the DreamLoom repo root
npm pack @dreamerbird/camera-studio@1.2.0 --pack-destination /tmp
node vendor/dreamerbird/repack.mjs /path/to/theatre /tmp/dreamerbird-camera-studio-1.2.0.tgz
pnpm install            # re-resolve; refreshes pnpm-lock.yaml
pnpm --filter @dreamloom/web build
cd apps/web && npx vitest run test/reproducible-build.test.ts
```

`repack.mjs` stages each package (package.json + LICENSE + README + `dist/` +
`src/` + `assets/`), rewrites `workspace:` dependency specs to concrete
versions, applies the encoded dependency augmentation, strips
`@dreamerbird/*` peer entries (they resolve through vite aliases, and pnpm
would otherwise report spurious unmet-peer warnings for `file:`-resolved
peers), and runs `pnpm pack` into this directory.

After re-vendoring:

1. Commit the new tarballs **and** the `pnpm-lock.yaml` changes together, and
   update the source commit recorded above.
2. Keep the root `pnpm.overrides` entries and `apps/web/package.json` direct
   dependencies in sync when package versions change (filename pattern:
   `<scope>-<name>-<version>.tgz`).
