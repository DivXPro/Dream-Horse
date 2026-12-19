import { expect, type Page } from '@playwright/test'
import type { Object3D } from 'three'
import { angle, distance, enterRig, inspectRig, mannyMix, mixamo, placement, sceneCanvas, selectModel } from './p41-rig.js'
import type { GestureHarness } from './stage-gestures.js'

type IKMode = 'local' | 'fullbody'
type PoseKey = { id: string; position: number; value: string }
type CustomPose = { kind: 'custom'; bones: Record<string, { rotation: number[]; position: number[] }> }
type RigView = NonNullable<Awaited<ReturnType<typeof inspectRig>>>

const timeSeconds = 1
const pointId = 'armL'
const rightArm = 'mixamorigRightArm'
const poseTolerance = 1e-5

export function checkTimedLocalIK(harness: GestureHarness) {
  return checkTimedIK(harness, 'local')
}

export function checkTimedFullbodyIK(harness: GestureHarness) {
  return checkTimedIK(harness, 'fullbody')
}

async function openAtPoseKey(client: Page, mode: IKMode) {
  await selectModel(client, mannyMix.name)
  await client.getByTitle('回到开头', { exact: true }).click()
  const bounds = await sceneCanvas(client).boundingBox()
  const expand = client.getByTitle('展开时间轴', { exact: true })
  const wasCollapsed = await expand.isVisible()
  if (wasCollapsed) await expand.click()
  await client.locator('[data-pos="0"]:has(> div)').click()
  const position = client.getByText('Sequence position', { exact: true }).locator('..').getByRole('textbox')
  await position.fill(String(timeSeconds))
  await position.press('Enter')
  if (wasCollapsed) {
    await client.getByTitle('收拢时间轴', { exact: true }).click()
    await expect.poll(async () => (await sceneCanvas(client).boundingBox())?.height).toBe(bounds?.height)
  }
  await enterRig(client, mode, mixamo)
}

function targetPosition(client: Page) {
  return sceneCanvas(client).evaluate((_element, id) => {
    const rig = (window as Window & { __poseDebug?: { ctl: { targets: Object3D[] } } }).__poseDebug
    const target = rig?.ctl.targets.find(candidate => candidate.name === id)
    if (!target) throw new Error(`姿势控制点 ${id} 缺少位置`)
    return target.position.toArray()
  }, pointId)
}

async function armReach(client: Page) {
  return sceneCanvas(client).evaluate((_element, { arm, hand }) => {
    const { instance } = (window as Window & { __poseDebug?: { instance: Object3D } }).__poseDebug!
    const shoulder = instance.getObjectByName(arm)!
    let node = instance.getObjectByName(hand)!
    let length = 0
    while (node !== shoulder) {
      const parent = node.parent!
      length += node.getWorldPosition(node.position.clone()).distanceTo(parent.getWorldPosition(parent.position.clone()))
      node = parent
    }
    return { origin: shoulder.getWorldPosition(shoulder.position.clone()).toArray(), length }
  }, mixamo)
}

