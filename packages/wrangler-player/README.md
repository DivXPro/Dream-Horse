# @dreamloom/wrangler-player

Mount an interactive film in an existing browser page. The video, visual interaction layer, controls, and release diagnostics share one Wrangler run.

```ts
import { createFilmPlayerView } from '@dreamloom/wrangler-player'
import '@dreamloom/wrangler-player/style.css'
import { parseFilmManifest } from '@dreamloom/wrangler'

const player = createFilmPlayerView({
  container: document.querySelector<HTMLElement>('#film')!,
  manifest: parseFilmManifest(filmManifestJson),
  resolveMedia(ref, { signal }) {
    signal.throwIfAborted()
    return mediaUrls[ref]
  },
})
```

The start button creates a run. Hosts can call `start(nodeRef)` for a trial, `restart()` for a clean replay, or `subscribe()` for a playback sidebar. Use `mountControls` to supply controls outside the video, and `dispose()` when unmounting. A host which renders its own post-video choices can use `postClipChoices: 'external'` and submit choices with the snapshot's visit token.

Plugins are resolved through `./wrangler-plugins/catalog.json` relative to the document base. For an independently hosted catalog, use `createHttpPluginCatalog` and configure the trusted plugin origins. Unavailable plugins fall back to the built-in choices and actions. The incoming-call example loads the platform's standalone GSAP module only because its catalog entry declares `requires: ["gsap"]`.

Each catalog entry selects one code source. Use `moduleUrl` for a JavaScript module endpoint, or `sourceUrl` for an endpoint returning the full source as plain text. The player checks the endpoint origin and fetches the text when it enters a node that uses the plugin, then imports it through a temporary Blob URL. Blob mode requires a self-contained ES module and a host CSP that permits Blob module imports.

Published `authoring.paramsSchema` values are validated with `json-schema-library` in the editor and release checks. It interprets the Draft 2020-12 schema without generating JavaScript, so runtime validation remains available under a CSP that blocks `eval` and `new Function`.

A host-supplied `PluginCatalog` can also return `{ loadSource, revision, requires }`. Implement `loadSource(signal)` to read source from a draft, send custom authentication headers, or extract a source string from JSON. Use a new `revision` when the source of a draft changes under the same plugin version. Both loading modes execute trusted code with access to the host page.

From the DreamLoom root, the standalone acceptance command builds and installs the published package shapes, serves the plugin and runtime artifacts independently, and runs the Chromium consumer and authoring checks.

```sh
node scripts/with-temp-dir.mjs node scripts/test-wrangler-player-consumers.mjs
```

Use `--target=consumer` or `--target=authoring` to focus the check. The script uses Corepack to run the pnpm version declared in the repository's `packageManager` field. Pass `--offline` once that pnpm version and the consumer's dependencies are cached locally. If the isolated install reports missing offline metadata, run the same command once without `--offline` to populate the cache.
