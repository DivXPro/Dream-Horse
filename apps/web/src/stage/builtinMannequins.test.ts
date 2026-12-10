import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { AnimationClip, AnimationMixer, Quaternion, QuaternionKeyframeTrack, SkinnedMesh, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { describe, expect, test } from 'vitest'
import { createHttpLibrarySource } from './httpLibrarySource.js'
import { describeModel } from './modelCatalog.js'
import { builtinMannequins } from './builtinMannequins.js'

const fetchFn = (async () => new Response(JSON.stringify({ entries: [] }), {
  headers: { 'content-type': 'application/json' },
})) as typeof fetch

describe('built-in mannequins', () => {
  test('are available in every scene as character models', async () => {
    const source = createHttpLibrarySource({ baseUrl: '', dramaId: 'drama', fetchFn })
    const entries = await source.listEntries('model')
    expect(entries.map((entry) => entry.name)).toEqual(['Manny', 'Quinn'])
    for (const entry of entries) {
      expect(entry.kind).toBe('model')
      if (entry.kind !== 'model') throw new Error('expected model')
      expect(describeModel(entry, 'en').folder).toBe('characters')
      expect(await source.getEntry(entry.id)).toEqual(entry)
      expect(await source.getBlobUrl(entry.blobId)).toMatch(/^\/mannequins\/(manny|quinn)-mixamo\.glb$/)
      await expect(source.deleteEntry(entry.id)).rejects.toThrow('read-only')
      await expect(source.deleteBlob(entry.blobId)).rejects.toThrow('read-only')
    }
    expect(await source.listEntries('pose')).toEqual([])
  })

  test.each(['manny', 'quinn'])('%s preserves the old UE rig for existing scenes', async (name) => {
    const bytes = await readFile(resolve(process.cwd(), `public/mannequins/${name}.glb`))
    let contentHash = 0xcbf29ce484222325n
    for (const byte of bytes) contentHash = BigInt.asUintN(64, (contentHash ^ BigInt(byte)) * 0x100000001b3n)
    const source = createHttpLibrarySource({ baseUrl: '', dramaId: 'drama', fetchFn })
    const legacy = await source.getEntry(`dreamhorse-mannequin-${name}`)
    expect(legacy?.kind).toBe('model')
    expect(legacy && 'contentHash' in legacy && legacy.contentHash).toBe(contentHash.toString(16).padStart(16, '0'))
    expect(legacy && 'blobId' in legacy && await source.getBlobUrl(legacy.blobId)).toBe(`/mannequins/${name}.glb`)
    const data = new Uint8Array(bytes).buffer
    const gltf = await new GLTFLoader().parseAsync(data, '')
    let mesh: SkinnedMesh | undefined
    gltf.scene.traverse((object) => {
      if ((object as SkinnedMesh).isSkinnedMesh) mesh = object as SkinnedMesh
    })
    if (!mesh) throw new Error('Missing skinned mesh')
    const skin = mesh
    const root = gltf.scene.getObjectByName('root')
    expect(root).toBeDefined()
    expect(root!.scale.toArray()).toEqual([1, 1, 1])
    expect(skin.skeleton.bones).toHaveLength(88)
    const bone = skin.skeleton.bones.find((item) => item.name === 'lowerarm_l')
    const weightedBone = skin.skeleton.bones.find((item) => item.name === 'lowerarm_twist_01_l')
    expect(bone).toBeDefined()
    expect(weightedBone).toBeDefined()
    let rigHash = 0xcbf29ce484222325n
    const rigNames = skin.skeleton.bones.map((item) => item.name).sort().join('')
    for (const byte of new TextEncoder().encode(rigNames)) {
      rigHash = BigInt.asUintN(64, (rigHash ^ BigInt(byte)) * 0x100000001b3n)
    }
    expect(`rig-${rigHash.toString(16).padStart(16, '0')}`).toBe('rig-79f898d7e6778970')
    const boneIndex = skin.skeleton.bones.indexOf(weightedBone!)
    const indices = skin.geometry.getAttribute('skinIndex')
    const weights = skin.geometry.getAttribute('skinWeight')
    let vertex = -1
    let maxWeight = 0
    for (let index = 0; index < indices.count; index++) {
      const total = weights.getX(index) + weights.getY(index) + weights.getZ(index) + weights.getW(index)
      expect(total).toBeCloseTo(1, 4)
      if (indices.getX(index) === boneIndex && weights.getX(index) > maxWeight) {
        vertex = index
        maxWeight = weights.getX(index)
      }
    }
    expect(vertex).toBeGreaterThanOrEqual(0)
    expect(maxWeight).toBeGreaterThan(0.1)
    gltf.scene.updateMatrixWorld(true)
    for (let index = 0; index < indices.count; index += 211) {
      const position = new Vector3().fromBufferAttribute(skin.geometry.getAttribute('position'), index)
      const world = skin.applyBoneTransform(index, position.clone()).applyMatrix4(skin.matrixWorld)
      expect(world.distanceTo(position)).toBeLessThan(0.001)
    }
    const before = skin.applyBoneTransform(vertex, new Vector3().fromBufferAttribute(skin.geometry.getAttribute('position'), vertex))
    const initial = bone!.quaternion.clone()
    const target = initial.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.5))
    const clip = new AnimationClip('test', 1, [
      new QuaternionKeyframeTrack('lowerarm_l.quaternion', [0, 1], [...initial.toArray(), ...target.toArray()]),
    ])
    const mixer = new AnimationMixer(gltf.scene)
    mixer.clipAction(clip).play()
    mixer.update(0.5)
    gltf.scene.updateMatrixWorld(true)
    const after = skin.applyBoneTransform(vertex, new Vector3().fromBufferAttribute(skin.geometry.getAttribute('position'), vertex))
    expect(after.distanceTo(before)).toBeGreaterThan(0.01)
  })

  test.each(['manny', 'quinn'])('%s directly plays Mixamo animation with a skinned Mixamo skeleton', async (name) => {
    const bytes = await readFile(resolve(process.cwd(), `public/mannequins/${name}-mixamo.glb`))
    let contentHash = 0xcbf29ce484222325n
    for (const byte of bytes) contentHash = BigInt.asUintN(64, (contentHash ^ BigInt(byte)) * 0x100000001b3n)
    const entry = builtinMannequins.find((item) => item.name.toLowerCase() === name)!
    expect(entry.contentHash).toBe(contentHash.toString(16).padStart(16, '0'))
    expect(entry.rig).toBe('rig-16a71e249f45355b')
    const gltf = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '')
    let skin: SkinnedMesh | undefined
    gltf.scene.traverse((object) => { if ((object as SkinnedMesh).isSkinnedMesh) skin = object as SkinnedMesh })
    expect(skin?.skeleton.bones).toHaveLength(65)
    const xBot = await readFile(resolve(process.cwd(), 'node_modules/@dreamerbird/camera-studio/assets/models/X Bot.glb'))
    const json = JSON.parse(xBot.subarray(20, 20 + xBot.readUInt32LE(12)).toString())
    const expectedNames = json.skins[0].joints.map((index: number) => json.nodes[index].name).sort()
    expect(skin!.skeleton.bones.map((bone) => bone.name).sort()).toEqual(expectedNames)
    const indices = skin!.geometry.getAttribute('skinIndex')
    const weights = skin!.geometry.getAttribute('skinWeight')
    for (let index = 0; index < indices.count; index++) {
      expect(weights.getX(index) + weights.getY(index) + weights.getZ(index) + weights.getW(index)).toBeCloseTo(1, 4)
      expect(Math.max(indices.getX(index), indices.getY(index), indices.getZ(index), indices.getW(index))).toBeLessThan(65)
    }
    const clipBytes = await readFile(resolve(process.cwd(), 'node_modules/@dreamerbird/camera-studio/assets/animations/Mixamo Action Adventure - Walking.glb'))
    const animation = await new GLTFLoader().parseAsync(new Uint8Array(clipBytes).buffer, '')
    const clip = animation.animations[0]
    if (!clip) throw new Error('Mixamo walking animation is missing')
    const arm = gltf.scene.getObjectByName('mixamorigLeftArm')!
    const initial = arm.quaternion.clone()
    const mixer = new AnimationMixer(gltf.scene)
    mixer.clipAction(clip).play()
    mixer.setTime(0.35)
    expect(arm.quaternion.angleTo(initial)).toBeGreaterThan(0.1)
  })
})
