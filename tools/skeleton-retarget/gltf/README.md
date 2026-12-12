# glTF skin replacement

`replaceGltfSkin(source, target, pairs)` is exported from `skeleton-retarget/gltf`.
Each input has the same `{ json, binary }` shape returned by `decodeGlb`.
For glTF JSON, supply the contents of its single buffer as `binary`; the
caller resolves external or data URIs. The result contains a new document and
weight-remapping diagnostics. The output buffer is embedded and can be
serialized with `encodeGlb`. Input documents and buffers are not modified.

Use `gltfSkeleton` and `createMapping` to build `pairs`, and reject mapping
errors before calling this function. Target IDs in the mapping must be joint
node indices from the target skin. The operation copies the target joint
hierarchy into the source scene, bakes positions and normals, remaps source
influences and computes inverse bind matrices. Both inputs must use the same
units and coordinate frame. The low-level API uses the supplied target's
proportions. Use the workflow API to fit a target to the source character
and convert each original animation separately.

The implementation requires one buffer per document, exactly one source
skinned mesh node, one target skin, and a source mesh in its bind pose.
It rejects shared mesh instances, required extensions, mesh compression
extensions, morph targets, tangents, additional influence sets, sparse
accessors, and target skeleton nodes carrying meshes, skins or extensions.
Joint attributes must use unsigned bytes or unsigned shorts; weights must be
float or normalized unsigned bytes/shorts. At most four influences per vertex
are supported. Missing mapped ancestors, unweighted vertices, invalid
transforms, and singular target joint transforms cause errors. Optional
extensions and unusual material or scene semantics have not been validated.
Test results visually before production use.
