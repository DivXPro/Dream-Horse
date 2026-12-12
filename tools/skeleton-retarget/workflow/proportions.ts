import type { GlbDocument } from '../gltf/index'
import type { JointPair, Skeleton, Vec3 } from '../src/index'
import { jointPosition, parentSpace, worldRotations } from '../src/pose'

export function sameRestAxes(source: Skeleton, target: Skeleton) {
  const targetByName = new Map(target.joints.map(joint => [joint.name, joint]))
  const sourceRotations = worldRotations(source, {})
  const targetRotations = worldRotations(target, {})
  return source.joints.every(joint => {
    if (!joint.name.startsWith('mixamorig')) return true
    const other = targetByName.get(joint.name)
    if (!other) return false
    const rotation = sourceRotations.get(joint.id)!
    const reference = targetRotations.get(other.id)!
    const dot = rotation.reduce((sum, value, i) => sum + value * reference[i]!, 0)
    if (Math.abs(dot) < 1 - 1e-6) return false
    if (joint.name === 'mixamorigHips') return true
    const a = joint.rest.translation, b = other.rest.translation
    const lenA = Math.hypot(...a), lenB = Math.hypot(...b)
    if (Math.min(lenA, lenB) < 1e-8) return Math.max(lenA, lenB) < 1e-8
    return a.reduce((sum, value, i) => sum + value * b[i]!, 0) / (lenA * lenB) > 1 - 1e-6
  })
}

export function relativeThighLength(source: Skeleton, target: Skeleton, pairs: readonly JointPair[]) {
  const hip = pairs.find(pair => pair.semantic === 'leftUpLeg')
  const knee = pairs.find(pair => pair.semantic === 'leftLeg')
  if (!hip || !knee) return 1
  const length = (rig: Skeleton, start: string, end: string) => {
    const byId = new Map(rig.joints.map(joint => [joint.id, joint]))
    const a = jointPosition(byId, {}, start), b = jointPosition(byId, {}, end)
    return Math.hypot(...a.map((value, index) => value - b[index]!))
  }
  return length(source, hip.sourceId, knee.sourceId) / length(target, hip.targetId, knee.targetId)
}

export function fitTargetProportions(target: GlbDocument, sourceRig: Skeleton, targetRig: Skeleton, pairs: readonly JointPair[]): GlbDocument {
  const json = structuredClone(target.json)
  const source = new Map(sourceRig.joints.map(joint => [joint.id, joint]))
  const destination = new Map(targetRig.joints.map(joint => [joint.id, joint]))
  const sourceByTarget = new Map(pairs.map(pair => [pair.targetId, pair.sourceId]))
  const hips = pairs.find(pair => pair.semantic === 'hips')!
  const ratios = new Map<string, number>()
  const length = (start: Vec3, end: Vec3) => Math.hypot(...end.map((value, axis) => value - start[axis]!))
  for (const pair of pairs) {
    const parent = destination.get(pair.targetId)!.parentId
    const sourceParent = parent && sourceByTarget.get(parent)
    if (!parent || !sourceParent) continue
    const from = length(jointPosition(source, {}, sourceParent), jointPosition(source, {}, pair.sourceId))
    const to = length(jointPosition(destination, {}, parent), jointPosition(destination, {}, pair.targetId))
    if (Math.min(from, to) < 1e-8) throw new Error('映射骨段长度为零 ' + pair.semantic)
    ratios.set(pair.targetId, from / to)
  }
  for (const joint of targetRig.joints) {
    const ratio = ratios.get(joint.id) ?? (joint.parentId && ratios.get(joint.parentId))
    let translation: readonly number[]
    if (joint.id === hips.targetId) {
      translation = parentSpace(destination, {}, joint.parentId, jointPosition(source, {}, hips.sourceId))
    } else if (ratio) {
      translation = joint.rest.translation.map(value => value * ratio)
    } else continue
    const node = json.nodes![Number(joint.id)]!
    if (node.matrix) node.matrix.splice(12, 3, ...translation)
    else node.translation = [...translation]
  }
  return { json, binary: target.binary }
}
