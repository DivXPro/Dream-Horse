# DreamBird packages in DreamHorse

DreamHorse installs `@dreamerbird/workbench`, `@dreamerbird/core` and
`@dreamerbird/r3f` at version `2.7.0` from npm. The transitive React and
Dataverse adapters use the same release. The independent `@dreamerbird/threeik`
dependency stays at `0.4.0` as required by Workbench. See the
[release source](https://github.com/DivXPro/DreamBird/tree/v2.7.0).

The web and desktop editors use Workbench with native modeling enabled.
The versioned pnpm patch preserves the host's local IK mode for Agent edits.
It unregisters stale rigs when the active character changes. The patch also passes the
SDK write guard through join and separation. Exact edits under the interactive
lock must retain the same project-scoped Agent lease after Worker evaluation. Deploy the
modeling Worker and its ABI 24 kernel.wasm together.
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
2. Review the Workbench patch against the new release. Update the versioned patch
   and the root `pnpm.patchedDependencies` entry for any fixes still required.
3. Run `pnpm install` and retain the `pnpm-lock.yaml` changes.
4. Follow the [integration checks](../../docs/dreambird-integration.md) for the
   installed packages, browser session and production assets.

## License notes

Workbench 2.7.0 declares Apache-2.0. Retain the license files and third-party
notices accompanying the distributed packages and assets.
