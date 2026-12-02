# @dreamloom/wrangler

Wrangler runs interactive films from a versioned JSON manifest. The host renders choices and endings and resolves each stable media reference to a playable URL.

## Public API

Import the ESM manifest and runtime API from `@dreamloom/wrangler`. The runtime works in Node without a DOM. The manifest currently uses `schemaVersion: 1`, independently of the package version.

```ts
function parseFilmManifest(input: unknown): FilmManifestV1
function validateFilmRelease(manifest: FilmManifestV1): readonly FilmReleaseIssue[]
function createFilmPlayer(manifest: FilmManifestV1, options?: { startAt?: NodeRef }): FilmPlayer

type NodeRef = { flowId: string; nodeId: string }
type VisitToken = { runId: symbol; visit: number }
type MediaTicket = VisitToken & { kind: 'video'; ref: NodeRef; mediaRef?: string }

type FilmPlayerSnapshot = {
  current: NodeRef | undefined
  visitToken: VisitToken | undefined
  trail: readonly TrailEntry[]
  globalValues: Readonly<Record<string, boolean | number>>
  flowValues: Readonly<Record<string, boolean | number>>
  options: readonly FilmEdge[]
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
  completeMedia(ticket: MediaTicket): boolean
}
```

`parseFilmManifest` checks the schema and rejects unknown versions and malformed data. It accepts drafts with missing entries or media references and drafts with dangling edges. `validateFilmRelease` checks the entire parsed manifest and returns issues with a `code` and `path`. Validate before releasing a frozen manifest and its media mapping. The publishing host can separately verify media availability and clip durations.

Create a player for each run. `startAt` initializes the run at the supplied node with the manifest's initial variable values. Render from `view()` after an event method returns `true`. Pass the current snapshot's `visitToken` to `choose` for ordinary choices, including choices shown after a video without a choice window. A choice made during a video window is stored as `pendingChoice`. The runtime commits its effects and takes the branch when the video ends.

Import browser media binding from `@dreamloom/wrangler/web`. Pass a native video element and the snapshot's `pendingMedia` ticket once it has a `mediaRef`.

```ts
type MediaResolver = (ref: string, context: { signal: AbortSignal }) => string | Promise<string>
type VideoVisitStatus = 'resolving' | 'ready' | 'playing' | 'blocked' | 'failed' | 'ended'

type VideoVisitOptions = {
  ticket: MediaTicket & { mediaRef: string }
  resolveMedia: MediaResolver
  autoplay?: boolean
  onTime(ticket: MediaTicket, timeMs: number): void
  onChoose(edgeId: string, ticket: MediaTicket, timeMs: number): boolean
  onEnded(ticket: MediaTicket): void
  onStatus(status: VideoVisitStatus): void
}

type VideoVisitBinding = {
  play(): Promise<void>
  choose(edgeId: string): boolean
  dispose(): void
}

function bindVideoVisit(video: HTMLVideoElement, options: VideoVisitOptions): VideoVisitBinding
```

Forward `onTime` to `updateMediaTime`, `onChoose` to `chooseMedia`, and `onEnded` to `completeMedia`. Call `binding.choose(edgeId)` for in-video options so the binding captures the current position in milliseconds. Autoplay defaults to `true`. On `blocked`, call `binding.play()` directly in the user's play-button handler.

On `failed`, dispose the binding and attach a fresh video element with the same ticket. The resolver runs again and the player retains the visit and any pending choice. Also dispose when switching runs or visits. Disposal cancels outstanding resolution, removes listeners, and pauses the element. An ended video can stay in place while the same visit displays its post-video choices.

## Run the HTML playground

With workspace dependencies installed and FFmpeg with `libvpx` on `PATH`, run from the repository root:

```sh
pnpm --filter @dreamloom/wrangler playground
```

Open `http://127.0.0.1:4176`. The command builds both Wrangler entries, generates three silent WebM clips, and serves the same native HTML player used by the standalone tests. The player uses Wrangler's public API and runs without a DreamLoom server.

- Start **来电** to see the call card over the film. Switch between **Canvas** and **HTML** renderers above the player. **接听** and **拒接** each lock a different choice, then the clip finishes before showing its ending. Leaving the card unanswered leads to the missed-call ending.
- Use the controls below the screen to pause or resume, or press Space while the player has focus. Native video controls stay disabled so they cannot cover the choices.
- Switch to **走廊** to test the choice and variable behavior below.
- Choose **拿钥匙** in the lobby. The current clip keeps playing and the key state changes to `true` only at the end. After the branches merge in the hall, **打开储物柜** appears at the end of the hall clip.
- Let the lobby clip finish without choosing. The playback path shows `lobby:walked` and the locker stays unavailable.
- Select **楼内 / 走廊** and click **从此处试播** to start with the initial key state.
- Check **模拟一次视频加载失败** before starting. **重试视频** reloads the current clip and leaves the playback path intact.

## Verify a standalone install

Run the following from the repository root with workspace dependencies installed. The fixture uses pnpm 10, Node `^20.19.0` or `>=22.12.0`, FFmpeg with `libvpx`, and Playwright's Chromium. Its copied project installs the tarball and its own development dependencies. Vite serves the media from the copied fixture on `127.0.0.1:4175`.

```sh
(
  set -eu
  pnpm --filter @dreamloom/wrangler build
  scratch=$(mktemp -d /tmp/dreamloom-wrangler.XXXXXX)
  pnpm -C packages/wrangler pack --pack-destination "$scratch"
  tarball="$scratch/dreamloom-wrangler-0.1.0.tgz"
  test -f "$tarball"
  tar -tzf "$tarball"
  tar -xOzf "$tarball" package/package.json

  mkdir -p "$scratch/consumer"
  cp -R packages/wrangler/test/consumer-fixture/. "$scratch/consumer/"

  cd "$scratch/consumer"
  node prepare-media.mjs
  pnpm add "file:$tarball"
  pnpm list --prod --depth 1
  node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createFilmPlayer, parseFilmManifest, validateFilmRelease } from '@dreamloom/wrangler'
import { bindVideoVisit } from '@dreamloom/wrangler/web'

const manifest = parseFilmManifest(JSON.parse(readFileSync('manifest.json', 'utf8')))
assert.deepEqual(validateFilmRelease(manifest), [])
assert.equal(createFilmPlayer(manifest).view().pendingMedia?.ref.nodeId, 'incoming')
assert.equal(typeof bindVideoVisit, 'function')
NODE
  pnpm build
  pnpm exec playwright install chromium --no-shell
  pnpm test
)
```

Confirm the archive contains `dist/index.js`, `dist/index.d.ts`, `dist/web.js`, and `dist/web.d.ts` at the declared export targets. The manifest inside the archive should declare only `zod` as a runtime dependency. Check that emitted imports resolve within the package or to that dependency. The build checks both entry declarations under strict TypeScript and bundles the installed JavaScript.

If the required dependency versions are already cached, use `pnpm add --offline --store-dir /path/to/store "file:$tarball"`. A lockfile with cached resolutions helps when the registry metadata selects newer versions. Reuse an installed Chromium matching the fixture's Playwright version to run tests offline. The tests cover all three call outcomes, the corridor choices, starting at the hall, pause and resume, and retrying a failed media resolution.
