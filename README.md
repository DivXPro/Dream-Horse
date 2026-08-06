# DreamLoom

Local-first screenplay editor. A browser-based editor whose React UI uses Tiptap/Loro,
persists offline in IndexedDB, and immediately maintains structured scene and entity data.

## Packages

- `@dreamloom/screenplay-core` — framework-free domain core: Loro workspace document,
  atomic domain commands, projections, IndexedDB persistence, parser suggestions, and the
  local sync/lease boundary.
- `@dreamloom/screenplay-react` — consumer-facing React package: Tiptap extensions,
  Loro-ProseMirror bridge, `ScriptEditor` components and hooks, plus a package-local
  Playground for demos and end-to-end tests.
- `apps/web` — the product web application shell (not published).

## Workspace commands

- `pnpm install` — install all workspaces.
- `pnpm dev` — open the product editor app.
- `pnpm playground` — open the screenplay-react Playground.
- `pnpm test` — run core and React unit tests.
- `pnpm test:e2e` — run Playground end-to-end tests.
- `pnpm build` — build both publishable packages and the Web app.
