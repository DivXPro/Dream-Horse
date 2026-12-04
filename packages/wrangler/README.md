# @dreamloom/wrangler

Wrangler runs interactive films from a versioned JSON manifest. Use `@dreamloom/wrangler-player` for a browser view that renders the video, timed actions, choices, and endings. The host resolves each stable media reference to a playable URL.

## Public API

Import the ESM manifest and runtime API from `@dreamloom/wrangler`. The runtime works in Node without a DOM. It accepts manifest versions 1, 2, and 3 independently of the package version.

```ts
function parseFilmManifest(input: unknown): FilmManifest
function validateFilmRelease(manifest: FilmManifest): readonly FilmReleaseIssue[]
function createFilmPlayer(
  manifest: FilmManifest,
  options?: { startAt?: NodeRef; seed?: number; checkpoint?: unknown },
): FilmPlayer

type NodeRef = { flowId: string; nodeId: string }
type VisitToken = { runId: symbol; visit: number }
type MediaTicket = VisitToken & { kind: 'video'; ref: NodeRef; mediaRef?: string }
type FilmInteractionIntent =
  | { type: 'choose'; edgeId: string }
  | { type: 'trigger'; actionId: string }
  | { type: 'respond'; optionId: string }
  | { type: 'select-path'; path: string }
  | FilmChallengeIntent
type FilmInteractionResult =
  | { accepted: true; outcome?: FilmChallengeOutcome }
  | { accepted: false; reason: FilmInteractionRejection }

type FilmPlayerSnapshot = {
  current: NodeRef | undefined
  visitToken: VisitToken | undefined
  trail: readonly TrailEntry[]
  globalValues: Readonly<Record<string, boolean | number>>
  flowValues: Readonly<Record<string, boolean | number>>
  options: readonly FilmEdge[]
  pathOptions?: readonly FilmPathOption[]
  interactionPath?: FilmInteractionPath
  actions: readonly FilmAction[]
  mediaTimeMs: number
  pendingChoice: FilmEdge | undefined
  selectedFollowUpId?: string
  pendingMedia: MediaTicket | undefined
  mediaEnded?: true
  challenge?: FilmChallengeSnapshot
  ending: string | undefined
  diagnostic: FilmDiagnostic | undefined
}

type FilmPlayer = {
  view(): FilmPlayerSnapshot
  choose(edgeId: string, visit: VisitToken): boolean
  updateMediaTime(ticket: MediaTicket, timeMs: number): boolean
  chooseMedia(edgeId: string, ticket: MediaTicket, timeMs: number): boolean
  triggerAction(actionId: string, ticket: MediaTicket, timeMs: number): FilmInteractionResult
  openFollowUp(ticket: MediaTicket): FilmFollowUp | undefined
  openInteractionPaths(ticket: MediaTicket): boolean
  skipInteractionPaths(ticket: MediaTicket): boolean
  dispatch(intent: FilmInteractionIntent, ticket: MediaTicket, timeMs: number): FilmInteractionResult
  completeMedia(ticket: MediaTicket): boolean
  checkpoint(): FilmPlayerCheckpoint
}
```

`parseFilmManifest` checks the schema and rejects unknown versions and malformed data. It accepts drafts with missing entries or media references and drafts with dangling edges. `validateFilmRelease` checks the entire parsed manifest and returns issues with a `code` and `path`. Validate before releasing a frozen manifest and its media mapping. The publishing host can separately verify media availability and clip durations.

Create a player for each run. `startAt` initializes the run at the supplied node with the manifest's initial variable values. `updateMediaTime` stores every valid time for the active ticket and returns `true` when the available choices, actions, or challenge change. Pass the current snapshot's `visitToken` to `choose` for ordinary choices, including choices shown after a video without a choice window. A choice made during a video window is stored as `pendingChoice`. The runtime takes its branch after the video and any follow-up finish.

Call `completeMedia(ticket)` when the video ends and read `view()` again. If a legacy interaction still requires input, `completeMedia` returns `false` and the snapshot exposes `mediaEnded: true` with the same ticket. Dispatch the player's input to the runtime with that ticket and call `completeMedia` again after the interaction finishes.

A playable, non-ending video node can include one `action`. While the clip is playing, the action appears in `view().actions` when its time window and optional `rule` allow it. A standalone action whose rule matches remains available at the end of the clip until triggered. An accepted action applies its `effects` immediately and updates available choices. Each visit can accept the action once, including media retries and seeks. To limit an action across visits, use a variable in its `rule` and set that variable in its `effects`.

Both `triggerAction` and `dispatch` return structured results. Rejection reasons include `stale-media`, `invalid-time`, `window-closed`, `action-unavailable`, `condition-not-met`, `action-used`, `choice-unavailable`, and `choice-locked`. Manifests using `action` require a Wrangler build that recognizes that field in V1.

## Interaction templates

