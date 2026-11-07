# DreamLoom

Local-first drama creation system: one drama carries its episodes, script,
characters, locations and props all the way through storyboard and video
production. The editor is browser-based; its React UI uses Tiptap/Loro, persists
offline in IndexedDB, and immediately maintains structured scene and entity data.

- One shared semantic document drives both Hollywood and Asian presentation
  formats; switching formats never mutates the semantic tree, IDs or references.
- Explicit commands create/associate scenes, characters, locations and props in
  a single Loro transaction.
- Free-text parsing only produces suggestions until the user accepts them.
- The first release is Web-only and works offline after a browser reload.

## Packages

- **`@dreamloom/script-core`** — the framework-free domain core: Loro
  drama document, atomic domain commands, projections, IndexedDB storage,
  parser suggestions, and the local sync/lease boundary. No React or ProseMirror
  dependency.
- **`@dreamloom/script-react`** — the consumer-facing React package: Tiptap
  extensions, the Loro-ProseMirror bridge, `ScriptEditor` components and hooks.
  It depends on `script-core` and peers on React/Tiptap. Its package-local
  Playground is intentionally **not published**.
- **`apps/web`** — the product web application shell (not published).

## Desktop app

An Electron desktop build lives in `apps/desktop`: the same web UI served by an
embedded local server (sqlite + local asset storage in the Electron user-data
directory, loopback-only with a per-launch token).

- Build, packaging, signing and CI: [docs/desktop-packaging.md](docs/desktop-packaging.md)
- Release gates, release/rollback runbook, first-version limitations and
  user data backup: [docs/desktop-release-checklist.md](docs/desktop-release-checklist.md)

```bash
pnpm --filter @dreamloom/desktop package:mac   # unsigned local build (this machine's arch)
pnpm --filter @dreamloom/desktop test:packaged # Playwright E2E against the packaged app
```

## Commands

```bash
pnpm install                 # install all workspaces
pnpm dev                     # open the product editor app
pnpm playground              # open the script-react Playground
pnpm test                    # run core and React unit tests
pnpm test:e2e                # run Playground end-to-end tests
pnpm build                   # build both publishable packages and the Web app
```

The Playground is a verification rig inside `packages/script-react`; it
imports only the public exports of the two packages and never ships to users.

## Stage editor and the local Theatre fork

The Stage editor uses the real Theatre fork at
`/Users/huhui/Projects/theatre`. The `@dreamerbird/*` dependencies in
`apps/web/package.json` link to that checkout, and Vite resolves their sources
from the same location.

```bash
pnpm --dir /Users/huhui/Projects/theatre install
pnpm --dir /Users/huhui/Projects/theatre build:ts
pnpm install
pnpm dev
```

Rebuild the fork with `pnpm --dir /Users/huhui/Projects/theatre build:ts` after
changing it so its `dist` output is up to date as well.

Stage routes:

- `#/dramas/dreamloom/stage` — drama scene catalog
- `#/stage` — global scene and model library
- `#/stage/:sceneId` — exact scene editor URL

## UI credits

- The shared HookSidebar is adapted from
  [Rare UI's Hook Sidebar](https://www.rareui.com/components/hooksidebar), used
  under its license with attribution as required by that license.
