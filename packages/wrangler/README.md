# @dreamloom/wrangler

Wrangler runs interactive films from a versioned JSON manifest. Use `@dreamloom/wrangler-player` for a browser view that renders the video, timed actions, choices, and endings. The host resolves each stable media reference to a playable URL.

## Public API

Import the ESM manifest and runtime API from `@dreamloom/wrangler`. The runtime works in Node without a DOM. The manifest currently uses `schemaVersion: 1`, independently of the package version.

```ts
function parseFilmManifest(input: unknown): FilmManifestV1
function validateFilmRelease(manifest: FilmManifestV1): readonly FilmReleaseIssue[]
function createFilmPlayer(manifest: FilmManifestV1, options?: { startAt?: NodeRef }): FilmPlayer

type NodeRef = { flowId: string; nodeId: string }
type VisitToken = { runId: symbol; visit: number }
type MediaTicket = VisitToken & { kind: 'video'; ref: NodeRef; mediaRef?: string }
type FilmInteractionIntent =
  | { type: 'choose'; edgeId: string }
  | { type: 'trigger'; actionId: string }
type FilmInteractionResult =
  | { accepted: true }
  | { accepted: false; reason: FilmInteractionRejection }

type FilmPlayerSnapshot = {
  current: NodeRef | undefined
  visitToken: VisitToken | undefined
  trail: readonly TrailEntry[]
  globalValues: Readonly<Record<string, boolean | number>>
  flowValues: Readonly<Record<string, boolean | number>>
  options: readonly FilmEdge[]
  actions: readonly FilmAction[]
  mediaTimeMs: number
  pendingChoice: FilmEdge | undefined
  pendingMedia: MediaTicket | undefined
  ending: string | undefined
  diagnostic: FilmDiagnostic | undefined
}

type FilmPlayer = {
  view(): FilmPlayerSnapshot
  choose(edgeId: string, visit: VisitToken): boolean
  updateMediaTime(ticket: MediaTicket, timeMs: number): boolean
  chooseMedia(edgeId: string, ticket: MediaTicket, timeMs: number): boolean
  triggerAction(actionId: string, ticket: MediaTicket, timeMs: number): FilmInteractionResult
  dispatch(intent: FilmInteractionIntent, ticket: MediaTicket, timeMs: number): FilmInteractionResult
  completeMedia(ticket: MediaTicket): boolean
}
```

`parseFilmManifest` checks the schema and rejects unknown versions and malformed data. It accepts drafts with missing entries or media references and drafts with dangling edges. `validateFilmRelease` checks the entire parsed manifest and returns issues with a `code` and `path`. Validate before releasing a frozen manifest and its media mapping. The publishing host can separately verify media availability and clip durations.

Create a player for each run. `startAt` initializes the run at the supplied node with the manifest's initial variable values. Render from `view()` after an event method returns `true` or `{ accepted: true }`. `updateMediaTime` stores every valid time for the active ticket and returns `true` when the available choices or actions change. Pass the current snapshot's `visitToken` to `choose` for ordinary choices, including choices shown after a video without a choice window. A choice made during a video window is stored as `pendingChoice`. The runtime commits its effects and takes the branch when the video ends.

A playable, non-ending video node can include one `action`. Its `openAtMs` is inclusive. Its optional `closeAtMs` is exclusive and defaults to the end of the clip. The action appears in `view().actions` while the window and its optional `rule` allow it. An accepted action applies its `effects` immediately, updates available choices, and keeps playback in the current clip. Each visit can accept the action once, including media retries and seeks. To limit an action across visits, use a variable in its `rule` and set that variable in its `effects`.

Both `triggerAction` and `dispatch` return structured results. Rejection reasons include `stale-media`, `invalid-time`, `window-closed`, `action-unavailable`, `condition-not-met`, `action-used`, `choice-unavailable`, and `choice-locked`. Manifests using `action` require a Wrangler build that recognizes that field in V1.

Import browser media binding from `@dreamloom/wrangler/web`. Pass a native video element and the snapshot's `pendingMedia` ticket once it has a `mediaRef`.

```ts
type MediaResolver = (ref: string, context: { signal: AbortSignal }) => string | Promise<string>
type VideoVisitStatus = 'resolving' | 'ready' | 'playing' | 'blocked' | 'failed' | 'ended'

type VideoVisitOptions = {
  ticket: MediaTicket & { mediaRef: string }
  resolveMedia: MediaResolver
  autoplay?: boolean
  onTime(ticket: MediaTicket, timeMs: number): void
  onChoose(edgeId: string, ticket: MediaTicket, timeMs: number): boolean | FilmInteractionResult
  onAction?(actionId: string, ticket: MediaTicket, timeMs: number): FilmInteractionResult
  onEnded(ticket: MediaTicket): void
  onStatus(status: VideoVisitStatus): void
}

type VideoVisitBinding = {
  play(): Promise<void>
  choose(edgeId: string): boolean
  triggerAction(actionId: string): FilmInteractionResult
  dispatch(intent: FilmInteractionIntent): FilmInteractionResult
  dispose(): void
}

function bindVideoVisit(video: HTMLVideoElement, options: VideoVisitOptions): VideoVisitBinding
```

