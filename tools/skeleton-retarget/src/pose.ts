import { validateSkeleton } from './skeleton'
import { twistSegments } from './profiles'
import type { Joint, JointPair, Quaternion, Skeleton, Transform, Vec3 } from './types'

export type Pose = Readonly<Record<string, Transform>>
export interface PoseOptions {
  readonly rootMotion?: 'preserve' | 'in-place' | 'horizontal-in-place'
  readonly twistMode?: 'rest' | 'distribute'
  readonly translationScale?: number
  readonly alignRestDirections?: boolean
}

function multiply(left: Quaternion, right: Quaternion): Quaternion {
  const [ax, ay, az, aw] = left
  const [bx, by, bz, bw] = right
  const result: Quaternion = [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
  const length = Math.hypot(...result)
  if (!Number.isFinite(length) || length < 1e-12) throw new Error('Invalid rotation')
  return result.map((value) => value / length) as unknown as Quaternion
}

function inverse(rotation: Quaternion): Quaternion {
  return [-rotation[0], -rotation[1], -rotation[2], rotation[3]]
}

export function worldRotations(skeleton: Skeleton, pose: Pose): Map<string, Quaternion> {
  const joints = new Map(skeleton.joints.map((joint) => [joint.id, joint]))
  const result = new Map<string, Quaternion>()
  const resolve = (id: string): Quaternion => {
    const cached = result.get(id)
    if (cached) return cached
    const joint = joints.get(id)!
    const local = pose[id]?.rotation ?? joint.rest.rotation
    const world = joint.parentId === null ? local : multiply(resolve(joint.parentId), local)
    result.set(id, world)
    return world
  }
  for (const joint of skeleton.joints) resolve(joint.id)
  return result
}

function rotateVector(rotation: Quaternion, vector: readonly [number, number, number]): [number, number, number] {
  const [x, y, z, w] = rotation
  const [vx, vy, vz] = vector
  const tx = 2 * (y * vz - z * vy)
  const ty = 2 * (z * vx - x * vz)
  const tz = 2 * (x * vy - y * vx)
  return [vx + w * tx + y * tz - z * ty, vy + w * ty + z * tx - x * tz, vz + w * tz + x * ty - y * tx]
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

function difference(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

function scaled(v: Vec3, k: number): Vec3 {
  return [v[0] * k, v[1] * k, v[2] * k]
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function palmAxes(wrist: Vec3, middle: Vec3, index: Vec3, pinky: Vec3) {
  const length = difference(middle, wrist)
  const normal = cross(length, difference(pinky, index))
  const l = Math.hypot(...length), n = Math.hypot(...normal)
  if (l < 1e-8 || n < 1e-12) return
  return { forward: scaled(length, 1 / l), normal: scaled(normal, 1 / n) }
}

function alignPalm(from: NonNullable<ReturnType<typeof palmAxes>>, to: NonNullable<ReturnType<typeof palmAxes>>) {
  const swing = alignDirection(from.forward, to.forward)
  const normal = rotateVector(swing, from.normal)
  const angle = Math.atan2(dot(to.forward, cross(normal, to.normal)), dot(normal, to.normal))
  return multiply(axialRotation(to.forward, angle / 2), swing)
}

type Joints = ReadonlyMap<string, Joint>

export function jointPosition(joints: Joints, pose: Pose, id: string): Vec3 {
  let point: Vec3 = [0, 0, 0]
  let current: string | null = id
  while (current !== null) {
    const joint: Joint = joints.get(current)!
    const { translation, rotation, scale } = pose[current] ?? joint.rest
    point = add(translation, rotateVector(rotation, [point[0] * scale[0], point[1] * scale[1], point[2] * scale[2]]))
    current = joint.parentId
  }
  return point
}

export function parentSpace(joints: Joints, pose: Pose, parent: string | null, point: Vec3): Vec3 {
  if (parent === null) return point
  const joint = joints.get(parent)!
  const t = pose[parent] ?? joint.rest
  const offset = difference(parentSpace(joints, pose, joint.parentId, point), t.translation)
  const local = rotateVector(inverse(t.rotation), offset)
  if (t.scale.some(component => Math.abs(component) < 1e-12)) throw new Error(`Singular parent scale: ${parent}`)
  return [local[0] / t.scale[0], local[1] / t.scale[1], local[2] / t.scale[2]]
}

function halfTwist(delta: Quaternion, axis: Vec3) {
  const projection = dot([delta[0], delta[1], delta[2]], axis)
  const sign = delta[3] < 0 ? -1 : 1
  return Math.atan2(sign * projection, sign * delta[3])
}

function axialRotation(axis: Vec3, halfAngle: number): Quaternion {
  const [x, y, z] = scaled(axis, Math.sin(halfAngle))
  return [x, y, z, Math.cos(halfAngle)]
}

function planTwist(source: Skeleton, target: Skeleton, pairs: readonly JointPair[],
  sourceRest: Map<string, Quaternion>, targetRest: Map<string, Quaternion>) {
  const sourceSegments = twistSegments(source, pairs.map(pair => ({ ...pair, targetId: pair.sourceId })))
  const byName = new Map(sourceSegments.map(segment => [segment.joint.name.toLowerCase(), segment]))
  const mapped = new Set(pairs.map(pair => pair.targetId))
  const targetSegments = twistSegments(target, pairs)
  const targetsBySource = new Map(pairs.map(pair => [pair.sourceId, target.joints.find(joint => joint.id === pair.targetId)!]))
  const folds = new Map<string, { axis: Vec3; segments: typeof sourceSegments }>()
  for (const segment of sourceSegments) {
    const parent = targetsBySource.get(segment.parent.id), child = targetsBySource.get(segment.child.id)
    if (!parent || !child || child.parentId !== parent.id || targetSegments.some(item => item.parent.id === parent.id)) continue
    const length = Math.hypot(...child.rest.translation)
    if (length < 1e-9) continue
    const fold = folds.get(parent.id) ?? { axis: scaled(child.rest.translation, 1 / length), segments: [] }
    fold.segments.push(segment)
    folds.set(parent.id, fold)
  }
  const helpers = targetSegments.filter(segment => !mapped.has(segment.joint.id)).map(({ joint, parent, child, axis, fraction, proximal }) => {
    const authored = byName.get(joint.name.toLowerCase())
    const basis = authored && multiply(inverse(targetRest.get(joint.id)!), sourceRest.get(authored.joint.id)!)
    return { jointId: joint.id, apply(pose: Pose, result: Record<string, Transform>) {
      let rotation: Quaternion
      if (authored && basis) {
        const delta = multiply(inverse(authored.joint.rest.rotation), (pose[authored.joint.id] ?? authored.joint.rest).rotation)
        rotation = multiply(joint.rest.rotation, multiply(basis, multiply(delta, inverse(basis))))
      } else {
        const delta = proximal
          ? multiply(inverse(parent.rest.rotation), result[parent.id]!.rotation)
          : multiply(result[child.id]!.rotation, inverse(child.rest.rotation))
        const angle = halfTwist(delta, axis) * (proximal ? fraction - 1 : fraction)
        rotation = multiply(axialRotation(axis, angle), joint.rest.rotation)
      }
      result[joint.id] = { ...result[joint.id]!, rotation }
    } }
  })
  return { helpers, fold(id: string, rotation: Quaternion, pose: Pose) {
    const fold = folds.get(id)
    if (!fold) return rotation
    let sine = 0, cosine = 1
    for (const { joint, axis } of fold.segments) {
      const delta = multiply((pose[joint.id] ?? joint.rest).rotation, inverse(joint.rest.rotation))
      const angle = 2 * halfTwist(delta, axis)
      sine += Math.sin(angle)
      cosine += Math.cos(angle)
    }
    return multiply(rotation, axialRotation(fold.axis, Math.atan2(sine, cosine) / 2))
  } }
}

function restPositions(joints: Joints) {
  return new Map([...joints.keys()].map(id => [id, jointPosition(joints, {}, id)]))
}

function alignDirection(from: readonly number[], to: readonly number[]): Quaternion {
  const fromLength = Math.hypot(...from)
  const toLength = Math.hypot(...to)
  if (fromLength < 1e-9 || toLength < 1e-9) throw new Error('Cannot align zero-length bones')
  const [ax, ay, az] = from.map((value) => value / fromLength) as [number, number, number]
  const [bx, by, bz] = to.map((value) => value / toLength) as [number, number, number]
  let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx
  let w = 1 + ax * bx + ay * by + az * bz
  if (w < 1e-8) {
    if (Math.abs(ax) > Math.abs(az)) { x = -ay; y = ax; z = 0 } else { x = 0; y = -az; z = ay }
    w = 0
  }
  const length = Math.hypot(x, y, z, w)
  return [x / length, y / length, z / length, w / length]
}

export function lockFoot(joints: Joints, pose: Record<string, Transform>, thigh: Joint, shin: Joint, foot: Joint, anchor: Vec3) {
  const frame = thigh.parentId
  const position = (id: string) => parentSpace(joints, pose, frame, jointPosition(joints, pose, id))
  const hip = position(thigh.id), knee = position(shin.id), ankle = position(foot.id)
  const goal = parentSpace(joints, pose, frame, anchor)
  if (Math.hypot(...difference(goal, ankle)) < 1e-9) return
  const upper = difference(knee, hip), lower = difference(ankle, knee)
  const a = Math.hypot(...upper), b = Math.hypot(...lower)
  if (Math.min(a, b) < 1e-8) throw new Error(`Zero-length contact chain: ${foot.id}`)
  const reach = difference(goal, hip)
  const distance = Math.hypot(...reach)
  const axis = distance > 1e-9 ? scaled(reach, 1 / distance) : scaled(upper, 1 / a)
  const d = Math.min(a + b, Math.max(Math.abs(a - b), 1e-9, distance))
  const along = (a * a - b * b + d * d) / (2 * d)
  const height = Math.sqrt(Math.max(0, a * a - along * along))
  let bend = difference(upper, scaled(axis, dot(upper, axis)))
  if (Math.hypot(...bend) < 1e-9) {
    const fallback: Vec3 = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]
    bend = difference(fallback, scaled(axis, dot(fallback, axis)))
  }
  const desiredUpper = add(scaled(axis, along), scaled(bend, height / Math.hypot(...bend)))
  const desiredLower = difference(scaled(axis, d), desiredUpper)
  const upperRotation = pose[thigh.id]!.rotation
  const lowerRotation = multiply(upperRotation, pose[shin.id]!.rotation)
  const footRotation = multiply(lowerRotation, pose[foot.id]!.rotation)
  const swing = alignDirection(upper, desiredUpper)
  const nextUpper = multiply(swing, upperRotation)
  const nextLower = multiply(alignDirection(rotateVector(swing, lower), desiredLower), multiply(swing, lowerRotation))
  pose[thigh.id] = { ...pose[thigh.id]!, rotation: nextUpper }
  pose[shin.id] = { ...pose[shin.id]!, rotation: multiply(inverse(nextUpper), nextLower) }
  pose[foot.id] = { ...pose[foot.id]!, rotation: multiply(inverse(nextLower), footRotation) }
}

export function preparePoseRetarget(source: Skeleton, target: Skeleton, pairs: readonly JointPair[], options: PoseOptions) {
  const errors = [...validateSkeleton(source), ...validateSkeleton(target)].filter((item) => item.severity === 'error')
  if (errors.length) throw new Error(errors.map((item) => item.message).join('; '))
  if (!Number.isFinite(options.translationScale ?? 1) || (options.translationScale ?? 1) <= 0) throw new Error('Invalid translation scale')
  const sourceIds = new Set(source.joints.map((joint) => joint.id))
  const sourceJoints = new Map(source.joints.map((joint) => [joint.id, joint]))
  const targetJoints = new Map(target.joints.map(joint => [joint.id, joint]))
  const byTarget = new Map<string, JointPair>()
  for (const pair of pairs) {
    if (!sourceIds.has(pair.sourceId) || !targetJoints.has(pair.targetId)) throw new Error(`Invalid mapping: ${pair.semantic}`)
    if (byTarget.has(pair.targetId)) throw new Error(`Duplicate target mapping: ${pair.targetId}`)
    byTarget.set(pair.targetId, pair)
  }
  const sourceRest = worldRotations(source, {})
  const targetRest = worldRotations(target, {})
  const alignments = new Map<string, Quaternion>()
  const palms = new Map<string, (pose: Pose) => Quaternion | undefined>()
  if (options.alignRestDirections) {
    const sourcePositions = restPositions(sourceJoints)
    const targetPositions = restPositions(targetJoints)
    const semantics = new Map(pairs.map((pair) => [pair.semantic, pair]))
    for (const side of ['left', 'right']) {
      const wrist = semantics.get(side + 'Hand'), middle = semantics.get(side + 'Middle1')
      const index = semantics.get(side + 'Index1'), pinky = semantics.get(side + 'Pinky1')
      if (wrist && middle && index && pinky) {
        const targetAxes = palmAxes(targetPositions.get(wrist.targetId)!, targetPositions.get(middle.targetId)!,
          targetPositions.get(index.targetId)!, targetPositions.get(pinky.targetId)!)
        if (targetAxes) palms.set(wrist.targetId, pose => {
          const point = (pair: JointPair) => jointPosition(sourceJoints, pose, pair.sourceId)
          const current = palmAxes(point(wrist), point(middle), point(index), point(pinky))
          if (current) return multiply(alignPalm(targetAxes, current), targetRest.get(wrist.targetId)!)
        })
      }
      const chains: [string, string][] = [['Arm', 'ForeArm'], ['ForeArm', 'Hand'], ['UpLeg', 'Leg'], ['Leg', 'Foot']]
      for (const finger of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
        chains.push([`${finger}1`, `${finger}2`], [`${finger}2`, `${finger}3`])
      }
      for (const [start, end] of chains) {
        const from = semantics.get(`${side}${start}`)
        const to = semantics.get(`${side}${end}`)
        if (!from || !to) continue
        const sourceStart = sourcePositions.get(from.sourceId)!, sourceEnd = sourcePositions.get(to.sourceId)!
        const targetStart = targetPositions.get(from.targetId)!, targetEnd = targetPositions.get(to.targetId)!
        alignments.set(from.targetId, alignDirection(
          targetEnd.map((value, index) => value - targetStart[index]!),
          sourceEnd.map((value, index) => value - sourceStart[index]!),
        ))
      }
    }
  }
  const twist = options.twistMode === 'distribute' ? planTwist(source, target, pairs, sourceRest, targetRest) : undefined
  const helpers = twist?.helpers ?? []
  function solve(pose: Pose) {
    for (const [id, transform] of Object.entries(pose)) {
      if (!sourceIds.has(id) || [...transform.translation, ...transform.rotation, ...transform.scale].some((value) => !Number.isFinite(value)) ||
          Math.abs(Math.hypot(...transform.rotation) - 1) > 1e-4) throw new Error(`Invalid pose transform: ${id}`)
    }
    for (const pair of pairs) {
      if (!pose[pair.sourceId]) throw new Error(`Missing pose joint: ${pair.sourceId}`)
    }
    const sourcePose = worldRotations(source, pose)
    const targetWorld = new Map<string, Quaternion>()
    const result: Record<string, Transform> = Object.create(null)
    const resolve = (id: string): Quaternion => {
      const cached = targetWorld.get(id)
      if (cached) return cached
      const joint = targetJoints.get(id)!
      const parent = joint.parentId === null ? null : resolve(joint.parentId)
      const pair = byTarget.get(id)
      let local = joint.rest.rotation
      if (pair) {
        const delta = multiply(sourcePose.get(pair.sourceId)!, inverse(sourceRest.get(pair.sourceId)!))
        const aligned = alignments.has(id) ? multiply(alignments.get(id)!, targetRest.get(id)!) : targetRest.get(id)!
        const desired = palms.get(id)?.(pose) ?? multiply(delta, aligned)
        const rolled = twist ? twist.fold(id, desired, pose) : desired
        local = parent ? multiply(inverse(parent), rolled) : rolled
      }
      const world = parent ? multiply(parent, local) : local
      let translation: Vec3 = [...joint.rest.translation]
      if (pair?.semantic === 'hips' && options.rootMotion !== 'in-place') {
        const delta = difference(jointPosition(sourceJoints, pose, pair.sourceId), jointPosition(sourceJoints, {}, pair.sourceId))
        const motion: Vec3 = options.rootMotion === 'horizontal-in-place' ? [0, delta[1], 0] : delta
        const desired = add(jointPosition(targetJoints, {}, id), scaled(motion, options.translationScale ?? 1))
        translation = parentSpace(targetJoints, result, joint.parentId, desired)
      }
      result[id] = { translation, rotation: local, scale: [...joint.rest.scale] }
      targetWorld.set(id, world)
      return world
    }
    for (const joint of target.joints) resolve(joint.id)
    return result
  }
  return { solve, helpers }
}

export function retargetPose(source: Skeleton, target: Skeleton, pairs: readonly JointPair[], pose: Pose, options: PoseOptions = {}): Record<string, Transform> {
  const solver = preparePoseRetarget(source, target, pairs, options)
  const result = solver.solve(pose)
  for (const helper of solver.helpers) helper.apply(pose, result)
  return result
}
