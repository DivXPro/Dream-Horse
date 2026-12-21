# UE5 mannequins

Manny and Quinn are derived from the UE5 5.7.4 Third Person template meshes
distributed in [toyxyz_RGBMocap](https://github.com/toyxyz/toyxyz_RGBMocap/tree/main/third_party/ue5_mannequin).
See `UPSTREAM-NOTICE.md` for Epic's asset notice and source details.

The original mesh and reference skeleton were converted to `manny.glb` and
`quinn.glb`. For Three.js
rendering, each vertex keeps its four largest skin weights, renormalized to
one. The smallest retained share of the original weight is approximately 66.8%
for Manny and 87.6% for Quinn, so some deformations can differ from the source.
The files contain neither textures nor animation clips. Their UE5 skeleton is
not directly compatible with the existing Mixamo animation library.

Skeleton translations and inverse bind matrices use meter units, with unit
scale on the root, to avoid oversized bone displays when imported into Blender.

`manny-mixamo.glb` and `quinn-mixamo.glb` are the models used by DreamHorse.
They are rebound to a Mixamo-compatible skeleton for the project's Mixamo
animations. Rebinding approximates the original skin weights, so deformation
can differ from the UE5 originals. The conversion script is
`apps/web/scripts/rebind-mannequins-mixamo.mjs`.
