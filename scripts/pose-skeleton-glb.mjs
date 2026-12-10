// Reference offsets in meters. They give a mesh-free preview a recognizable
// shape. Only the original pose channels are applied to a character at install.
const nodes = []
const indices = new Map()

function joint(name, parent, translation) {
  const index = nodes.length
  nodes.push({ name: `mixamorig${name}`, translation })
  indices.set(name, index)
  if (parent) {
    const parentNode = nodes[indices.get(parent)]
    parentNode.children ??= []
    parentNode.children.push(index)
  }
}

joint('Hips', null, [0, 0.95, 0])
joint('Spine', 'Hips', [0, 0.10, 0])
joint('Spine1', 'Spine', [0, 0.12, 0])
joint('Spine2', 'Spine1', [0, 0.12, 0])
joint('Neck', 'Spine2', [0, 0.14, 0])
joint('Head', 'Neck', [0, 0.09, 0])
joint('HeadTop_End', 'Head', [0, 0.18, 0])

for (const [side, sign] of [['Left', 1], ['Right', -1]]) {
  joint(`${side}Shoulder`, 'Spine2', [sign * 0.07, 0.08, 0])
  joint(`${side}Arm`, `${side}Shoulder`, [0, 0.12, 0])
  joint(`${side}ForeArm`, `${side}Arm`, [0, 0.26, 0])
  joint(`${side}Hand`, `${side}ForeArm`, [0, 0.25, 0])
  for (const [finger, spread, reach, length] of [
    ['Thumb', -0.035, 0.034, 0.033],
    ['Index', -0.022, 0.093, 0.028],
    ['Middle', 0, 0.100, 0.030],
    ['Ring', 0.020, 0.095, 0.026],
    ['Pinky', 0.040, 0.086, 0.021],
  ]) {
    const prefix = `${side}Hand${finger}`
    joint(`${prefix}1`, `${side}Hand`, [sign * spread, reach, finger === 'Thumb' ? 0.02 : 0])
    for (let segment = 2; segment <= 4; segment++)
      joint(`${prefix}${segment}`, `${prefix}${segment - 1}`, [0, length, 0])
  }
  joint(`${side}UpLeg`, 'Hips', [sign * 0.09, -0.06, 0])
  joint(`${side}Leg`, `${side}UpLeg`, [0, 0.40, 0])
  joint(`${side}Foot`, `${side}Leg`, [0, 0.40, 0])
  joint(`${side}ToeBase`, `${side}Foot`, [0, 0.15, 0])
  joint(`${side}Toe_End`, `${side}ToeBase`, [0, 0.09, 0])
}

const jointNames = new Set(nodes.map((node) => node.name))

export function encodePoseSkeletonGlb(bones, previewPose) {
  for (const name of Object.keys(bones))
    if (!jointNames.has(name)) throw new Error(`Unknown seed pose joint: ${name}`)

  const document = {
    asset: { version: '2.0', generator: 'DreamHorse Pose' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: nodes.map((node) => {
      const authored = bones[node.name]
      const rotation = authored?.rotation ?? previewPose[node.name]?.rotation
      const poseChannels = []
      if (authored?.rotation) poseChannels.push('rotation')
      if (authored?.position) poseChannels.push('translation')
      return {
        ...node,
        ...(rotation && { rotation }),
        ...(authored?.position && { translation: authored.position }),
        ...(poseChannels.length && { extras: { poseChannels } }),
      }
    }),
  }
  const json = Buffer.from(JSON.stringify(document))
  const bytes = Buffer.alloc(20 + Math.ceil(json.length / 4) * 4, 0x20)
  bytes.write('glTF', 0)
  bytes.writeUInt32LE(2, 4)
  bytes.writeUInt32LE(bytes.length, 8)
  bytes.writeUInt32LE(bytes.length - 20, 12)
  bytes.write('JSON', 16)
  json.copy(bytes, 20)
  return bytes
}
