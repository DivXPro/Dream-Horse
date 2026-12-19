# DreamBird SDK candidate

The workspace pins Workbench, Core, R3F, React and Dataverse 2.10.0-rc.1 via
repo-relative tarballs and SHA-512 in pnpm-lock.yaml. The Workbench archive
includes the async shared authority from DreamBird commit
`b2467ec7f05ea859d938c4bb20f239948fa76676` on top of `19453e84`.
The versioned host patch also includes the component-curve changes from DreamBird `284347f5` in both the UI modules and the collaboration bundle.
This candidate is not an npm release. Keep the host patch and the archive
digests together. See [migration and rollback](../../docs/dreambird-integration.md#候选迁移与回滚).

The web and desktop editors use Workbench with native modeling enabled.
The versioned pnpm patch preserves the host's local IK mode for Agent edits.
It unregisters stale rigs when the active character changes. The patch also passes the
SDK write guard through join and separation. Exact edits under the interactive
lock must retain the same project-scoped Agent lease after Worker evaluation. Deploy the
modeling Worker and its matching kernel.wasm together (ABI 24 for production 2.7.0;
ABI 25 with worker 26 for the 2.10.0-rc.1 candidate).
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

1. Update the three direct package pins together and update server and stage-runtime pins as well.
2. Review the Workbench patch against the new release. Update the versioned patch
   and the root `pnpm.patchedDependencies` entry for any fixes still required.
3. Run `pnpm install` and retain the `pnpm-lock.yaml` changes.
4. Follow the [integration checks](../../docs/dreambird-integration.md) for the
   installed packages, browser session and production assets.

## License notes

Workbench declares Apache-2.0. Retain the license files and third-party
notices accompanying the distributed packages and assets.
