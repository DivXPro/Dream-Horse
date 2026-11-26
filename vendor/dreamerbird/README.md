# Theatre packages in DreamHorse

DreamHorse installs `@dreamerbird/camera-studio`, `@dreamerbird/core`,
`@dreamerbird/r3f`, and `@dreamerbird/studio` from npm. All four are pinned
at `1.4.3` in `apps/web/package.json`, with integrity checks in `pnpm-lock.yaml`.
[Theatre v1.4.3 release source](https://github.com/DivXPro/theatre/tree/v1.4.3)

The published packages include the shared Core and Studio runtime, Studio type
files, the demo model, and `@dreamerbird/camera-studio/scene-sync`. The host can
supply its scene state and options before initializing Studio. Vite consumes the
published build directly.

## Assets

The web build copies the published Camera Studio `assets/` directory to
`/camera-studio-catalog/`. The Vite development server serves the same path.
The web and desktop editors pass that URL as `assets.baseUrl`.

Draco files are served from `/draco/` using `apps/web/public/draco/`.
When updating `three` or `draco3dgltf`, check that the shipped Draco files
match the runtime versions. `test/reproducible-build.test.ts` checks the two
WASM files supplied by `draco3dgltf`.

## Updating Theatre

1. Update the four direct package pins together in `apps/web/package.json`.
2. Run `pnpm install` and retain the `pnpm-lock.yaml` changes.
3. Run `pnpm --filter @dreamloom/web build` and
   `cd apps/web && npx vitest run test/reproducible-build.test.ts`.

## License notes

`@dreamerbird/studio` is licensed under AGPL-3.0-only. DreamHorse's desktop and
web distribution must carry the applicable license notices and source offer.
Retain the license files accompanying the distributed packages.
