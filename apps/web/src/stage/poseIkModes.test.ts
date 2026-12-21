// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { Bone, Group, PerspectiveCamera, Scene, Vector3 } from 'three'
import { createFullbodyControls } from '../../node_modules/@dreamerbird/workbench/dist/scene/poseMode/fullbodyControls.js'
import { resolveFullbodyRig } from '../../node_modules/@dreamerbird/workbench/dist/scene/poseMode/fullbodyPoints.js'

test('local IK preserves the torso while fullbody IK can move it', () => {
  function adjust(mode: 'local' | 'fullbody') {
    const model = new Group()
    function add(parent: Group | Bone, name: string, position: [number, number, number]) {
      const bone = new Bone()
      bone.name = `mixamorig${name}`
      bone.position.fromArray(position)
      parent.add(bone)
      return bone
    }
    const hips = add(model, 'Hips', [0, 0.9, 0])
    const spine = add(hips, 'Spine', [0, 0.18, 0])
    const chest = add(spine, 'Spine1', [0, 0.17, 0])
    const upperChest = add(chest, 'Spine2', [0, 0.17, 0])
    add(upperChest, 'Head', [0, 0.26, 0])
    for (const side of ['Left', 'Right']) {
      const sign = side === 'Left' ? 1 : -1
      const shoulder = add(upperChest, `${side}Shoulder`, [sign * 0.1, 0, 0])
      const arm = add(shoulder, `${side}Arm`, [sign * 0.1, 0, 0])
      const elbow = add(arm, `${side}ForeArm`, [sign * 0.25, -0.1, 0])
      add(elbow, `${side}Hand`, [sign * 0.2, -0.13, 0.08])
      const leg = add(hips, `${side}UpLeg`, [sign * 0.1, 0, 0])
      const knee = add(leg, `${side}Leg`, [0, -0.45, 0.04])
      add(knee, `${side}Foot`, [0, -0.42, -0.04])
    }
    model.updateMatrixWorld(true)
    const rig = resolveFullbodyRig(model, new Vector3(0, 0, 1))!
    const controls = createFullbodyControls({
      rig, poseRoot: model, scene: new Scene(), camera: new PerspectiveCamera(), dom: document.createElement('canvas'),
      scale: 1, dragControl: { lock() {}, unlock() {} }, invalidate() {}, onEdit() {},
    })
    try {
      const point = controls.listIkPoints().find((entry) => entry.pointId === 'armL')!
      const before = hips.quaternion.clone()
      controls.setIkTarget({ pointId: 'armL', position: { ...point.position, y: point.position.y + 1 }, mode })
      return hips.quaternion.angleTo(before)
    } finally {
      controls.dispose()
    }
  }
  expect(adjust('local')).toBeLessThan(1e-7)
  expect(adjust('fullbody')).toBeGreaterThan(1e-5)
})

test('switching characters drops stale IK handles before a rig unmounts', async () => {
  const { enterPoseSession, clearPoseSession } = await import('@camera-sdk/poseMode/poseSession')
  const { getPoseSessionRig, registerPoseSessionRig } = await import('@camera-sdk/agent/runtime/poseSessionRuntime')
  enterPoseSession('Actor A')
  const remove = registerPoseSessionRig('Actor A', { commit() {}, cancel() {} })
  try {
    expect(getPoseSessionRig('Actor A')).toBeDefined()
    enterPoseSession('Actor B')
    expect(getPoseSessionRig('Actor A')).toBeUndefined()
  } finally {
    remove()
    clearPoseSession()
  }
})
