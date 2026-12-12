import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { gltfSkeleton, writeGltfAnimation, type GlbDocument } from '../gltf/index'
import type { AnimationTrack } from '../src/index'

export const templates = [
  { rig: 'manny', clip: 'MM_Walk_Fwd', keys: 83, bones: 89, distance: 6.56,
    sha256: '226e6affa1682ddf630a2e7759bc8b08dae033490a0449400af18a97941440c4',
    referenceHash: '06cfcdc2577c38f8e5cad95e5dd414720ecc496d2889fcac01c6296d4f2d70b9' },
  { rig: 'quinn', clip: 'MF_Walk_Fwd', keys: 57, bones: 159, distance: 4.48,
    sha256: 'a277d4a34033b8e5b336eace9857a4abf1f255a2a4687fa1709b5a5a464ea137',
    referenceHash: 'cb9a5b713675051d855eb28c0de55c31c08213d20619d9749d6886aa889581c7' },
] as const

type Template = typeof templates[number]

function readNameMap(bytes: Buffer) {
  const summary = 28 + 20 * bytes.readUInt32LE(24)
  const table = summary + 12 + bytes.readUInt32LE(summary + 4)
  const count = bytes.readUInt32LE(table)
  let cursor = bytes.readUInt32LE(table + 4)
  return Array.from({ length: count }, () => {
    const size = bytes.readUInt32LE(cursor)
    const name = bytes.toString('utf8', cursor + 4, cursor + 3 + size)
    cursor += size + 8
    return name
  })
}

function rawTracks(bytes: Buffer, fixture: Template) {
  assert.equal(createHash('sha256').update(bytes).digest('hex'), fixture.sha256, '动作文件指纹不匹配')
  const names = readNameMap(bytes)
  function tag(name: string, type: string) {
    const marker = Buffer.alloc(16)
    marker.writeUInt32LE(names.indexOf(name), 0)
    marker.writeUInt32LE(names.indexOf(type), 8)
    return marker
  }
  function property(name: string, type: string, from: number) {
    const offset = bytes.indexOf(tag(name, type), from)
    assert.ok(offset >= from, name)
    return offset
  }
  const start = property('BoneAnimationTracks', 'ArrayProperty', 0)
  const end = start + 33 + bytes.readUInt32LE(start + 16)
  assert.equal(bytes.readUInt32LE(start + 33), fixture.bones)
  const frameRate = property('FrameRate', 'StructProperty', end)
  assert.equal(bytes.readUInt32LE(property('Numerator', 'IntProperty', frameRate) + 25), 30)
  assert.equal(bytes.readUInt32LE(property('NumberOfFrames', 'IntProperty', end) + 25), fixture.keys - 1)
  let cursor = start
  function keys(name: string, width: number) {
    const offset = property(name, 'ArrayProperty', cursor)
    assert.equal(bytes.readUInt32LE(offset + 33), fixture.keys)
    const size = bytes.readUInt32LE(offset + 53)
    assert.equal(size, fixture.keys * width * 4)
    cursor = offset + 86 + size
    assert.ok(cursor <= end)
    return Array.from({ length: fixture.keys }, (_, frame) => Array.from({ length: width }, (_, i) =>
      bytes.readFloatLE(offset + 86 + (frame * width + i) * 4)))
  }
  return Array.from({ length: fixture.bones }, () => {
    const translation = keys('PosKeys', 3)
    const rotation = keys('RotKeys', 4)
    const nameTag = property('Name', 'NameProperty', cursor)
    cursor = nameTag + 33
    assert.ok(cursor <= end)
    const index = bytes.readUInt32LE(nameTag + 25)
    assert.equal(bytes.readUInt32LE(nameTag + 29), 0)
    return { name: names[index]!, translation, rotation }
  })
}

export function templateClip(bytes: Buffer, fixture: Template, reference: GlbDocument) {
  const source = gltfSkeleton(reference.json)
  const tracks: AnimationTrack[] = []
  const times = Array.from({ length: fixture.keys }, (_, i) => i / 30)
  const byName = new Map(source.joints.map(joint => [joint.name, joint]))
  const root = byName.get('root')!
  for (const bone of rawTracks(bytes, fixture)) {
    const joint = byName.get(bone.name)
    if (!joint) continue
    const atRoot = joint.id === root.id
    const childOfRoot = joint.parentId === root.id
    const values = bone.rotation.map(q => {
      const x = -q[0]!, y = q[1]!, z = -q[2]!, w = q[3]!
      if (atRoot) return [x, z, -y, w]
      if (childOfRoot) return [x - w, y + z, z - y, w + x].map(v => v * Math.SQRT1_2)
      return [x, y, z, w]
    })
    tracks.push({ jointId: joint.id, path: 'rotation', interpolation: 'LINEAR', times, values })
    if (atRoot || bone.name === 'pelvis') {
      tracks.push({ jointId: joint.id, path: 'translation', interpolation: 'LINEAR', times,
        values: bone.translation.map(([x, y, z]) => [x!, z!, y!].map(cm => cm / 100)) })
    }
  }
  const nodes = reference.json.nodes!.map(({ name, rotation, translation, scale, children }) =>
    Object.fromEntries(Object.entries({ name, rotation, translation, scale, children }).filter(([, v]) => v !== undefined)))
  const rigName = fixture.rig === 'manny' ? 'Manny' : 'Quinn'
  const provenance = {
    source: 'https://github.com/nanojin/ue-thirdperson/blob/a2c5352b9def08186f83ae7b6cc805df06abd000/Content/Characters/Mannequins/Animations/' + rigName + '/' + fixture.clip + '.uasset',
    sha256: fixture.sha256, referenceSha256: fixture.referenceHash,
    terms: 'https://www.unrealengine.com/eula', copyright: 'Epic Games',
    sourceSkeleton: 'SK_Mannequin', sourceBoneTracks: fixture.bones, sourceSampleRate: 30,
    channels: 'Reference-matched bone rotations and root/pelvis translations',
  }
  return writeGltfAnimation({
    json: { asset: { version: '2.0' }, extras: { provenance }, nodes,
      scenes: [{ nodes: [Number(root.id)] }], scene: 0, buffers: [{ byteLength: 0 }] },
    binary: new Uint8Array(),
  }, { name: fixture.clip, duration: times.at(-1)!, tracks })
}
