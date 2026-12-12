import { jointPosition, lockFoot, preparePoseRetarget } from './pose'
import type { PoseOptions } from './pose'
import type { Joint, JointPair, Quaternion, Skeleton, Transform, Vec3 } from './types'

export interface AnimationTrack {
  readonly jointId: string
  readonly path: 'rotation' | 'translation' | 'scale'
  readonly interpolation: 'LINEAR' | 'STEP' | 'CUBICSPLINE'
  readonly times: readonly number[]
  readonly values: readonly (readonly number[])[]
}
export interface Animation {
  readonly name: string
  readonly duration: number
  readonly tracks: readonly AnimationTrack[]
}
export interface AnimationOptions extends PoseOptions {
  readonly sampleRate: number
  readonly footContacts?: readonly { readonly foot: 'left' | 'right'; readonly start: number; readonly end: number }[]
}

const restScaleRelativeTolerance = 1e-6
const restTranslationToleranceMeters = 1e-6

function matchesRestTranslation(track: AnimationTrack, joint: Joint, joints: ReadonlyMap<string, Joint>) {
  const rest = joint.rest.translation
  const first = track.values[0]!
  if (first.every((value, i) => Math.fround(value) === Math.fround(rest[i]!)) &&
      track.values.every(key => key.every((value, i) => value === first[i]))) return true

  let maxParentScale = 1
  let parent = joint.parentId
  while (parent !== null) {
    const ancestor = joints.get(parent)!
    maxParentScale *= Math.max(...ancestor.rest.scale.map(Math.abs)) || 1
    parent = ancestor.parentId
  }
  return track.values.every(key =>
    Math.hypot(key[0]! - rest[0], key[1]! - rest[1], key[2]! - rest[2]) * maxParentScale <= restTranslationToleranceMeters)
}

function contactLocks(target: Skeleton, pairs: readonly JointPair[], duration: number, intervals: NonNullable<AnimationOptions['footContacts']>) {
  const joints = new Map(target.joints.map(joint => [joint.id, joint]))
  const semantics = new Map(pairs.map(pair => [pair.semantic, joints.get(pair.targetId)]))
  const ends = new Map<string, number>()
  return [...intervals].sort((a, b) => a.start - b.start).map(({ foot: side, start, end }) => {
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= end || end > duration ||
        start <= (ends.get(side) ?? -Infinity)) throw new Error(`Invalid or overlapping foot contact: ${side}`)
    ends.set(side, end)
    const thigh = semantics.get(side + 'UpLeg'), shin = semantics.get(side + 'Leg'), foot = semantics.get(side + 'Foot')
    if (!thigh || !shin || !foot || shin.parentId !== thigh.id || foot.parentId !== shin.id) {
      throw new Error(`Missing direct leg chain for foot contact: ${side}`)
    }
    if (thigh.rest.scale.some(value => Math.abs(value / thigh.rest.scale[0] - 1) > 2e-5) || thigh.rest.scale[0] <= 0) {
      throw new Error(`Foot contact requires positive uniform thigh scale: ${side}`)
    }
    let anchor: Vec3
    return { start, end, apply(time: number, pose: Record<string, Transform>) {
      if (time < start || time > end) return
      if (time === start) anchor = jointPosition(joints, pose, foot.id)
      else lockFoot(joints, pose, thigh, shin, foot, anchor)
    } }
  })
}

function sample(track: AnimationTrack, time: number): readonly number[] {
  let index = 0
  while (index + 1 < track.times.length && track.times[index + 1]! <= time) index++
  const first = track.values[index]!
  if (track.interpolation === 'STEP' || index === track.times.length - 1) return first
  const second = track.values[index + 1]!
  const amount = Math.max(0, Math.min(1, (time - track.times[index]!) / (track.times[index + 1]! - track.times[index]!)))
  if (track.path !== 'rotation') return first.map((value, component) => value + (second[component]! - value) * amount)
  let dot = first.reduce((sum, value, component) => sum + value * second[component]!, 0)
  const sign = dot < 0 ? -1 : 1
  dot = Math.min(1, Math.max(-1, dot * sign))
  const angle = Math.acos(dot)
  const divisor = Math.sin(angle)
  const left = divisor < 1e-7 ? 1 - amount : Math.sin((1 - amount) * angle) / divisor
  const right = divisor < 1e-7 ? amount : Math.sin(amount * angle) / divisor
  const value = first.map((component, index) => component * left + second[index]! * right * sign)
  const length = Math.hypot(...value)
  return value.map((component) => component / length)
}

