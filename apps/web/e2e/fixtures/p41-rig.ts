import { expect, type Page } from '@playwright/test'
import type { Camera, Object3D } from 'three'
import type { GestureHarness } from './stage-gestures.js'

type Mode = 'fk' | 'local' | 'fullbody'
const labels = { fk: '正向运动学 (FK)', local: '局部', fullbody: '全身' }
const arm = 'mixamorigLeftArm'
const hand = 'mixamorigLeftHand'
const distance = (left: number[], right: number[]) => Math.hypot(...left.map((n, i) => n - right[i]!))
const angle = (left: number[], right: number[]) => Math.min(distance(left, right), distance(left, right.map(n => -n)))

type Rig = {
  instance: Object3D
  camera: Camera
  ctl: {
    targets: (Object3D & { ball: Object3D })[]
    getSelected(): string | null
    getPoseSettings(): { mode: Mode }
  }
}

function inspectRig(page: Page, mode: Mode) {
  const canvas = page.getByRole('region', { name: '摄影棚画布', exact: true }).locator('canvas').first()
  return canvas.evaluate((element, { mode, arm, hand }) => {
    const rig = (window as Window & { __poseDebug?: Rig }).__poseDebug
    if (!rig || rig.ctl.getPoseSettings().mode !== mode) return null
    const id = mode === 'fk' ? 'armL:root' : 'armL'
    const target = rig.ctl.targets.find(candidate => candidate.name === id)
    if (!target?.ball.visible) return null
    const joint = rig.instance.getObjectByName(arm)!
    const wrist = rig.instance.getObjectByName(hand)!
    const point = target.getWorldPosition(target.position.clone()).project(rig.camera)
    const bounds = element.getBoundingClientRect()
    return {
      x: bounds.left + (point.x + 1) * bounds.width / 2,
      y: bounds.top + (1 - point.y) * bounds.height / 2,
      height: bounds.height,
      selected: rig.ctl.getSelected() === id,
      rotation: joint.quaternion.toArray(),
      wrist: wrist.getWorldPosition(wrist.position.clone()).toArray(),
    }
  }, { mode, arm, hand })
}

async function enterRig(client: Page, mode: Mode) {
  await client.getByRole('region', { name: '场景对象', exact: true })
    .getByRole('listitem').filter({ hasText: /^MannyMix$/ }).click()
  const button = client.getByRole('button', { name: labels[mode], exact: true })
  await expect(button).toBeEnabled({ timeout: 30_000 })
  await button.click()
  await expect.poll(() => inspectRig(client, mode), { timeout: 20_000 }).not.toBeNull()
}

const placement = {
  type: 'placeModel', assetId: 'dreamhorse-mannequin-manny-mixamo',
  position: { x: 0, y: 0, z: 0 }, name: 'MannyMix',
}

async function checkRig(mode: Mode, { page, observer, edit, send, finish, read, undo, redo, reopen, drag }: GestureHarness) {
  const pages = [page, observer]
  const model = await edit(placement)
  await finish()
  for (const client of pages) await enterRig(client, mode)
  const state = async () => {
    const { pose, ...props } = (await read()).sheetsById.Scene.staticOverrides.byObject.MannyMix
    return { props, pose: pose ? JSON.parse(pose) : undefined }
  }
  const initial = await state()
  expect(initial.pose).toBeUndefined()
  const start = (await inspectRig(page, mode))!
  await page.mouse.click(start.x, start.y)
  await expect.poll(async () => (await inspectRig(page, mode))?.selected).toBe(true)
  const { x, y, height } = start
  const radius = height * 0.126
  const from = mode === 'fk' ? { x: x + radius, y } : { x, y: y - 53 }
  const to = mode === 'fk' ? { x: x + radius * 0.86, y: y - radius * 0.5 } : { x, y: y - 8 }
  if (mode === 'fk') {
    await page.mouse.move(from.x, from.y, { steps: 5 })
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 6 })
    await expect.poll(async () => distance((await inspectRig(page, mode))!.wrist, start.wrist)).toBeGreaterThan(0.05)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await verify(initial, start)
    await expect.poll(async () => (await inspectRig(page, mode))?.selected).toBe(true)
  }
  const [acquired] = await Promise.all([
    page.waitForRequest(req => req.method() === 'POST' && req.url().includes('/protocol')
      && req.postDataJSON().request?.kind === 'acquire'),
    drag(from, to),
  ])
  const { intent, base } = acquired.postDataJSON().request
  expect(base).toBe(model.revision)
  expect(intent.edits).toHaveLength(1)
  const source: string = intent.edits[0].source
  const match = /^target \| (fk|ik)\("([^"]+)", (\[[^\]]+\])(?:, mode="fullbody")?\)$/.exec(source)
  expect(match, source).not.toBeNull()
  expect(match![1]).toBe(mode === 'fk' ? 'fk' : 'ik')
  expect(match![2]).toBe(mode === 'fk' ? arm : 'armL')
  const input: number[] = JSON.parse(match![3]!)
  expect(input).toHaveLength(mode === 'fk' ? 4 : 3)
  const moved = await state()
  expect(moved.props).toEqual(initial.props)
  expect(Object.keys(moved.pose.bones)).toHaveLength(65)
  const rotation = moved.pose.bones[arm].rotation
  expect(angle(rotation, start.rotation)).toBeGreaterThan(0.01)
  await expect.poll(async () => angle((await inspectRig(page, mode))!.rotation, rotation)).toBeLessThan(1e-5)
  const result = (await inspectRig(page, mode))!
  const displacement = distance(result.wrist, start.wrist)
  expect(displacement).toBeGreaterThan(0.05)
  if (mode === 'fk') {
    expect(angle(input, rotation)).toBeLessThan(1e-5)
  } else {
    expect(source.includes('mode="fullbody"')).toBe(mode === 'fullbody')
    expect(input[0]).toBeCloseTo(start.wrist[0], 5)
    expect(input[2]).toBeCloseTo(start.wrist[2], 5)
    expect(input[1]).toBeLessThan(start.wrist[1] - 0.1)
    const residual = distance(result.wrist, input)
    console.log(mode, 'wrist residual', residual)
    expect(residual).toBeLessThan(distance(start.wrist, input) * 0.5)
  }
  console.log(mode, 'wrist displacement', displacement, source)

  async function verify(expected: typeof moved, view: typeof start) {
    expect(await state()).toEqual(expected)
    for (const client of pages) {
      await expect.poll(async () => {
        const live = await inspectRig(client, mode)
        if (!live) return Infinity
        return Math.max(angle(live.rotation, view.rotation), distance(live.wrist, view.wrist))
      }, { timeout: 12_000 }).toBeLessThan(1e-5)
    }
  }
  await verify(moved, result)
  await undo()
  await verify(initial, start)
  await redo()
  await verify(moved, result)
  await undo()
  await verify(initial, start)

  const args = JSON.stringify(input)
  const action = mode === 'fk' ? `fk("${arm}", ${args})` : `ik("armL", ${args}, mode="${mode}")`
  const script = `actor = object("model:MannyMix")\nactor | ${action}`
  const plan = await send({ type: 'validatePipe', script })
  const applied = await edit({ type: 'executePipe', script })
  expect(applied.revision).toBe(plan.revision + 1)
  await finish()
  await verify(moved, result)
  await undo()
  await verify(initial, start)
  await redo()
  await verify(moved, result)
  await reopen()
  for (const client of pages) await enterRig(client, mode)
  await verify(moved, result)
}

