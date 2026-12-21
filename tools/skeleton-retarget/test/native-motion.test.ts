import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { decodeGlb, gltfSkeleton, readGltfAnimation, type GlbDocument } from '../gltf/index'
import type { Animation, Transform } from '../src/index'
import { jointPosition } from '../src/pose'
import { prepareImport } from '../workflow/index'
import { templateClip, templates } from '../validation/template-motion'

const directory = process.env.UE5_TEMPLATE_MOTIONS
const models = process.env.UE5_REFERENCE_MODELS

function footPositions(document: GlbDocument, clip: Animation, name: string) {
  const skeleton = gltfSkeleton(document.json)
  const joints = new Map(skeleton.joints.map(joint => [joint.id, joint]))
  const foot = skeleton.joints.find(joint => joint.name === name)!
  return clip.tracks[0]!.times.map((_, frame) => {
    const pose: Record<string, Transform> = {}
    for (const track of clip.tracks) {
      const rest = pose[track.jointId] ?? joints.get(track.jointId)!.rest
      pose[track.jointId] = { ...rest, [track.path]: track.values[frame]! }
    }
    return jointPosition(joints, pose, foot.id)
  })
}

function drift(points: readonly (readonly number[])[], first: number, last: number) {
  const distances = points.slice(first, last + 1).map(point =>
    Math.hypot(...point.map((value, i) => value - points[first]![i]!)))
  return Math.max(...distances)
}

it.skipIf(!directory).each(templates)('导入原生 $clip 的膝部旋转与根位移', async fixture => {
  if (!models) throw new Error('需要 UE5_REFERENCE_MODELS 指向参考模型目录')
  const [asset, rig, target] = await Promise.all([
    readFile(join(directory!, fixture.clip + '.uasset')),
    readFile(join(models, fixture.rig + '.glb')),
    readFile(join(models, fixture.rig + '-mixamo.glb')),
  ])
  expect(createHash('sha256').update(rig).digest('hex')).toBe(fixture.referenceHash)
  const reference = decodeGlb(rig)
  const input = templateClip(asset, fixture, reference)
  const source = readGltfAnimation(input.json, [input.binary], 0)
  expect(source.duration).toBeCloseTo((fixture.keys - 1) / 30)
  const feet = footPositions(input, source, 'foot_l')
  const window = 3
  const offsets = feet.slice(0, -window).map((_, i) => drift(feet, i, i + window))
  const first = offsets.indexOf(Math.min(...offsets))
  const last = first + window
  const contact = { foot: 'left' as const, start: first / 30, end: last / 30 }
  for (const sourceReference of [undefined, reference]) {
    const session = prepareImport(input, decodeGlb(target), {
      sourceUnitScale: 1, sampleRate: 30, rootMotion: 'preserve',
      ...(sourceReference && { sourceReference, referenceUnitScale: 1, footContacts: [contact] }),
    })
    const [item] = session.items
    expect(item?.error).toBeUndefined()
    expect(item?.kind).toBe('animation')
    const output = decodeGlb(session.preview(item!.id))
    const clip = readGltfAnimation(output.json, [output.binary], 0)
    expect(clip.duration).toBeCloseTo(source.duration)
    if (sourceReference) {
      const locked = footPositions(output, clip, 'mixamorigLeftFoot')
      expect(drift(locked, first, last)).toBeLessThan(0.001)
    }
    const trackFor = (name: string, path: string) => clip.tracks.find(track =>
      output.json.nodes![Number(track.jointId)]?.name === name && track.path === path)!
    const hips = trackFor('mixamorigHips', 'translation').values
    const delta = hips.at(-1)!.map((value, i) => value - hips[0]![i]!)
    expect(Math.hypot(...delta)).toBeCloseTo(fixture.distance, 2)
    for (const side of ['Left', 'Right']) {
      const knee = trackFor('mixamorig' + side + 'Leg', 'rotation')
      expect(knee.values.length).toBeGreaterThanOrEqual(fixture.keys)
      const dots = knee.values.map(q => {
        expect(Math.hypot(...q)).toBeCloseTo(1, 4)
        return Math.abs(q.reduce((sum, x, i) => sum + x * knee.values[0]![i]!, 0))
      })
      expect(Math.min(...dots)).toBeLessThan(0.98)
    }
  }
})
