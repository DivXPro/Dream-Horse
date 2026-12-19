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

async function checkRig(mode: Mode, { page, observer, edit, send, finish, read, undo, redo, reopen, drag }: GestureHarness) {
  const pages = [page, observer]
  const model = await edit({
    type: 'placeModel', assetId: 'dreamhorse-mannequin-manny-mixamo',
    position: { x: 0, y: 0, z: 0 }, name: 'MannyMix',
  })
  await finish()
  async function enter(client: Page) {
    await client.getByRole('region', { name: '场景对象', exact: true })
      .getByRole('listitem').filter({ hasText: /^MannyMix$/ }).click()
    const button = client.getByRole('button', { name: labels[mode], exact: true })
    await expect(button).toBeEnabled({ timeout: 30_000 })
    await button.click()
    await expect.poll(() => inspectRig(client, mode), { timeout: 20_000 }).not.toBeNull()
  }
  for (const client of pages) await enter(client)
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
  for (const client of pages) await enter(client)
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
