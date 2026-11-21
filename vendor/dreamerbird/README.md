# Vendored `@dreamerbird/*` packages

DreamLoom's web app depends on the `@dreamerbird/*` packages developed in the
private **theatre** monorepo. That scope is not reliably available from a
registry, so the web dependency closure is vendored here as prebuilt tarballs
pinned via `pnpm.overrides` in the root `package.json`.

## Source

- Source repo: `/Users/huhui/Projects/theatre` (local monorepo; not committed
  anywhere DreamLoom can fetch from).
- Source release: `v1.0.1` (`2c5ba229a6e33fe1802c014822032e491d792da6`)
- Pack date: 2026-11-21

## Vendored packages

| Package                      | Version | License        | Role in web build            |
| ---------------------------- | ------- | -------------- | ---------------------------- |
| `@dreamerbird/camera-studio` | 1.0.1   | Apache-2.0     | direct dep (stage feature)   |
| `@dreamerbird/core`          | 1.0.1   | Apache-2.0     | direct dep                   |
| `@dreamerbird/r3f`           | 1.0.1   | Apache-2.0     | direct dep                   |
| `@dreamerbird/studio`        | 1.0.1   | AGPL-3.0-only  | direct dep                   |
| `@dreamerbird/dataverse`     | 1.0.1   | Apache-2.0     | transitive (core/studio/…)   |
| `@dreamerbird/react`         | 1.0.1   | Apache-2.0     | transitive (camera-studio)   |
| `@dreamerbird/utils`         | 0.7.0   | Apache-2.0     | transitive (studio source)   |
| `@dreamerbird/saaz`          | 1.0.1   | Apache-2.0     | transitive (studio source)   |
| `@dreamerbird/sync-server`   | 1.0.0   | none declared* | transitive (studio source)   |

* `@dreamerbird/sync-server` declares no `license` field; only its
  `src/state/schema.ts` is part of the web bundle. See the theatre repo for
  terms.

`@dreamerbird/threeik` (camera-studio dependency) is **not** vendored: it is
published to the npm registry and pinned at `0.2.1` by camera-studio's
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
paths), with three subpath exceptions matching theatre's tsconfig mappings:
`camera-studio/library-source`, `camera-studio/contract-tests`, and
`r3f/dist/extension`.

Because theatre resolves these packages' external dependencies via monorepo
hoisting (which does not exist in a consumer), each tarball's `dependencies`
were augmented with the exact versions of the externals its in-graph sources
actually import (e.g. `styled-components`, `reakit`, `lodash-es`, `zustand`).
The augmentation is encoded in `repack.mjs`.

## Re-vendoring (e.g. after theatre updates)

Prereqs: the theatre repo checked out at the desired commit, with `dist/`
built (`pnpm -r build` or theatre's own release flow).

```bash
# from the DreamLoom repo root
node vendor/dreamerbird/repack.mjs /path/to/theatre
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
