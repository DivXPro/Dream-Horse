import type { Diagnostic, JointPair, MappingResult, Skeleton } from './types'
import { validateSkeleton } from './skeleton'

export type Profile = 'mixamo' | 'ue5'

const pairs: Record<string, readonly [string, string]> = {
  hips: ['Hips', 'pelvis'],
  spine: ['Spine', 'spine_01'],
  spine1: ['Spine1', 'spine_03'],
  spine2: ['Spine2', 'spine_05'],
  neck: ['Neck', 'neck_01'],
  head: ['Head', 'head'],
}
for (const [side, suffix] of [['Left', 'l'], ['Right', 'r']] as const) {
  for (const [part, ue] of [
    ['Shoulder', 'clavicle'], ['Arm', 'upperarm'], ['ForeArm', 'lowerarm'],
    ['Hand', 'hand'], ['UpLeg', 'thigh'], ['Leg', 'calf'], ['Foot', 'foot'], ['ToeBase', 'ball'],
  ] as const) {
    pairs[`${side.toLowerCase()}${part}`] = [`${side}${part}`, `${ue}_${suffix}`]
  }
  for (const finger of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
    for (let segment = 1; segment <= 3; segment++) {
      pairs[`${side.toLowerCase()}${finger}${segment}`] =
        [`${side}Hand${finger}${segment}`, `${finger.toLowerCase()}_0${segment}_${suffix}`]
    }
  }
}

const required = new Set([
  'hips', 'spine', 'head', 'leftArm', 'leftForeArm', 'leftHand',
  'rightArm', 'rightForeArm', 'rightHand', 'leftUpLeg', 'leftLeg', 'leftFoot',
  'rightUpLeg', 'rightLeg', 'rightFoot',
])

export function twistSegments(target: Skeleton, mapping: readonly JointPair[]) {
  const semantics = new Map(mapping.map(pair => [pair.semantic, pair.targetId]))
  const joints = new Map(target.joints.map(joint => [joint.id, joint]))
  const parts = {
    upperarm: ['Arm', 'ForeArm'], lowerarm: ['ForeArm', 'Hand'],
    thigh: ['UpLeg', 'Leg'], calf: ['Leg', 'Foot'],
  } as const
  return target.joints.flatMap(joint => {
    const match = /^(upperarm|lowerarm|thigh|calf)_twist_\d+_([lr])$/i.exec(joint.name)
    if (!match) return []
    const part = match[1]!.toLowerCase() as keyof typeof parts
    const side = match[2]!.toLowerCase() === 'l' ? 'left' : 'right'
    const [start, end] = parts[part]
    const parent = joints.get(semantics.get(side + start)!)
    const child = joints.get(semantics.get(side + end)!)
    if (!parent || !child || joint.parentId !== parent.id || child.parentId !== parent.id) return []
    const offset = child.rest.translation
    const length = Math.hypot(...offset)
    if (length < 1e-9) return []
    const axis = offset.map(value => value / length) as [number, number, number]
    const distance = axis.reduce((sum, value, i) => sum + value * joint.rest.translation[i]!, 0)
    return [{ joint, parent, child, axis, fraction: Math.min(1, Math.max(0, distance / length)),
      proximal: part === 'upperarm' || part === 'thigh' }]
  })
}

function find(skeleton: Skeleton, profile: Profile, name: string) {
  const normalize = (value: string) => profile === 'mixamo'
    ? value.replace(/^mixamorig[:]?/i, '').toLowerCase()
    : value.toLowerCase()
  return skeleton.joints.filter((joint) => normalize(joint.name) === normalize(name))
}

export function createMapping(source: Skeleton, target: Skeleton, sourceProfile: Profile, targetProfile: Profile): MappingResult {
  const diagnostics: Diagnostic[] = [...validateSkeleton(source), ...validateSkeleton(target)]
  const mapping: JointPair[] = []
  for (const [semantic, names] of Object.entries(pairs)) {
    const sourceMatches = find(source, sourceProfile, names[sourceProfile === 'mixamo' ? 0 : 1])
    const targetMatches = find(target, targetProfile, names[targetProfile === 'mixamo' ? 0 : 1])
    if (sourceMatches.length > 1 || targetMatches.length > 1) {
      diagnostics.push({ severity: 'error', code: 'ambiguous_joint', semantic, message: `Ambiguous joint: ${semantic}` })
    } else if (sourceMatches.length === 1 && targetMatches.length === 1) {
      mapping.push({ semantic, sourceId: sourceMatches[0]!.id, targetId: targetMatches[0]!.id })
    } else if (required.has(semantic)) {
      diagnostics.push({ severity: 'error', code: 'missing_joint', semantic, message: `Required joint missing: ${semantic}` })
    } else if (/^(left|right)(Thumb|Index|Middle|Ring|Pinky)[123]$/.test(semantic) &&
      (sourceMatches.length === 1 || targetMatches.length === 1)) {
      diagnostics.push({ severity: 'warning', code: 'unmatched_finger', semantic, message: `Finger joint missing on one skeleton: ${semantic}` })
    }
  }
  for (const [label, skeleton] of [['source', source], ['target', target]] as const) {
    const supported = new Set(twistSegments(skeleton, label === 'target' ? mapping :
      mapping.map(pair => ({ ...pair, targetId: pair.sourceId }))).map(segment => segment.joint.id))
    for (const joint of skeleton.joints) {
      if (/twist/i.test(joint.name) && !supported.has(joint.id)) {
        diagnostics.push({ severity: 'warning', code: 'unsupported_twist', message: `Twist distribution is not supported for ${label} joint: ${joint.id}` })
      }
    }
  }
  for (const side of ['left', 'right']) {
    const names = new Set(mapping.map(pair => pair.semantic))
    if (names.has(side + 'Foot') && (!names.has(side + 'UpLeg') || !names.has(side + 'Leg'))) {
      diagnostics.push({ severity: 'warning', code: 'unsupported_foot_contact', message: `Missing leg mapping for ${side} foot contact` })
    }
  }
  return { pairs: mapping, diagnostics }
}
