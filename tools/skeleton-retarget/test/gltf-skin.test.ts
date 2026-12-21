import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { decodeGlb, encodeGlb, gltfSkeleton } from '../gltf/index'
import { replaceGltfSkin } from '../gltf/skin'
import { createMapping } from '../src/index'
import { GLTFLoader } from '../../../apps/web/node_modules/three/examples/jsm/loaders/GLTFLoader.js'
import { SkinnedMesh, Vector3 } from '../../../apps/web/node_modules/three/build/three.module.js'

function asset(name: string) {
  return decodeGlb(readFileSync(new URL(`../../../apps/web/public/mannequins/${name}.glb`, import.meta.url)))
}

it('replaces a real Mixamo skin with the Manny rig and preserves the original documents', async () => {
  const source = asset('quinn-mixamo')
  const target = asset('manny')
  const beforeSource = JSON.stringify(source.json)
  const beforeTarget = JSON.stringify(target.json)
  const mapping = createMapping(gltfSkeleton(source.json), gltfSkeleton(target.json), 'mixamo', 'ue5')
  expect(mapping.diagnostics.filter((item) => item.severity === 'error')).toEqual([])
  const result = replaceGltfSkin(source, target, mapping.pairs)
  const decoded = decodeGlb(encodeGlb(result.document))
  const json = decoded.json as any
  const meshNode = json.nodes.find((node: any) => node.mesh !== undefined && node.skin !== undefined)
  const skin = json.skins[meshNode.skin]
  expect(skin.joints).toHaveLength((target.json as any).skins[0].joints.length)
  expect(json.accessors[skin.inverseBindMatrices].count).toBe(skin.joints.length)
  const primitive = json.meshes[meshNode.mesh].primitives[0]
  const jointAccessor = json.accessors[primitive.attributes.JOINTS_0]
  const weightAccessor = json.accessors[primitive.attributes.WEIGHTS_0]
  const jointView = json.bufferViews[jointAccessor.bufferView]
  const weightView = json.bufferViews[weightAccessor.bufferView]
  const binary = new DataView(decoded.binary.buffer, decoded.binary.byteOffset, decoded.binary.byteLength)
  for (let vertex = 0; vertex < jointAccessor.count; vertex++) {
    let sum = 0
    for (let slot = 0; slot < 4; slot++) {
      expect(binary.getUint16(jointView.byteOffset + vertex * 8 + slot * 2, true)).toBeLessThan(skin.joints.length)
      sum += binary.getFloat32(weightView.byteOffset + vertex * 16 + slot * 4, true)
    }
    expect(sum).toBeCloseTo(1, 5)
  }
  expect(JSON.stringify(source.json)).toBe(beforeSource)
  expect(JSON.stringify(target.json)).toBe(beforeTarget)
  const bytes = encodeGlb(result.document)
  const loaded = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, '')
  let rendered: SkinnedMesh | undefined
  loaded.scene.traverse((object) => { if ((object as SkinnedMesh).isSkinnedMesh) rendered = object as SkinnedMesh })
  expect(rendered).toBeDefined()
  const actual = rendered!
  loaded.scene.updateMatrixWorld(true)
  const position = new Vector3().fromBufferAttribute(actual.geometry.attributes.position!, 0)
  const rest = actual.applyBoneTransform(0, position.clone())
  expect(rest.distanceTo(position)).toBeLessThan(0.0001)
  const influence = actual.geometry.attributes.skinIndex!.getX(0)
  actual.skeleton.bones[influence]!.rotation.z += 0.5
  loaded.scene.updateMatrixWorld(true)
  expect(actual.applyBoneTransform(0, position.clone()).distanceTo(rest)).toBeGreaterThan(0.00001)
})

it('computes inverse binds using the source mesh and target joint world transforms', () => {
  const bytes = new Uint8Array(32)
  const view = new DataView(bytes.buffer)
  view.setUint8(8, 255)
  const source = {
    json: {
      asset: { version: '2.0' }, buffers: [{ byteLength: bytes.length, uri: 'external.bin' }],
      nodes: [{ translation: [2, 0, 0], mesh: 0, skin: 0 }, { name: 'source', translation: [2, 0, 0] }],
      scenes: [{ nodes: [0, 1] }], scene: 0,
      skins: [{ joints: [1] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }] }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 8 }, { buffer: 0, byteOffset: 8, byteLength: 4 }],
      accessors: [
        { componentType: 5126, count: 1, type: 'VEC3' },
        { bufferView: 0, componentType: 5123, count: 1, type: 'VEC4' },
        { bufferView: 1, componentType: 5121, normalized: true, count: 1, type: 'VEC4' },
      ],
    }, binary: bytes,
  }
  const target = {
    json: { asset: { version: '2.0' }, buffers: [{ byteLength: 0 }], nodes: [
      { translation: [3, 0, 0], children: [1] }, { name: 'target', translation: [0, 4, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] },
    ], skins: [{ joints: [1] }] }, binary: new Uint8Array(),
  }
  const result = replaceGltfSkin(source, target, [{ semantic: 'hips', sourceId: '1', targetId: '1' }])
  const json = result.document.json as any
  expect(json.buffers[0].uri).toBeUndefined()
  expect(json.skins).toHaveLength(1)
  const accessor = json.accessors[json.skins[json.nodes[0].skin].inverseBindMatrices]
  const offset = json.bufferViews[accessor.bufferView].byteOffset
  const output = new DataView(result.document.binary.buffer)
  expect(output.getFloat32(offset + 12 * 4, true)).toBeCloseTo(-4)
  expect(output.getFloat32(offset + 13 * 4, true)).toBeCloseTo(1)
  expect(output.getFloat32(offset + 14 * 4, true)).toBeCloseTo(0)
})

it('rejects morph targets rather than silently producing an incorrect skin', () => {
  const source = asset('quinn-mixamo')
  const target = asset('manny')
  const mesh = (source.json as any).meshes[0]
  mesh.primitives[0].targets = [{ POSITION: 0 }]
  expect(() => replaceGltfSkin(source, target, [])).toThrow(/morph/i)
})

it('rejects a source whose mesh geometry is not in the joint bind pose', () => {
  const source = asset('quinn-mixamo')
  const target = asset('manny')
  const mapping = createMapping(gltfSkeleton(source.json), gltfSkeleton(target.json), 'mixamo', 'ue5')
  const skin = (source.json as any).skins[0]
  const joint = (source.json as any).nodes[skin.joints[0]]
  joint.translation = [50, 0, 0]
  delete joint.matrix
  expect(() => replaceGltfSkin(source, target, mapping.pairs)).toThrow(/bind pose/)
})
