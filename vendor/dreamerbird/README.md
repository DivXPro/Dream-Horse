# DreamBird packages in DreamHorse

DreamHorse installs `@dreamerbird/workbench`, `@dreamerbird/core` and
`@dreamerbird/r3f` at version `2.1.0` from npm. See the
[release source](https://github.com/DivXPro/DreamBird/tree/v2.1.0).

The web and desktop editors use Workbench with native modeling enabled.
The versioned pnpm patch preserves the host's local IK mode for Agent edits.
It also allows the modeling API to write during a scoped Agent command while
the host keeps interactive editing locked.
When upgrading, check the internal outline and scene aliases against the new
package layout and run the pose and stage tests.

## Assets

The web build copies the published Workbench `assets/` directory to
`/camera-studio-catalog/`. The Vite development server serves the same path.
The web and desktop editors pass that URL as `assets.baseUrl`.

Both editors register the DreamHorse model picker. Its folders, search and
built-in short names use the Workbench catalog and Workbench translations.
The host registers Japanese model names from
`apps/web/src/stage/modelNamesJa.ts` in the shared Workbench dictionary.
The picker sends a batch of selected files to Workbench so a glTF file can
resolve its accompanying buffers and textures. Workbench renders the pose
picker, model path tracks and manga preview controls in both editors.

Draco files are served from `/draco/` using `apps/web/public/draco/`.
When updating `three` or `draco3dgltf`, check that the shipped Draco files
match the runtime versions. `test/reproducible-build.test.ts` checks the two
WASM files supplied by `draco3dgltf`.

## Updating DreamBird

1. Update the three direct package pins together in `apps/web/package.json`.
2. Run `pnpm install` and retain the `pnpm-lock.yaml` changes.
3. Run `pnpm --filter @dreamloom/web build` and
   `cd apps/web && npx vitest run test/reproducible-build.test.ts`.

## License notes

Workbench 2.1.0 declares Apache-2.0. Retain the license files and third-party
notices accompanying the distributed packages and assets.
