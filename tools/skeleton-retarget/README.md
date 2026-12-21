# Skeleton retarget

Experimental TypeScript retargeting core and glTF/GLB adapter. The core has no
Three.js, file format, browser or DreamLoom dependency. The directory has its
own package configuration and is intended to move to a separate repository.

The core uses right-handed coordinates, meters and `[x, y, z, w]` unit
quaternions. Importers must normalize source and target to the same coordinate
frame. Both skeletons must be captured in their reference poses.

- `createMapping` identifies Mixamo and UE5 Manny/Quinn joints; reject a result
  with error diagnostics before converting. Finger and major limb mappings are
  included. The motion solver also handles recognized UE twist helpers.
- `retargetPose` converts rotation and root/pelvis motion. Set
  `alignRestDirections: true` when the models' limb and finger reference directions
  differ; this uses the source reference directions instead of preserving the
  target's original limb directions.
- `retargetAnimation` samples LINEAR/STEP source tracks at a caller-provided
  sample rate. Output is LINEAR; STEP transitions are approximated at the
  sampling interval. The caller chooses `translationScale` and whether root
  motion is preserved or removed.
- `remapSkinWeights` merges source influences onto mapped target joints, using
  mapped ancestors for unmatched joints and reporting each fallback. The core
  handles weights; the standalone glTF adapter also bakes and rebinds the mesh.
- `skeleton-retarget/gltf` decodes and encodes GLB, extracts node skeletons and
  animation tracks, and adds converted tracks to a single-buffer GLB. glTF JSON
  animation reading accepts buffers supplied by the caller. Sparse accessors,
  CUBICSPLINE and morph animation are unsupported. Translation is supported
  on hips and ancestors. Other translation and scale tracks must match rest.
- `replaceGltfSkin` bakes the source mesh into the supplied target reference
  pose, remaps influences and rebuilds inverse bind matrices without Three.js.
  The source needs one skinned mesh in its bind pose. Morph targets, tangents,
  extra joint sets, and required extensions are rejected by the skin adapter.

```ts
import { createMapping, retargetAnimation } from 'skeleton-retarget'
import { decodeGlb, encodeGlb, gltfSkeleton, readGltfAnimation, writeGltfAnimation } from 'skeleton-retarget/gltf'

const source = decodeGlb(sourceBytes)
const target = decodeGlb(targetBytes)
const sourceSkeleton = gltfSkeleton(source.json, 0.01)
const targetSkeleton = gltfSkeleton(target.json)
const mapping = createMapping(sourceSkeleton, targetSkeleton, 'mixamo', 'ue5')
if (mapping.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
  throw new Error('Skeleton mapping failed')
}
const animation = readGltfAnimation(source.json, [source.binary], 0, 0.01)
const converted = retargetAnimation(sourceSkeleton, targetSkeleton, mapping.pairs, animation, {
  sampleRate: 30, alignRestDirections: true,
})
const result = encodeGlb(writeGltfAnimation(target, converted))
```

The `0.01` scale above applies to the bundled Mixamo motion asset measured in
centimeters. Supply the scale from the asset's export settings. Target files
use meters. The motion API accepts left/right foot contact intervals in
seconds. The two-bone solver uses each interval's first ankle position.

Run `pnpm run preview` in this directory for the standalone local viewer.
Select a source asset and a target GLB such as `manny-mixamo.glb`. The
`skeleton-retarget/workflow` export provides `inspectAsset`, `prepareImport`
and `conversionArchive`. Models use the 65-joint Mixamo hierarchy, with
segment lengths fitted from the source. Each clip gets a separate result.
Supply a matching source reference skeleton when an animation omits the rest
hierarchy. A static posed hierarchy uses `inputKind: 'pose'` and a separate
source reference. Selecting pose mode for an animated file extracts the first
frame of each clip. Call `preview(id)` to load a result, `previewReady(id)`
after successful display, and `confirm(id)` upon user acceptance. Warnings
require successful preview before confirmation. An archive includes the original source
files, GLB result and a manifest with SHA-256 hashes and conversion parameters.

The browser [acceptance report](preview/results/验收报告.md) includes native UE5
motion measurements, side-by-side renders, and reproduction commands.

From the DreamLoom root:

```sh
node scripts/with-temp-dir.mjs vitest run --config tools/skeleton-retarget/vitest.config.ts
node scripts/with-temp-dir.mjs node node_modules/typescript/bin/tsc --noEmit -p tools/skeleton-retarget/tsconfig.json
```