`FilmNode.interactionTemplate` identifies the node’s playback behavior. Use `choice` for an in-video branch, `choice-with-follow-up` for a branch with an additional choice group, or `action` for an in-video action on a node without a timed branch. A timed branch can also have an independent `action`. Older manifests infer the template from the node and its outgoing edges. Release validation checks an explicit template against those fields. The optional `interactionPlugin` binds a renderer by `id`, `version`, and its own presentation `config`.

For `choice-with-follow-up`, put `followUp` on each choice edge that should open the additional group. The group holds an optional `introAudioRef` and `prompt` and at least one option. Each option has a unique `id`, `label`, and optionally `audioRef` and variable `effects`. Store stable asset references for both audio fields and resolve them with the same host media resolver used for video. Existing `timeoutMs` and `defaultOptionId` fields remain readable for compatibility. Responses always require explicit input.

In DreamHorse, select the legacy follow-up template on the video node, then open its outgoing choice connection to configure the follow-up. Put response options on the answer route. Each response can set variables and use its own result route. The node’s Renderer section shows the selected component version, its presentation settings, and its choice bindings.

The browser player pauses after the primary choice, plays the opening audio, and then waits for a response. It applies the chosen response’s effects immediately. After response audio and any renderer exit finish, playback resumes at the same frame if there is video left. At the end of the clip, the selected result or primary branch takes effect. A host using the runtime directly can call `openFollowUp(ticket)` to open the group, then dispatch `respond` with an option ID for that ticket.

Use V3’s `path-choice` for multi-step components on a timed video node. `interactionPlugin.pathBindings` uses stable paths such as `answer` and `answer/parking`. A component can declare an open group with `{ path: 'answer', label: 'Answer', kind: 'group' }`; the project binding then owns the response copy with `responses: [{ id, label }]`, and every response has a matching child path binding such as `answer/parking`. Static child declarations remain readable for older components. Every path can apply `onSelectEffects` and play an `audioRef`. Each leaf binds a distinct outgoing `choice` edge with `edgeId`. The engine applies step effects at selection and follows the locked edge at the end of the clip.

Headless hosts submit `select-path` with the active media ticket, then call `openInteractionPaths(ticket)` after presenting an accepted intermediate step. Only the immediate children are offered. Call `skipInteractionPaths(ticket)` to dismiss a waiting interaction and continue with the normal continuation rules. The browser player manages these holds and uses a 30-second wait for each open group. V3 checkpoints preserve the active path and accepted effects.

## Browser media binding

Import browser media binding from `@dreamloom/wrangler/web`. Pass a native video element and the snapshot's `pendingMedia` ticket once it has a `mediaRef`.

```ts
type MediaResolver = (ref: string, context: { signal: AbortSignal }) => string | Promise<string>
type VideoVisitStatus = 'resolving' | 'ready' | 'playing' | 'blocked' | 'failed' | 'ended'

type VideoVisitOptions = {
  ticket: MediaTicket & { mediaRef: string }
  resolveMedia: MediaResolver
  autoplay?: boolean
  startAtMs?: number
  onTime(ticket: MediaTicket, timeMs: number): void
  onChoose(edgeId: string, ticket: MediaTicket, timeMs: number): boolean | FilmInteractionResult
  onAction?(actionId: string, ticket: MediaTicket, timeMs: number): FilmInteractionResult
  onChallenge?(intent: FilmChallengeIntent, ticket: MediaTicket, timeMs: number): FilmInteractionResult
  onSelectPath?(intent: FilmPathIntent, ticket: MediaTicket, timeMs: number): FilmInteractionResult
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

Forward `onTime` to `updateMediaTime`, `onAction` to `triggerAction`, and `onEnded` to `completeMedia`. Forward `onChoose` to `chooseMedia` for boolean results or to `dispatch({ type: 'choose', edgeId }, ticket, timeMs)` for structured results. Forward `onSelectPath` to `dispatch` with the path intent. Use the binding's `choose`, `triggerAction`, or `dispatch` methods to capture the video position at input time. After `ended`, send any remaining required input directly to the runtime with the pending ticket. Autoplay defaults to `true`. On `blocked`, call `binding.play()` directly in the user's play-button handler.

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

Open `http://127.0.0.1:4176`. The command builds the player, SDK, incoming-call plugins, and shared runtimes. It generates three silent WebM clips and stages the catalog and versioned modules under `public/wrangler-plugins/` in the fixture. The playground uses `createFilmPlayerView()` and runs without a DreamLoom server.

