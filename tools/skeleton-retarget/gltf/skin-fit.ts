import type { Influence, JointPair, Skeleton, Vec3 } from '../src/index'
import { twistSegments } from '../src/profiles'

type Vector = [number, number, number]
type Fit = { source: Vec3; target: Vec3; axes: Vector[] }
type Anchor = { source: Vector; target: Vector; parent?: Anchor; children: Anchor[]; fit?: Fit }

const offset = (a: Vec3, b: Vec3): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const scale = (a: Vec3, s: number): Vector => [a[0] * s, a[1] * s, a[2] * s]
const cross = (a: Vec3, b: Vec3): Vector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const basis: Vector[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
const origin = (m: number[]): Vector => [m[12]!, m[13]!, m[14]!]

function segmentAxes(from: Vec3, to: Vec3, width?: [Vector, Vector]): Vector[] | undefined {
  const a = Math.hypot(...from), b = Math.hypot(...to)
  if (Math.min(a, b) < 1e-8) return
  const u = scale(from, 1 / a), v = scale(to, 1 / b)
  if (width) {
    const n = cross(u, width[0]), m = cross(v, width[1])
    if (Math.min(Math.hypot(...n), Math.hypot(...m)) > 1e-8) {
      const z = scale(n, 1 / Math.hypot(...n)), w = scale(m, 1 / Math.hypot(...m))
      const s = cross(z, u), t = cross(w, v)
      return basis.map((axis) => v.map((value, k) =>
        (value * dot(u, axis) + t[k]! * dot(s, axis) + w[k]! * dot(z, axis)) * b / a) as Vector)
    }
  }
  const c = Math.min(1, Math.max(-1, dot(u, v)))
  let axis = cross(u, v)
  const sin = Math.hypot(...axis)
  if (sin < 1e-8 && c > 0) return basis.map(e => scale(e, b / a))
  if (sin < 1e-8) axis = cross(u, Math.abs(u[0]) < 0.8 ? basis[0]! : basis[1]!)
  axis = scale(axis, 1 / Math.hypot(...axis))
  return basis.map(e => {
    const perpendicular = cross(axis, e)
    return e.map((value, k) => (value * c + perpendicular[k]! * sin + axis[k]! * dot(axis, e) * (1 - c)) * b / a) as Vector
  })
}

export function fitSkinSegments(source: Skeleton, pairs: readonly JointPair[], sourceWorld: number[][], targetWorld: number[][]) {
  const anchors = new Map<string, Anchor>()
  const semantics = new Map<string, Anchor>()
  for (const pair of pairs) {
    const anchor: Anchor = { source: origin(sourceWorld[Number(pair.sourceId)]!), target: origin(targetWorld[Number(pair.targetId)]!), children: [] }
    anchors.set(pair.sourceId, anchor)
    semantics.set(pair.semantic, anchor)
  }
  for (const [id, anchor] of anchors) {
    let parent = source.joints[Number(id)]!.parentId
    while (parent !== null && !anchors.has(parent)) parent = source.joints[Number(parent)]!.parentId
    if (parent !== null) {
      anchor.parent = anchors.get(parent)!
      anchor.parent.children.push(anchor)
    }
  }
  const fits = new Map<string, Fit>()
  const primary = new Map<Anchor, Anchor>()
  for (const [parent, child] of [['hips', 'spine'], ['spine2', 'neck']] as const) {
    const a = semantics.get(parent), b = semantics.get(child)
    if (a && b && b.parent === a) primary.set(a, b)
  }
  const resolve = (anchor: Anchor): Fit => {
    if (anchor.fit) return anchor.fit
    const child = primary.get(anchor) ?? (anchor.children.length === 1 || !anchor.parent ? anchor.children[0] : undefined)
    const axes = child && segmentAxes(offset(child.source, anchor.source), offset(child.target, anchor.target))
    anchor.fit = { source: anchor.source, target: anchor.target, axes: axes || (anchor.parent ? resolve(anchor.parent).axes : basis) }
    return anchor.fit
  }
  for (const side of ['left', 'right']) {
    const hand = semantics.get(side + 'Hand'), middle = semantics.get(side + 'Middle1')
    const index = semantics.get(side + 'Index1'), pinky = semantics.get(side + 'Pinky1')
    if (hand && middle && index && pinky) {
      const axes = segmentAxes(offset(middle.source, hand.source), offset(middle.target, hand.target),
        [offset(index.source, pinky.source), offset(index.target, pinky.target)])
      if (axes) hand.fit = { source: hand.source, target: hand.target, axes }
    }
  }
  for (const pair of pairs) fits.set(pair.targetId, resolve(anchors.get(pair.sourceId)!))
  return fits
}

export function fitMatrix(fit: Fit): number[] {
  const [x, y, z] = fit.axes as [Vector, Vector, Vector]
  const translation = fit.target.map((v, k) => v - x[k]! * fit.source[0] - y[k]! * fit.source[1] - z[k]! * fit.source[2])
  return [...x, 0, ...y, 0, ...z, 0, ...translation, 1]
}

export function twistWeights(target: Skeleton, pairs: readonly JointPair[], worlds: number[][], skinJoints: number[]) {
  const mapped = new Set(pairs.map(pair => pair.targetId))
  const allowed = new Set(skinJoints)
  const chains = new Map<string, { start: Vector; axis: Vector; stops: { id: string; distance: number }[] }>()
  for (const { parent, child, joint } of twistSegments(target, pairs)) {
    if (!allowed.has(Number(joint.id)) || mapped.has(joint.id)) continue
    const start = origin(worlds[Number(parent.id)]!)
    const segment = offset(origin(worlds[Number(child.id)]!), start)
    const length = Math.hypot(...segment)
    if (length < 1e-8) continue
    const axis = scale(segment, 1 / length)
    const distance = dot(offset(origin(worlds[Number(joint.id)]!), start), axis)
    if (distance <= 1e-6 || distance >= length) continue
    const chain = chains.get(parent.id) ?? { start, axis, stops: [{ id: parent.id, distance: 0 }] }
    chain.stops.push({ id: joint.id, distance })
    chains.set(parent.id, chain)
  }
  for (const chain of chains.values()) chain.stops.sort((a, b) => a.distance - b.distance)
  return (vertex: readonly Influence[], point: Vector): readonly Influence[] => {
    if (!vertex.some(w => chains.has(w.jointId))) return vertex
    const weights: Influence[] = []
    for (const w of vertex) {
      const chain = chains.get(w.jointId)
      if (!chain) { weights.push(w); continue }
      const distance = Math.max(0, dot(offset(point, chain.start), chain.axis))
      const upper = chain.stops.findIndex(stop => stop.distance > distance)
      const lower = chain.stops[upper < 0 ? chain.stops.length - 1 : upper - 1]!
      const next = chain.stops[upper]
      const blend = next ? (distance - lower.distance) / (next.distance - lower.distance) : 0
      weights.push({ jointId: lower.id, weight: w.weight * (1 - blend) })
      if (next && blend > 0) weights.push({ jointId: next.id, weight: w.weight * blend })
    }
    const top = weights.sort((a, b) => b.weight - a.weight).slice(0, 4)
    const total = top.reduce((sum, w) => sum + w.weight, 0)
    return top.map(w => ({ jointId: w.jointId, weight: w.weight / total }))
  }
}
