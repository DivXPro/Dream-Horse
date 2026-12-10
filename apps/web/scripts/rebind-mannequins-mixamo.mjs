import { readFile, writeFile } from 'node:fs/promises'
import {
  Bone, BufferAttribute, Matrix4, Quaternion, Skeleton, SkinnedMesh, Vector3, Vector4, Group,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'

globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((value) => { this.result = value; this.onloadend?.() })
  }
}
const load = async (path) => {
  const bytes = await readFile(path)
  return new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '')
}
const [targetName, inputPath, animationPath, outputPath] = process.argv.slice(2)
if (!['manny', 'quinn'].includes(targetName) || !inputPath || !animationPath || !outputPath || inputPath === outputPath) {
  throw new Error('Usage: node scripts/rebind-mannequins-mixamo.mjs <manny|quinn> <ue-glb> <mixamo-animation-glb> <output-glb>')
}
const model = await load(inputPath)
const animation = await load(animationPath)
const oldRoot = model.scene
oldRoot.updateMatrixWorld(true)
let mesh
oldRoot.traverse((object) => { if (object.isSkinnedMesh) mesh = object })
if (!mesh) throw new Error('Missing skin')
for (const side of ['l', 'r']) {
  const direction = new Vector3(side === 'l' ? 1 : -1, 0, 0)
  for (const [name, child] of [[`upperarm_${side}`, `lowerarm_${side}`], [`lowerarm_${side}`, `hand_${side}`]]) {
    oldRoot.updateMatrixWorld(true)
    const bone = oldRoot.getObjectByName(name)
    const end = oldRoot.getObjectByName(child)
    const current = end.getWorldPosition(new Vector3()).sub(bone.getWorldPosition(new Vector3())).normalize()
    const rotation = new Quaternion().setFromUnitVectors(current, direction)
    const desired = rotation.multiply(bone.getWorldQuaternion(new Quaternion()))
    const parent = bone.parent.getWorldQuaternion(new Quaternion())
    bone.quaternion.copy(parent.invert().multiply(desired))
  }
}
oldRoot.updateMatrixWorld(true)
mesh.skeleton.update()
const oldBones = mesh.skeleton.bones
const skinIndex = mesh.geometry.getAttribute('skinIndex')
const skinWeight = mesh.geometry.getAttribute('skinWeight')
const geometry = mesh.geometry.clone()
const position = geometry.getAttribute('position')
const normal = geometry.getAttribute('normal')
const transformed = new Vector3()
const blendedNormal = new Vector3()
const scratch = new Vector3()
const matrix = new Matrix4()
const indices = new Vector4()
const weights = new Vector4()
for (let vertex = 0; vertex < position.count; vertex++) {
  transformed.fromBufferAttribute(position, vertex)
  mesh.applyBoneTransform(vertex, transformed)
  position.setXYZ(vertex, transformed.x, transformed.y, transformed.z)
  if (normal) {
    indices.fromBufferAttribute(skinIndex, vertex)
    weights.fromBufferAttribute(skinWeight, vertex)
    blendedNormal.set(0, 0, 0)
    for (let slot = 0; slot < 4; slot++) {
      const influence = weights.getComponent(slot)
      if (!influence) continue
      matrix.fromArray(mesh.skeleton.boneMatrices, indices.getComponent(slot) * 16)
      scratch.fromBufferAttribute(normal, vertex).transformDirection(matrix).multiplyScalar(influence)
      blendedNormal.add(scratch)
    }
    blendedNormal.normalize()
    normal.setXYZ(vertex, blendedNormal.x, blendedNormal.y, blendedNormal.z)
  }
}
const pairs = {
  Hips: 'pelvis', Spine: 'spine_01', Spine1: 'spine_03', Spine2: 'spine_05',
  Neck: 'neck_01', Head: 'head',
}
for (const [side, suffix] of [['Left', 'l'], ['Right', 'r']]) {
  Object.assign(pairs, {
    [`${side}Shoulder`]: `clavicle_${suffix}`, [`${side}Arm`]: `upperarm_${suffix}`,
    [`${side}ForeArm`]: `lowerarm_${suffix}`, [`${side}Hand`]: `hand_${suffix}`,
    [`${side}UpLeg`]: `thigh_${suffix}`, [`${side}Leg`]: `calf_${suffix}`,
    [`${side}Foot`]: `foot_${suffix}`, [`${side}ToeBase`]: `ball_${suffix}`,
  })
  for (const finger of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
    for (let index = 1; index <= 3; index++) pairs[`${side}Hand${finger}${index}`] = `${finger.toLowerCase()}_0${index}_${suffix}`
  }
}
const reverse = new Map(Object.entries(pairs).map(([mixamo, ue]) => [ue, `mixamorig${mixamo}`]))
const sourceRoot = animation.scene.getObjectByName('mixamorigHips')
if (!sourceRoot) throw new Error('Missing Mixamo skeleton')
const bones = []
function build(source, parent) {
  const bone = new Bone()
  bone.name = source.name
  bone.quaternion.copy(source.quaternion)
  const mapped = oldRoot.getObjectByName(pairs[source.name.replace(/^mixamorig/, '')])
  if (mapped) {
    const worldPosition = mapped.getWorldPosition(new Vector3())
    if (parent) {
      parent.updateWorldMatrix(true, false)
      bone.position.copy(parent.worldToLocal(worldPosition))
    } else bone.position.copy(worldPosition)
  } else {
    bone.position.copy(source.position).multiplyScalar(0.01)
  }
  if (parent) parent.add(bone)
  bone.updateWorldMatrix(true, false)
  bones.push(bone)
  for (const child of source.children) build(child, bone)
  return bone
}
const rootBone = build(sourceRoot, null)
const skeleton = new Skeleton(bones)
const newIndex = new Map(bones.map((bone, index) => [bone.name, index]))
function getMappedName(bone) {
  let current = bone
  while (current) {
    const direct = reverse.get(current.name)
    if (direct) return direct
    current = current.parent
  }
  return 'mixamorigHips'
}
const remapped = new Uint16Array(position.count * 4)
const normalized = new Float32Array(position.count * 4)
for (let vertex = 0; vertex < position.count; vertex++) {
  const influenceByBone = new Map()
  for (let slot = 0; slot < 4; slot++) {
    const weight = skinWeight.getComponent(vertex, slot)
    if (!weight) continue
    const index = newIndex.get(getMappedName(oldBones[skinIndex.getComponent(vertex, slot)]))
    if (index === undefined) throw new Error('No matching Mixamo bone')
    influenceByBone.set(index, (influenceByBone.get(index) || 0) + weight)
  }
  const entries = [...influenceByBone].sort((left, right) => right[1] - left[1])
  const total = entries.reduce((sum, entry) => sum + entry[1], 0)
  if (!total) throw new Error('Unweighted vertex')
  entries.forEach(([index, weight], slot) => {
    remapped[vertex * 4 + slot] = index
    normalized[vertex * 4 + slot] = weight / total
  })
}
geometry.setAttribute('skinIndex', new BufferAttribute(remapped, 4))
geometry.setAttribute('skinWeight', new BufferAttribute(normalized, 4))
const newMesh = new SkinnedMesh(geometry, mesh.material)
newMesh.name = targetName === 'manny' ? 'Manny' : 'Quinn'
const scene = new Group()
scene.add(rootBone, newMesh)
scene.updateMatrixWorld(true)
skeleton.calculateInverses()
newMesh.bind(skeleton)
const exported = await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: true, animations: [] })
await writeFile(outputPath, Buffer.from(exported))
console.log(JSON.stringify({ output: outputPath, bones: bones.length, vertices: position.count }))
