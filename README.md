# 梦马（DreamHorse）

Local-first drama creation system: one drama carries its episodes, script,
characters, sets and props all the way through storyboard and video
production. The editor is browser-based; its React UI uses Tiptap/Loro, persists
offline in IndexedDB, and immediately maintains structured scene and entity data.

- One shared semantic document drives both Hollywood and Asian presentation
  formats; switching formats never mutates the semantic tree, IDs or references.
- Explicit commands create/associate scenes, characters, sets and props in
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
pnpm package:desktop --tag=v0.2.1 # build this machine's desktop installer from the current tag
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

With `pnpm dev` on localhost, open a drama's 3D stage and send a DreamHorse chat
message in the same browser tab. The Agent can inspect and edit that stage.
Use the desktop app for agent-rendered previews, exports, and production-roll
attachments.

Agent turns have no fixed model-step limit by default; the model decides when
the work is complete. Optional per-task caps can be set with
`AGENT_STEP_BUDGET_CHAT`, `AGENT_STEP_BUDGET_STORYBOARD`, and
`AGENT_STEP_BUDGET_CAMERA_STUDIO` (`0` or unset means unlimited). When a
configured cap is reached, the transcript shows a **Continue** action that
resumes the unfinished Todo List.

## LibTV image and video generation

LibTV provides Seedream image generation and Seedance 2.5, Kling 4.0, and
MAGI-2 video generation under one supplier. Seedream 5.5 is the default
LibTV image model. The supported Seedream variants generate 1, 2, or 4
images per request and accept reference images for prompt-driven edits.
In the desktop app or a localhost web session, add LibTV under
**Settings → Models → Image and video generation** and select **Authorize
LibTV**. Approve the connection in your browser, enter the UUID of a
writable LibTV canvas, and select the models you want to enable. DreamLoom
saves and refreshes the OAuth credentials in `libtv-oauth.json` in the
data directory. Operators can set `LIBTV_OAUTH_FILE` to use a different
path or set `LIBTV_PROJECT_ID` to supply the canvas UUID.
Deployments that manage their own OAuth tokens can set `LIBTV_ACCESS_TOKEN`.

When a job uses a reference, DreamLoom uploads the original bytes and
attaches the reviewed resource to the configured canvas. Generation
uses the canvas node ID. The signed upload URL is used only to transfer
the bytes. Reference generation requires the LibTV account and gateway
to allow canvas execution.

On private deployments, pass reference bytes directly when the model accepts
them. Kling image generation sends raw Base64, and LibTV generation uses its
own canvas upload. For direct video providers that require a reachable URL,
DreamLoom publishes references through LibTV first when a LibTV connection is
configured, then through Higgsfield when reference publishing is enabled in
video settings (or `VIDEO_GEN_HIGGSFIELD_UPLOADS=1`). DreamLoom publishes the
reference at submission and can republish it once if the provider reports that
the link has expired.

## Stage editor and Theatre

The Stage editor uses the `@dreamerbird/*` Theatre fork. Running `pnpm install`
installs the pinned release from the npm registry. The source tag and upgrade
steps are recorded in the [Theatre integration guide](vendor/dreamerbird/README.md).

Stage routes:

- `#/dramas/dreamloom/stage` — drama scene catalog
- `#/stage` — global scene and model library
- `#/stage/:sceneId` — exact scene editor URL

## UI credits

- The shared HookSidebar is adapted from
  [Rare UI's Hook Sidebar](https://www.rareui.com/components/hooksidebar), used
  under its license with attribution as required by that license.
