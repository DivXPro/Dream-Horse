# DreamLoom

Local-first screenplay editor. A browser-based editor whose React UI uses
Tiptap/Loro, persists offline in IndexedDB, and immediately maintains structured
scene and entity data.

- One shared semantic document drives both Hollywood and Asian presentation
  formats; switching formats never mutates the semantic tree, IDs or references.
- Explicit commands create/associate scenes, characters, locations and props in
  a single Loro transaction.
- Free-text parsing only produces suggestions until the user accepts them.
- The first release is Web-only and works offline after a browser reload.

## Packages

- **`@dreamloom/screenplay-core`** — the framework-free domain core: Loro
  workspace document, atomic domain commands, projections, IndexedDB storage,
  parser suggestions, and the local sync/lease boundary. No React or ProseMirror
  dependency.
- **`@dreamloom/screenplay-react`** — the consumer-facing React package: Tiptap
  extensions, the Loro-ProseMirror bridge, `ScriptEditor` components and hooks.
  It depends on `screenplay-core` and peers on React/Tiptap. Its package-local
  Playground is intentionally **not published**.
- **`apps/web`** — the product web application shell (not published).

## Workspace commands

```bash
pnpm install                 # install all workspaces
pnpm dev                     # open the product editor app
pnpm playground              # open the screenplay-react Playground
pnpm test                    # run core and React unit tests
pnpm test:e2e                # run Playground end-to-end tests
pnpm build                   # build both publishable packages and the Web app
```

The Playground is a verification rig inside `packages/screenplay-react`; it
imports only the public exports of the two packages and never ships to users.