Forward `onTime` to `updateMediaTime`, `onAction` to `triggerAction`, and `onEnded` to `completeMedia`. Forward `onChoose` to `chooseMedia` for boolean results or to `dispatch({ type: 'choose', edgeId }, ticket, timeMs)` for structured results. Use the binding's `choose`, `triggerAction`, or `dispatch` methods to capture the video position at input time. Autoplay defaults to `true`. On `blocked`, call `binding.play()` directly in the user's play-button handler.

On `failed`, dispose the binding and attach a fresh video element with the same ticket. The resolver runs again and the player retains the visit, any pending choice, and any applied action. Also dispose when switching runs or visits. Disposal cancels outstanding resolution, removes listeners, and pauses the element. An ended video can stay in place while the same visit displays its post-video choices.

## Interactive overlays

`@dreamloom/wrangler/web` exports `InteractionRenderer<Config>`, `InteractionFrame`, and `InteractionRendererHandle` for Canvas and HTML integrations.

```ts
const overlay = renderer.mount({
  container,
  config,
  dispatch: (intent) => binding.dispatch(intent),
})

overlay.update(frame)
overlay.dispose()
```

The host supplies the overlay container, renderer settings, and a dispatch callback bound to the current visit. Frame updates carry available option and action IDs and labels, media time in milliseconds, pause state, viewport dimensions in CSS pixels, device pixel ratio, and the reduced-motion preference. Supply a fresh frame as these inputs change. Dispatch `choose` with an `edgeId` or `trigger` with an `actionId`. Wrangler evaluates the interaction against the manifest and returns its result. Dispose the renderer when leaving its visit or replacing the overlay, and release its listeners, animation callbacks, and DOM.

## Run the HTML playground

With workspace dependencies installed and FFmpeg with `libvpx` on `PATH`, run from the repository root:

```sh
corepack pnpm --filter @dreamloom/wrangler playground
```

Open `http://127.0.0.1:4176`. The command builds Wrangler, the player, the SDK, the incoming-call plugin, and the GSAP runtime. It generates three silent WebM clips and stages the catalog and versioned modules under `public/wrangler-plugins/` in the fixture. The playground uses `createFilmPlayerView()` and runs without a DreamLoom server.

- Start **来电 · JS 文件** to load the Canvas call card from the versioned `plugin.mjs` module. This sample also offers the **HTML** host renderer.
- Start **来电 · Blob** to fetch the same call-card bundle as text from the playground API and import it as a Blob module. In both samples, **接听** and **拒接** lock a choice that takes effect at the end of the clip. Leaving the card unanswered leads to the missed-call ending.
- Use the controls below the screen to pause or resume, or press Space while the player has focus. Native video controls stay disabled so they cannot cover the choices.
- Switch to **走廊** to test the choice and variable behavior below.
- Choose **拿钥匙** in the lobby. The current clip keeps playing and the key state changes to `true` only at the end. After the branches merge in the hall, **打开储物柜** appears at the end of the hall clip.
- Let the lobby clip finish without choosing. The playback path shows `lobby:walked` and the locker stays unavailable.
- Select **大厅 / 拾取钥匙** and click **从此处试播**. **捡起钥匙** sets the key state to `true` during the clip. The film then continues to the hall with the locker available.
- Select **楼内 / 走廊** and click **从此处试播** to start with the initial key state.
- Check **模拟一次视频加载失败** before starting. **重试视频** reloads the current clip and leaves the playback path intact.

## Verify a standalone install

Run from the repository root with workspace dependencies installed. The fixture uses pnpm 10, Node `^20.19.0` or `>=22.12.0`, FFmpeg with `libvpx`, and the Chromium build for the workspace's Playwright version.

```sh
node scripts/with-temp-dir.mjs node scripts/test-wrangler-player-consumers.mjs --target=consumer
```

Pass `--offline` when the pnpm store already has the fixture dependencies. The script packs Wrangler, the plugin SDK, and the player and installs their tarballs into an isolated copy of the fixture. There, `pnpm build` checks TypeScript and builds the production page, and `pnpm test` runs the browser scenarios. `WRANGLER_CONSUMER_PORT` defaults to `4175`. Set `WRANGLER_CONSUMER_PRODUCTION=1` to serve the built fixture with `vite preview`.

The fixture fetches `manifest.json` at runtime. Add `?manifest=incoming-call-v2.json` to play another deployed manifest from the same application build. The version-switch test reads the harness-provided manifest and checks the requested module version and the configured caller name.

By default, the player loads `./wrangler-plugins/catalog.json` from the fixture's origin. Set `WRANGLER_PLUGIN_ORIGIN` when building the fixture to load `catalog.json` from a separate trusted origin. Pass the same value to the browser test command. The catalog and modules need CORS headers for cross-origin loading. Use `?pluginCatalog=default` to exercise the same-origin catalog with that build.

The Canvas selector is `canvas[data-testid="call-canvas"][data-animation-time]`. `data-animation-time` reports seconds since the card first appeared on that visit's media clock. The tests compare the clock and Canvas pixels across pause and resume, check that the corridor requests no GSAP module, and exercise default controls when the plugin or runtime is missing, late, or unable to represent the available inputs.