async function checkTimedIK(
  { page, observer, edit, send, read, undo, redo, reopen, commitStudio }: GestureHarness,
  mode: IKMode,
) {
  const { name } = mannyMix
  const objectId = `model:${name}`
  const clients = [page, observer]
  const inspect = (client: Page) => inspectRig(client, mode, mixamo)
  await edit(placement(mannyMix))
  const rotation = (halfAngle: number) => [0, 0, Math.sin(halfAngle), Math.cos(halfAngle)]
  const defaultPose = [{ name: rightArm, rotation: rotation(0.3) }]
  await edit({ type: 'applyCustomPose', objectId, bones: defaultPose })
  for (const [at, leftAngle, rightAngle] of [[0, 0.1, -0.1], [timeSeconds, 0, 0.15], [2, 0.2, 0.25]] as const) {
    await edit({ type: 'applyCustomPose', objectId, timeSeconds: at, bones: [
      { name: mixamo.arm, rotation: rotation(leftAngle) }, { name: rightArm, rotation: rotation(rightAngle) },
    ] })
  }
  const handles = [0.2, 0.15, 0.8, 0.85]
  await edit({ type: 'editTimelineKeys', objectId, property: 'pose', timesSeconds: [timeSeconds],
    edit: { kind: 'curve', interpolation: 'bezier', handles },
  })

  const frame = async () => {
    const scene = (await read()).sheetsById.Scene
    const tracks = scene.sequence.tracksByObject[name]
    const track = tracks.trackData[tracks.trackIdByPropPath['["pose"]']]
    const keys = Object.values(track.keyframes.byId) as PoseKey[]
    expect(keys.map(key => key.position).sort((a, b) => a - b)).toEqual([0, timeSeconds, 2])
    const key = keys.find(candidate => candidate.position === timeSeconds)!
    const pose: CustomPose = JSON.parse(key.value)
    const value = key.value
    track.keyframes.byId[key.id] = { ...key, value: null }
    return { id: key.id, value, pose, scene }
  }
  const baseline = await frame()
  const tracks = baseline.scene.sequence.tracksByObject[name]
  expect(tracks.trackData[tracks.trackIdByPropPath['["pose"]']].keyframes.byId[baseline.id].handles).toEqual(handles)
  expect(baseline.scene.staticOverrides.byObject[name].defaultPose).toBeTruthy()
  for (const client of clients) await openAtPoseKey(client, mode)
  const initial = (await inspect(page))!
  expect(angle(initial.rotation, baseline.pose.bones[mixamo.arm]!.rotation)).toBeLessThan(poseTolerance)

  async function verify(expected: Awaited<ReturnType<typeof frame>>, view: RigView) {
    expect(await frame()).toEqual(expected)
    for (const client of clients) {
      await expect.poll(async () => {
        const actual = await inspect(client)
        return actual ? Math.max(angle(actual.rotation, view.rotation), distance(actual.wrist, view.wrist)) : Infinity
      }).toBeLessThan(poseTolerance)
    }
  }
  await verify(baseline, initial)
  const { revision } = await send({ type: 'inspect' })
  const start = await targetPosition(page)
  const reach = await armReach(page)
  await page.mouse.click(initial.x, initial.y)
  await expect.poll(async () => (await inspect(page))?.selected).toBe(true)
  let target = start
  await commitStudio(async () => {
    const y = initial.y - 53
    await page.mouse.move(initial.x, y, { steps: 5 })
    await page.mouse.down()
    try {
      await page.mouse.move(initial.x, y - mixamo.wristDirection * 45, { steps: 12 })
      target = await targetPosition(page)
    } finally {
      await page.mouse.up()
    }
    expect(target[0]).toBeCloseTo(start[0], 5)
    expect(target[2]).toBeCloseTo(start[2], 5)
    expect(mixamo.wristDirection * (target[1] - start[1])).toBeGreaterThan(0.1)
  })
  expect((await send({ type: 'inspect' })).revision).toBe(revision + 1)
  const studio = await frame()
  expect(studio.scene).toEqual(baseline.scene)
  expect(studio.pose.kind).toBe('custom')
  expect(Object.keys(studio.pose.bones)).toHaveLength(mixamo.boneCount)
  const solvedRotation = studio.pose.bones[mixamo.arm]!.rotation
  expect(angle(solvedRotation, initial.rotation)).toBeGreaterThan(0.01)
  await expect.poll(async () => angle((await inspect(page))!.rotation, solvedRotation)).toBeLessThan(poseTolerance)
  const solved = (await inspect(page))!
  const studioResidual = distance(solved.wrist, target)
  expect(mixamo.wristDirection * (solved.wrist[1]! - initial.wrist[1]!)).toBeGreaterThan(0.05)
  expect(studioResidual).toBeLessThan(distance(initial.wrist, target))
  expect(studioResidual).toBeLessThan(mode === 'local' ? 0.18 : 0.1)
  if (mode === 'local') {
    const lowerBound = Math.max(0, distance(reach.origin, target) - reach.length)
    console.log('Local wrist residual lower bound', lowerBound)
    const after = await armReach(page)
    expect(distance(after.origin, reach.origin)).toBeLessThan(poseTolerance)
    expect(after.length).toBeCloseTo(reach.length, 5)
    expect(studioResidual).toBeGreaterThanOrEqual(lowerBound - poseTolerance)
    expect(studioResidual - lowerBound).toBeLessThan(0.01)
  }
  await verify(studio, solved)
  await undo()
  await verify(baseline, initial)
  await redo()
  await verify(studio, solved)
  await undo()
  await verify(baseline, initial)

  const [x, y, z] = target
  const operation = { type: 'adjustPose', objectId, mode, timeSeconds, targets: [{ pointId, position: { x, y, z } }] }
  const replay = await edit(operation)
  expect(replay.operation).toEqual(operation)
  expect(replay.revision).toBe(revision + 5)
  const agent = await frame()
  expect(agent.scene).toEqual(studio.scene)
  expect(agent.pose.kind).toBe(studio.pose.kind)
  expect(Object.keys(agent.pose.bones).sort()).toEqual(Object.keys(studio.pose.bones).sort())
  const boneDifferences = Object.entries(studio.pose.bones).map(([bone, expected]) => {
    const actual = agent.pose.bones[bone]!
    return { bone, rotation: angle(actual.rotation, expected.rotation), position: distance(actual.position, expected.position) }
  })
  await expect.poll(async () => {
    const actual = await inspect(page)
    return actual ? angle(actual.rotation, agent.pose.bones[mixamo.arm]!.rotation) : Infinity
  }).toBeLessThan(poseTolerance)
  const agentView = (await inspect(page))!
  const agentResidual = distance(agentView.wrist, target)
  console.log(mode, 'timed IK', {
    target, studioResidual, agentResidual,
    studioDeltaY: solved.wrist[1]! - initial.wrist[1]!, agentDeltaY: agentView.wrist[1]! - initial.wrist[1]!,
    maxRotationDifference: Math.max(...boneDifferences.map(({ rotation }) => rotation)),
    maxPositionDifference: Math.max(...boneDifferences.map(({ position }) => position)),
  })
  expect(mixamo.wristDirection * (agentView.wrist[1]! - initial.wrist[1]!)).toBeGreaterThan(0.05)
  expect(Math.abs(agentResidual - studioResidual)).toBeLessThan(poseTolerance)
  for (const { bone, rotation, position } of boneDifferences) {
    expect(rotation, bone).toBeLessThan(poseTolerance)
    expect(position, bone).toBeLessThan(poseTolerance)
  }
  await verify(agent, solved)
  await undo()
  await verify(baseline, initial)
  await redo()
  await verify(agent, solved)
  await reopen()
  for (const client of clients) await openAtPoseKey(client, mode)
  await verify(agent, solved)
}
