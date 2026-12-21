import type { Diagnostic, Skeleton } from './types'

export function validateSkeleton(skeleton: Skeleton): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  const joints = new Map<string, (typeof skeleton.joints)[number]>()
  for (const joint of skeleton.joints) {
    if (joints.has(joint.id)) {
      diagnostics.push({ severity: 'error', code: 'duplicate_id', message: `Duplicate joint ID: ${joint.id}` })
    } else {
      joints.set(joint.id, joint)
    }
    const values = [...joint.rest.translation, ...joint.rest.rotation, ...joint.rest.scale]
    const length = Math.hypot(...joint.rest.rotation)
    if (values.some((value) => !Number.isFinite(value)) || Math.abs(length - 1) > 1e-5) {
      diagnostics.push({ severity: 'error', code: 'invalid_transform', message: `Invalid rest transform: ${joint.id}` })
    }
  }
  for (const joint of skeleton.joints) {
    if (joint.parentId !== null && !joints.has(joint.parentId)) {
      diagnostics.push({ severity: 'error', code: 'missing_parent', message: `Missing parent for ${joint.id}: ${joint.parentId}` })
    }
    const seen = new Set<string>()
    let current: string | null = joint.id
    while (current !== null && joints.has(current)) {
      if (seen.has(current)) {
        diagnostics.push({ severity: 'error', code: 'cycle', message: `Cycle involving ${current}` })
        break
      }
      seen.add(current)
      current = joints.get(current)!.parentId
    }
  }
  return diagnostics
}