export function checkFK(harness: GestureHarness) {
  return checkRig('fk', harness)
}

export function checkLocalIK(harness: GestureHarness) {
  return checkRig('local', harness)
}

export function checkFullbodyIK(harness: GestureHarness) {
  return checkRig('fullbody', harness)
}

export async function checkTimedFK({ page, observer, edit, read, undo, redo, reopen, drag }: GestureHarness) {
  await edit(placement)
  const right = 'mixamorigRightArm'
  const rightRotation = [0, 0, Math.sin(0.15), Math.cos(0.15)]
  const setFrame = (rotation: number[]) => edit({
    type: 'applyCustomPose', objectId: 'model:MannyMix', timeSeconds: 0,
    bones: [{ name: arm, rotation }, { name: right, rotation: rightRotation }],
  })
  const frame = async () => {
    const sheet = (await read()).sheetsById.Scene
    const tracks = sheet.sequence.tracksByObject.MannyMix
    const track = tracks.trackData[tracks.trackIdByPropPath['["pose"]']]
    expect(Object.keys(track.keyframes.byId)).toHaveLength(1)
    const [key] = Object.values(track.keyframes.byId) as { id: string, position: number, value: string }[]
    const { value, ...metadata } = key!
    expect(metadata.position).toBe(0)
    return { metadata, bones: JSON.parse(value).bones, props: sheet.staticOverrides.byObject.MannyMix }
  }
  await setFrame([0, 0, 0, 1])
  const initial = await frame()
  for (const client of [page, observer]) await enterRig(client, 'fk')
  const { x, y, height } = (await inspectRig(page, 'fk'))!
  await page.mouse.click(x, y)
  await expect.poll(async () => (await inspectRig(page, 'fk'))?.selected).toBe(true)
  const radius = height * 0.126
  await drag({ x: x + radius, y }, { x: x + radius * 0.86, y: y - radius * 0.5 })
  const moved = await frame()
  const rotation = moved.bones[arm].rotation
  expect(angle(rotation, initial.bones[arm].rotation)).toBeGreaterThan(0.1)
  expect(moved.bones[right]).toEqual(initial.bones[right])
  async function verify(expected: typeof initial) {
    const current = await frame()
    const actual = current.bones[arm].rotation
    const target = expected.bones[arm].rotation
    expect(angle(actual, target)).toBeLessThan(1e-10)
    expect(current).toEqual({ ...initial, bones: { ...initial.bones, [arm]: { rotation: actual } } })
    for (const client of [page, observer]) {
      await expect.poll(async () => angle((await inspectRig(client, 'fk'))!.rotation, target)).toBeLessThan(1e-5)
    }
  }
  await verify(moved)
  await undo()
  await verify(initial)
  await redo()
  await verify(moved)
  await undo()
  await verify(initial)
  await setFrame(rotation)
  await verify(moved)
  await undo()
  await verify(initial)
  await redo()
  await verify(moved)
  await reopen()
  for (const client of [page, observer]) await enterRig(client, 'fk')
  await verify(moved)
}