export function retargetAnimation(source: Skeleton, target: Skeleton, pairs: readonly JointPair[], clip: Animation, options: AnimationOptions): Animation {
  if (!Number.isFinite(options.sampleRate) || options.sampleRate <= 0 || options.sampleRate > 240 ||
      !Number.isFinite(clip.duration) || clip.duration < 0 || clip.duration * options.sampleRate > 1_000_000) {
    throw new Error('Invalid duration or sample rate')
  }
  const joints = new Map(source.joints.map((joint) => [joint.id, joint]))
  const solver = preparePoseRetarget(source, target, pairs, options)
  const seen = new Set<string>()
  const animated: AnimationTrack[] = []
  const translationJoints = new Set<string>()
  for (const pair of pairs.filter(pair => pair.semantic === 'hips')) {
    let id: string | null = pair.sourceId
    while (id !== null && !translationJoints.has(id)) {
      translationJoints.add(id)
      id = joints.get(id)?.parentId ?? null
    }
  }
  for (const track of clip.tracks) {
    const key = `${track.jointId}:${track.path}`
    const joint = joints.get(track.jointId)
    if (!joint || seen.has(key) || !['LINEAR', 'STEP'].includes(track.interpolation) ||
        !['rotation', 'translation', 'scale'].includes(track.path) ||
        !track.times.length || track.times.length !== track.values.length ||
        track.times.some((time, index) => !Number.isFinite(time) || time < 0 || time > clip.duration || (index > 0 && time <= track.times[index - 1]!)) ||
        track.values.some((value) => value.length !== (track.path === 'rotation' ? 4 : 3) || value.some((item) => !Number.isFinite(item)) ||
          (track.path === 'rotation' && Math.abs(Math.hypot(...value) - 1) > 1e-4))) {
      throw new Error(`Unsupported or invalid animation track: ${key}`)
    }
    seen.add(key)
    if (track.path === 'scale') {
      if (!track.values.every(key => key.every((value, i) =>
        Math.abs(value - joint.rest.scale[i]!) <= restScaleRelativeTolerance * Math.abs(joint.rest.scale[i]!)))) {
        throw new Error(`Unsupported or invalid animation track: ${key}`)
      }
      continue
    }
    if (track.path === 'translation' && !translationJoints.has(track.jointId)) {
      if (!matchesRestTranslation(track, joint, joints)) {
        throw new Error(`Unsupported or invalid animation track: ${key}`)
      }
      continue
    }
    animated.push(track)
  }
  const contacts = contactLocks(target, pairs, clip.duration, options.footContacts ?? [])
  const samples = Array.from({ length: Math.ceil(clip.duration * options.sampleRate) + 1 }, (_, index) =>
    Math.min(index / options.sampleRate, clip.duration))
  const timeByFloat = new Map<number, number>()
  for (const time of [0, clip.duration, ...contacts.flatMap(contact => [contact.start, contact.end])]) {
    const key = Math.fround(time)
    if (timeByFloat.has(key) && timeByFloat.get(key) !== time) throw new Error('Contact boundaries coincide at float32 precision')
    timeByFloat.set(key, time)
  }
  for (const time of samples) if (!timeByFloat.has(Math.fround(time))) timeByFloat.set(Math.fround(time), time)
  const times = [...timeByFloat.values()].sort((a, b) => a - b)
  const output = pairs.flatMap((pair) => [
    { jointId: pair.targetId, path: 'rotation' as const, interpolation: 'LINEAR' as const, times, values: [] as number[][] },
    ...(pair.semantic === 'hips' ? [{ jointId: pair.targetId, path: 'translation' as const, interpolation: 'LINEAR' as const, times, values: [] as number[][] }] : []),
  ])
  for (const twist of solver.helpers) {
    output.push({ jointId: twist.jointId, path: 'rotation', interpolation: 'LINEAR', times, values: [] })
  }
  for (const time of times) {
    const pose: Record<string, Transform> = Object.fromEntries(source.joints.map((joint) => [joint.id, joint.rest]))
    for (const track of animated) {
      const original = pose[track.jointId]!
      const value = sample(track, time)
      pose[track.jointId] = track.path === 'rotation'
        ? { ...original, rotation: value as Quaternion }
        : { ...original, translation: value as unknown as Transform['translation'] }
    }
    const result = solver.solve(pose)
    for (const contact of contacts) contact.apply(time, result)
    for (const twist of solver.helpers) twist.apply(pose, result)
    for (const track of output) {
      const value = [...result[track.jointId]![track.path]]
      const previous = track.values.at(-1)
      if (track.path === 'rotation' && previous && previous.reduce((sum, item, index) => sum + item * value[index]!, 0) < 0) {
        track.values.push(value.map((item) => -item))
      } else track.values.push(value)
    }
  }
  return { name: clip.name, duration: clip.duration, tracks: output }
}
