# Wrangler Plugin SDK

Export a default object satisfying `WranglerInteractionPlugin<Config>` from your browser ES module. Set `apiVersion` to `1`, validate the manifest's JSON in `parseConfig`, and create your UI in `renderer.mount(context)`. `update(frame)` receives the current media time, available actions and options, reduced-motion preference, and viewport. Use `context.dispatch` for `choose` and `trigger` intents. Remove listeners and release instance resources in `dispose`.

`getVideoRects(viewport, video, fit)` computes the full and visible video rectangles as stage-relative CSS pixels. Either rectangle can be `undefined` while dimensions are unavailable. `videoPointToStage(videoRect, { x, y })` converts normalized video coordinates to stage pixels. `resizeCanvas(canvas, viewport)` updates the Canvas backing store for the supplied device pixel ratio and returns whether the backing store changed. Set the Canvas CSS size and drawing transform in your renderer.

Declare `gsap` in the catalog entry's `requires` array to receive it as `context.runtimes.gsap`. Drive paused timelines from `frame.mediaTimeMs` and kill them during disposal. Bundle the SDK helpers your renderer uses with your plugin.