- Start **来电 · JS 文件** to load the Canvas call card from the versioned `plugin.mjs` module. This sample also offers the **HTML** host renderer.
- Start **来电 · Blob** to fetch the same call-card bundle as text from the playground API and import it as a Blob module.
- Start **来电 · 3D 手机** (`?station=call-3d`) to load the handset and shared Three.js runtime. **接听** plays the opening line and waits for a response. The phone lowers after the response audio. **拒接** lowers the phone immediately.
- Start **来电 · 组件路径** (`?station=call-paths`) for the 1.2.0 handset and V3 manifest. The status panel shows the effects from answering and replying before the flat choice edge is followed at clip end.
- Select **默认控件** (`?station=call-3d&callRenderer=default`) to play the same two-stage manifest with the built-in renderer. The player also uses built-in choices when WebGL is unavailable.
- In the legacy call samples, the last frame holds the call until you choose **接听** or **拒接**.
- Use the controls below the screen to pause or resume, or press Space while the player has focus. Native video controls stay disabled so they cannot cover the choices.
- Switch to **走廊** to test the choice and variable behavior below.
- Choose **拿钥匙** in the lobby. The current clip keeps playing and the key state changes to `true` only at the end. After the branches merge in the hall, **打开储物柜** appears at the end of the hall clip.
- Let the lobby clip finish, then select **走开**. The playback path shows `lobby:walked` and the locker stays unavailable.
- Select **大厅 / 拾取钥匙** and click **从此处试播**. **捡起钥匙** sets the key state to `true` during the clip. The film then continues to the hall with the locker available.
- Select **楼内 / 走廊** and click **从此处试播** to start with the initial key state.
- Check **模拟一次视频加载失败** before starting. **重试视频** reloads the current clip and leaves the playback path intact.

## Verify a standalone install

Run from the repository root with workspace dependencies installed. The fixture uses pnpm 10, Node `^20.19.0` or `>=22.12.0`, FFmpeg with `libvpx`, and the Chromium build for the workspace's Playwright version.

```sh
node scripts/with-temp-dir.mjs node scripts/test-wrangler-player-consumers.mjs --target=consumer
```

Pass `--offline` when the pnpm store already has the fixture dependencies. The script packs Wrangler, the plugin SDK, and the player and installs their tarballs into an isolated copy of the fixture. There, `pnpm build` checks TypeScript and builds the production page, and `pnpm test` runs the browser scenarios. `WRANGLER_CONSUMER_PORT` defaults to `4175`. Set `WRANGLER_CONSUMER_PRODUCTION=1` to serve the built fixture with `vite preview`.

The fixture fetches `manifest.json` or `call-3d.json` at runtime. Add `?manifest=incoming-call-v2.json` to play another deployed manifest from the same application build. The version-switch test reads the harness-provided manifest and checks the requested module version and the configured caller name.

By default, the player loads `./wrangler-plugins/catalog.json` from the fixture's origin. Set `WRANGLER_PLUGIN_ORIGIN` when building the fixture to load `catalog.json` from a separate trusted origin. Pass the same value to the browser test command. The catalog and modules need CORS headers for cross-origin loading. Use `?pluginCatalog=default` to exercise the same-origin catalog with that build.

The incoming-call canvases expose `data-animation-time` in seconds since the interaction opened on that visit's media clock. The tests compare the clock and renderer output across pause and resume, check that the corridor requests neither GSAP nor Three.js, and exercise default controls when the plugin or runtime fails.

## PIN and weighted draw

A video node can declare one `challenge` with `kind: 'unlock'` or `kind: 'draw'`. Set `id`, `label`, and `openAtMs`. Use result edges for specific outcomes and `continue` exits to route other outcomes by variables at the end of the clip.

- `unlock` takes `digits`, `maxAttempts`, a lowercase `sha256:<hex>` of the exact ASCII PIN, `successEffects`, and optional `failureEffects`. Preserve leading zeroes. A wrong PIN of the configured length consumes one attempt. A correct PIN or exhausted attempts completes the challenge.
- `draw` takes `outcomes` with unique `id`, display `label`, integer `weight`, and optional `effects`. The runtime chooses one result per visit. Optional `pity: { variableId, afterMisses, outcomeId }` uses a nonnegative integer story variable. After that many consecutive misses, the next draw awards the specified outcome. That outcome resets the counter to zero, and a weight of zero makes it available only through pity.
- V2 draw outcomes can also set `imageRef` and `resultEdgeId`. Use `fixedOutcomeId` to always award a particular outcome. Set `allowIncomplete: true` to permit leaving without drawing and configure `closeAtMs` for a video deadline or `timeoutMs` for the time after opening. `incompleteResultEdgeId` chooses the route for an unfinished draw.
- Required challenges pause on `open` and wait for completion. Both templates apply effects immediately and preserve the completed result until `close`. Playback resumes if it was playing when the hold began.

Pass `seed` to `createFilmPlayer` or `createFilmPlayerView` for reproducible draws. Save `player.checkpoint()` as JSON and pass it back as `{ checkpoint }` to `createFilmPlayer`, or call `view.restore(checkpoint)` in the browser. Checkpoints are scoped to the same manifest and carry the media position, story variables, RNG state, and current challenge state. The host owns storage. A restored challenge keeps its outcome or remaining attempts. An open optional draw with a configured timeout receives a fresh timer. Use `view.restore(checkpoint, { autoplay: false })` to keep playback paused after dismissing it.

The Playground tab **密码与抽卡** uses the default controls with a four-digit PIN and a weighted draw. Use **保存进度** and **恢复进度** to try a page reload while the interaction is open.
