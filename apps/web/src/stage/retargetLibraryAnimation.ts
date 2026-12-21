import { createMapping, retargetAnimation, type Profile } from '../../../../tools/skeleton-retarget/src/index'
import {
  decodeGlb, encodeGlb, gltfSkeleton, readGltfAnimation, writeGltfAnimation,
} from '../../../../tools/skeleton-retarget/gltf/index'

export function convertLibraryAnimation(
  sourceBytes: Uint8Array,
  targetBytes: Uint8Array,
  options: { sourceProfile: Profile; targetProfile: Profile; sourceUnitScale: number },
) {
  if (!Number.isFinite(options.sourceUnitScale) || options.sourceUnitScale <= 0) throw new Error('Invalid source unit scale')
  const source = decodeGlb(sourceBytes)
  const target = decodeGlb(targetBytes)
  const sourceSkeleton = gltfSkeleton(source.json, options.sourceUnitScale)
  const targetSkeleton = gltfSkeleton(target.json)
  const mapping = createMapping(sourceSkeleton, targetSkeleton, options.sourceProfile, options.targetProfile)
  const errors = mapping.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')
  if (errors.length) throw new Error(errors.map((diagnostic) => diagnostic.message).join('; '))
  const animation = retargetAnimation(
    sourceSkeleton, targetSkeleton, mapping.pairs,
    readGltfAnimation(source.json, [source.binary], 0, options.sourceUnitScale),
    { sampleRate: 30, alignRestDirections: true },
  )
  target.json.animations = []
  return {
    bytes: encodeGlb(writeGltfAnimation(target, animation)),
    animationIndex: 0,
    duration: animation.duration,
    diagnostics: mapping.diagnostics,
  }
}
