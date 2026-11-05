# Verify: DreamLoom local-first screenplay editor

Cold-start recipe for verifying a change in this monorepo. The surfaces are the
product web app and the package-local Playground, both browser GUI.

## Build & launch

```bash
# Product web app (vite dev, port 5180)
pnpm --filter @dreamloom/web dev --host 127.0.0.1 --port 5180

# Playground (vite dev, port 4173)
pnpm --filter @dreamloom/screenplay-react playground --host 127.0.0.1 --port 4173
```

Both need `vite-plugin-wasm` + `vite-plugin-top-level-await` (configured in
`apps/web/vite.config.ts` and `packages/screenplay-react/playground/vite.config.ts`).
`build.target` must stay `esnext` or the wasm glue fails to down-level.

## Drive it

Use Playwright (`@playwright/test` resolves from the repo root) with
`headless: false` — the v1234 `chromium-headless-shell` download is blocked on
this network, so the full Chromium must run headed. A drive script:

```js
const { chromium } = require('@playwright/test')
const browser = await chromium.launch({ headless: false })
const page = await browser.newPage()
```

Run with `NODE_PATH=<repo>/node_modules node script.js` if the script lives in
`/tmp`.

Product app observations:
- Scene headings render as `[data-block-type="scene-heading"]` inside
  `[contenteditable]`; format toggle changes the root `.dl-format-*` class only
  (editor heading text must stay byte-identical).
- Type via `page.keyboard.type` after clicking into the contenteditable (not
  `locator.fill`, which bypasses ProseMirror). Edits persist across `reload`
  (IndexedDB).

Playground scenarios (`/?scenario=...`): `lock-simulator` exposes scene-lease
enforcement (`contenteditable` toggles); `sync-simulator` / `projection` expose
`projection-json`; `offline-reload` exposes `pending-update-count`.

## Gotchas

- `contenteditable` in Chromium reports `contenteditable="true"` / `"false"`.
- Session persistence keys on `session.workspaceId` — seed fixtures must carry
  the workspace ID the persistence layer is asked to use.
- Full unit/E2E suites: `pnpm test`, `pnpm lint`, `pnpm build`,
  `pnpm exec playwright test`.
