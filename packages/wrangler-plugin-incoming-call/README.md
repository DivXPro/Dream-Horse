# Wrangler incoming-call plugin

The plugin draws an incoming call over the visible video and dispatches choices through accessible HTML buttons. It uses the SDK's Canvas sizing helper for high-DPI displays. Its paused GSAP timelines follow the media clock, and reduced-motion mode draws a static card.

```sh
pnpm --filter @dreamloom/wrangler-plugin-incoming-call... build
pnpm --filter @dreamloom/wrangler-plugin-runtimes build
```

Serve `dist/plugin.mjs` at `incoming-call/1.0.0/plugin.mjs` relative to the catalog. List `"gsap"` under the entry's `requires` and map it to `runtimes/gsap/3.15.1/gsap.mjs`, built by `@dreamloom/wrangler-plugin-runtimes`. Serve both as JavaScript and configure CORS for hosts on a different allowed origin.

Reference `incoming-call@1.0.0` in a film node's `interactionPlugin` with `callerName`, `avatarText`, `leftEdgeId`, and `rightEdgeId`. The edge IDs identify the decline and answer choices respectively and must be distinct. Buttons appear only for choices available at the current media time.
