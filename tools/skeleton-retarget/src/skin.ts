import { validateSkeleton } from './skeleton'
import type { Diagnostic, JointPair, Skeleton } from './types'

export interface Influence {
  readonly jointId: string
  readonly weight: number
}
export interface WeightRemapResult {
  readonly vertices: readonly (readonly Influence[])[]
  readonly diagnostics: readonly Diagnostic[]
}

export function remapSkinWeights(source: Skeleton, target: Skeleton, pairs: readonly JointPair[], vertices: readonly (readonly Influence[])[]): WeightRemapResult {
  const errors = [...validateSkeleton(source), ...validateSkeleton(target)]
  if (errors.length) throw new Error(errors.map((item) => item.message).join('; '))
  const joints = new Map(source.joints.map((joint) => [joint.id, joint]))
  const targets = new Set(target.joints.map((joint) => joint.id))
  const mappings = new Map<string, string>()
  for (const pair of pairs) {
    if (!joints.has(pair.sourceId) || !targets.has(pair.targetId) || mappings.has(pair.sourceId)) throw new Error(`Invalid mapping: ${pair.semantic}`)
    mappings.set(pair.sourceId, pair.targetId)
  }
  const fallback = new Set<string>()
  const converted = vertices.map((vertex, vertexIndex) => {
    const combined = new Map<string, number>()
    for (const influence of vertex) {
      if (!joints.has(influence.jointId) || !Number.isFinite(influence.weight) || influence.weight < 0) throw new Error(`Invalid influence on vertex ${vertexIndex}`)
      if (influence.weight === 0) continue
      let current: string | null = influence.jointId
      while (current !== null && !mappings.has(current)) current = joints.get(current)!.parentId
      if (current === null) throw new Error(`No mapped ancestor for ${influence.jointId}`)
      if (current !== influence.jointId) fallback.add(influence.jointId)
      const mapped = mappings.get(current)!
      combined.set(mapped, (combined.get(mapped) ?? 0) + influence.weight)
    }
    const total = [...combined.values()].reduce((sum, value) => sum + value, 0)
    if (!(total > 0)) throw new Error(`Unweighted vertex ${vertexIndex}`)
    return [...combined].map(([jointId, weight]) => ({ jointId, weight: weight / total }))
      .sort((left, right) => right.weight - left.weight)
  })
  return {
    vertices: converted,
    diagnostics: [...fallback].map((id) => ({ severity: 'warning', code: 'ancestor_fallback', message: `Mapped ${id} to an ancestor` })),
  }
}
