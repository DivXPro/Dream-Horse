import { readFile } from 'node:fs/promises'
import { expect, type Page } from '@playwright/test'
import type { Camera, Object3D } from 'three'
import { checkMaterialSlot } from './p41-motion.js'
import type { GestureHarness } from './stage-gestures.js'

type Mode = 'fk' | 'local' | 'fullbody'
type Skeleton = { arm: string; hand: string; side: 'L' | 'R'; boneCount: number; wristDirection: number }
const labels = { fk: '正向运动学 (FK)', local: '局部', fullbody: '全身' }
export const mixamo: Skeleton = { arm: 'mixamorigLeftArm', hand: 'mixamorigLeftHand', side: 'L', boneCount: 65, wristDirection: -1 }
const unreal: Skeleton = { arm: 'upperarm_l', hand: 'hand_l', side: 'L', boneCount: 88, wristDirection: 1 }
export const distance = (left: number[], right: number[]) => Math.hypot(...left.map((n, i) => n - right[i]!))
export const angle = (left: number[], right: number[]) => Math.min(distance(left, right), distance(left, right.map(n => -n)))

type Rig = {
  instance: Object3D
  camera: Camera
  ctl: {
    targets: (Object3D & { ball: Object3D })[]
    getSelected(): string | null
    getPoseSettings(): { mode: Mode }
  }
}

export const sceneCanvas = (page: Page) =>
  page.getByRole('region', { name: '摄影棚画布', exact: true }).locator('canvas').first()

export function inspectRig(page: Page, mode: Mode, { arm, hand, side }: Skeleton) {
  const id = mode === 'fk' ? `arm${side}:root` : `arm${side}`
  return sceneCanvas(page).evaluate((element, { mode, arm, hand, id }) => {
    const rig = (window as Window & { __poseDebug?: Rig }).__poseDebug
    if (rig?.ctl?.getPoseSettings().mode !== mode) return null
    const target = rig.ctl.targets.find(candidate => candidate.name === id)
    if (!target?.ball.visible) return null
    const joint = rig.instance.getObjectByName(arm)
    const wrist = rig.instance.getObjectByName(hand)
    if (!joint || !wrist) return null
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
  }, { mode, arm, hand, id })
}

export async function selectModel(client: Page, name: string) {
  await client.getByRole('region', { name: '场景对象', exact: true })
    .getByRole('listitem').filter({ hasText: new RegExp(`^${name}$`) }).click()
}

export async function enterRig(client: Page, mode: Mode, skeleton: Skeleton) {
  const button = client.getByRole('button', { name: labels[mode], exact: true })
  await expect(button).toBeEnabled({ timeout: 30_000 })
  await button.click()
  await expect.poll(() => inspectRig(client, mode, skeleton), { timeout: 20_000 }).not.toBeNull()
}

export const mannyMix = { asset: 'manny-mixamo', name: 'MannyMix', skeleton: mixamo }
type Model = typeof mannyMix

export const placement = ({ asset, name }: Model) => ({
  type: 'placeModel', assetId: 'dreamhorse-mannequin-' + asset,
  position: { x: 0, y: 0, z: 0 }, name,
})

async function checkRig(model: Model, modes: Mode[], harness: GestureHarness) {
  const { revision } = await harness.edit(placement(model))
  let base = revision
  for (const mode of modes) {
    if (mode !== modes[0]) {
      await harness.undo()
      await harness.reopen()
      base = (await harness.send({ type: 'inspect' })).revision
    }
    await checkRigMode(model, mode, base, harness)
  }
}

async function checkRigMode({ name, skeleton }: Pick<Model, 'name' | 'skeleton'>, mode: Mode, revision: number,
  { page, observer, edit, send, finish, read, undo, redo, reopen, drag }: GestureHarness) {
  const { arm } = skeleton
  const pages = [page, observer]
  async function openRig() {
    for (const client of pages) {
      await selectModel(client, name)
      await enterRig(client, mode, skeleton)
    }
  }
  const inspect = (client: Page) => inspectRig(client, mode, skeleton)
  await openRig()
  const state = async () => {
    const { pose, ...props } = (await read()).sheetsById.Scene.staticOverrides.byObject[name]
    return { props, pose: pose ? JSON.parse(pose) : undefined }
  }
  const initial = await state()
  expect(initial.pose).toBeUndefined()
  const start = (await inspect(page))!
  await page.mouse.click(start.x, start.y)
  await expect.poll(async () => (await inspect(page))?.selected).toBe(true)
  const { x, y, height } = start
  const radius = height * 0.126
  const from = mode === 'fk' ? { x: x + radius, y } : { x, y: y - 53 }
  const to = mode === 'fk'
    ? { x: x + radius * 0.86, y: y - radius * 0.5 }
    : { x, y: from.y - skeleton.wristDirection * 45 }
  if (mode === 'fk') {
    await page.mouse.move(from.x, from.y, { steps: 5 })
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 6 })
    await expect.poll(async () => distance((await inspect(page))!.wrist, start.wrist)).toBeGreaterThan(0.05)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await verify(initial, start)
    await expect.poll(async () => (await inspect(page))?.selected).toBe(true)
  }
  const [acquired] = await Promise.all([
    page.waitForRequest(req => req.method() === 'POST' && req.url().includes('/protocol')
      && req.postDataJSON().request?.kind === 'acquire'),
    drag(from, to),
  ])
  const { intent, base } = acquired.postDataJSON().request
  expect(base).toBe(revision)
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
  expect(Object.keys(moved.pose.bones)).toHaveLength(skeleton.boneCount)
  const rotation = moved.pose.bones[arm].rotation
  expect(angle(rotation, start.rotation)).toBeGreaterThan(0.01)
  await expect.poll(async () => angle((await inspect(page))!.rotation, rotation)).toBeLessThan(1e-5)
  const result = (await inspect(page))!
  const displacement = distance(result.wrist, start.wrist)
  expect(displacement).toBeGreaterThan(0.05)
  if (mode === 'fk') {
    expect(angle(input, rotation)).toBeLessThan(1e-5)
  } else {
    expect(source.includes('mode="fullbody"')).toBe(mode === 'fullbody')
    expect(input[0]).toBeCloseTo(start.wrist[0], 5)
    expect(input[2]).toBeCloseTo(start.wrist[2], 5)
    expect(skeleton.wristDirection * (input[1]! - start.wrist[1]!)).toBeGreaterThan(0.1)
    const residual = distance(result.wrist, input)
    console.log(name, mode, 'wrist residual', residual)
    expect(residual).toBeLessThan(distance(start.wrist, input) * 0.5)
  }
  console.log(name, mode, 'wrist displacement', displacement, source)

  async function verify(expected: typeof moved, view: typeof start) {
    expect(await state()).toEqual(expected)
    for (const client of pages) {
      await expect.poll(async () => {
        const live = await inspect(client)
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
  const script = `actor = object("model:${name}")\nactor | ${action}`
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
  await openRig()
  await verify(moved, result)
}

export function checkFK(harness: GestureHarness) {
  return checkRig(mannyMix, ['fk'], harness)
}

export function checkLocalIK(harness: GestureHarness) {
  return checkRig(mannyMix, ['local'], harness)
}

export function checkFullbodyIK(harness: GestureHarness) {
  return checkRig(mannyMix, ['fullbody'], harness)
}

const rigModes: Mode[] = ['fk', 'local', 'fullbody']

export function checkMannyRig(harness: GestureHarness) {
  return checkRig({ asset: 'manny', name: 'Manny', skeleton: unreal }, rigModes, harness)
}

export function checkQuinnRig(harness: GestureHarness) {
  return checkRig({ asset: 'quinn', name: 'Quinn', skeleton: unreal }, rigModes, harness)
}

export function checkQuinnMixRig(harness: GestureHarness) {
  return checkRig({ asset: 'quinn-mixamo', name: 'QuinnMix', skeleton: mixamo }, rigModes, harness)
}

export function checkImportedRig(harness: GestureHarness) {
  const path = new URL('./assets/models/X%20Bot.glb', import.meta.resolve('@dreamerbird/workbench/package.json'))
  return checkRigImport(harness, path, { name: 'ImportedXBot', skeleton: mixamo })
}

export function checkImportedYBot(harness: GestureHarness) {
  const path = new URL('./assets/models/Y%20Bot.glb', import.meta.resolve('@dreamerbird/workbench/package.json'))
  return checkRigImport(harness, path, { name: 'ImportedYBot', skeleton: mixamo })
}

export function checkImportedQuaterniusRig(harness: GestureHarness) {
  const path = new URL('./assets/quaternius.glb', import.meta.url)
  return checkRigImport(harness, path, { name: 'ImportedQuaternius', skeleton: { ...unreal, boneCount: 65 } })
}

async function checkRigImport(harness: GestureHarness, path: string | URL, model: Pick<Model, 'name' | 'skeleton'>) {
  const { page, edit, send, read, commitStudio, undo, reopen } = harness
  const { name, skeleton } = model
  const buffer = await readFile(path)
  const stage = page.getByRole('region', { name: '摄影棚画布', exact: true })
  await stage.getByRole('button', { name: '添加', exact: true }).click()
  await page.locator('[data-command="add.model"]').click()
  const panel = page.locator('.cs-library-picker-model')
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    panel.getByRole('button', { name: '导入文件', exact: true }).click(),
  ])
  await commitStudio(() => chooser.setFiles({ name: `${name}.glb`, mimeType: 'model/gltf-binary', buffer }))
  const { libraryAssets } = await read()
  const models = libraryAssets.filter((item: { entry: { kind: string } }) => item.entry.kind === 'model')
  expect(models.length).toBe(1)
  const [imported] = models
  expect(imported.entry).toMatchObject({ name, boneCount: skeleton.boneCount, id: expect.stringMatching(/^model-[a-f0-9]{64}$/) })
  expect(imported.bones).toEqual(expect.arrayContaining([skeleton.arm, skeleton.hand]))
  expect(imported.modelBytes.slice(0, 4)).toBe('raw:')

  await panel.locator('.cs-model-card').filter({ hasText: name }).click()
  await expect(stage.getByText(`${name} · 点击视口放置 · Esc 取消`, { exact: true })).toBeVisible()
  await panel.locator('.cs-asset-head > button').last().click()
  await commitStudio(() => sceneCanvas(page).click({ position: { x: 480, y: 260 } }))
  const { revision } = await edit({
    type: 'transformModel', objectId: `model:${name}`, transform: { position: { x: 0, y: 0, z: 0 } },
  })
  await checkRigMode(model, 'local', revision, harness)
  await undo()
  await reopen()
  await checkRigMode(model, 'fullbody', (await send({ type: 'inspect' })).revision, harness)
  if (name === 'ImportedYBot') await checkMaterialSlot(harness, name, 1)
}

export function checkMultiTargetIK(harness: GestureHarness) {
  return checkWrists(harness, mannyMix)
}

export function checkQuinnWrists(harness: GestureHarness) {
  return checkWrists(harness, { asset: 'quinn', name: 'Quinn', skeleton: unreal })
}

async function checkWrists(harness: GestureHarness, model: Model) {
  const { page, observer, edit, send, read, undo, redo, reopen, drag } = harness
  const { name, skeleton } = model
  await edit(placement(model))
  const clients = [page, observer]
  const arms = [
    { id: 'armL', skeleton },
    { id: 'armR', skeleton: {
      ...skeleton, side: 'R',
      arm: skeleton === unreal ? 'upperarm_r' : 'mixamorigRightArm',
      hand: skeleton === unreal ? 'hand_r' : 'mixamorigRightHand',
    } },
  ] as const
  const inspect = (client: Page, arm: typeof arms[number]) => inspectRig(client, 'fullbody', arm.skeleton)
  const state = async () => (await read()).sheetsById.Scene.staticOverrides.byObject[name]
  async function openRig() {
    for (const client of clients) {
      await selectModel(client, name)
      await enterRig(client, 'fullbody', skeleton)
      await expect.poll(() => inspect(client, arms[1])).not.toBeNull()
    }
  }
  await openRig()
  const initial = await state()
  const before = await Promise.all(arms.map(async arm => (await inspect(page, arm))!))
  const inputs: number[][] = []
  for (const [index, arm] of arms.entries()) {
    const { x, y, wrist } = before[index]!
    await page.mouse.click(x, y)
    await expect.poll(async () => (await inspect(page, arm))?.selected).toBe(true)
    const [acquire] = await Promise.all([
      page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/protocol')
        && req.postDataJSON().request?.kind === 'acquire'),
      drag({ x, y: y - 53 }, { x, y: y - 53 - skeleton.wristDirection * 45 }),
    ])
    const { edits } = acquire.postDataJSON().request.intent
    expect(edits).toHaveLength(1)
    const match = /^target \| ik\("(arm[LR])", (\[[^\]]+\]), mode="fullbody"\)$/.exec(edits[0].source)
    expect(match?.[1]).toBe(arm.id)
    const input: number[] = JSON.parse(match![2]!)
    await expect.poll(async () => distance((await inspect(page, arm))!.wrist, input))
      .toBeLessThan(distance(wrist, input) * 0.5)
    inputs.push(input)
    await undo()
    expect(await state()).toEqual(initial)
    await expect.poll(async () => distance((await inspect(page, arm))!.wrist, wrist)).toBeLessThan(1e-5)
  }

  const targets = JSON.stringify([[arms[1].id, inputs[1]]])
  const script = `actor = object("model:${name}")\nactor | ik("${arms[0].id}", ${JSON.stringify(inputs[0])}, mode="fullbody", targets=${targets})`
  const plan = await send({ type: 'validatePipe', script })
  expect(await state()).toEqual(initial)
  const applied = await edit({ type: 'executePipe', script })
  expect(applied.revision).toBe(plan.revision + 1)
  const moved = await state()
  const { pose, ...props } = moved
  expect(props).toEqual(initial)
  const { bones } = JSON.parse(pose)
  expect(Object.keys(bones)).toHaveLength(skeleton.boneCount)
  for (const arm of arms) {
    await expect.poll(async () => angle((await inspect(page, arm))!.rotation, bones[arm.skeleton.arm].rotation))
      .toBeLessThan(1e-5)
  }
  const after = await Promise.all(arms.map(async arm => (await inspect(page, arm))!))
  for (const [index, { id }] of arms.entries()) {
    const start = before[index]!
    const end = after[index]!
    const input = inputs[index]!
    expect(distance(end.wrist, start.wrist)).toBeGreaterThan(0.05)
    const residual = distance(end.wrist, input)
    expect(residual).toBeLessThan(distance(start.wrist, input) * 0.5)
    console.log(id, 'multi-target wrist residual', residual)
  }
  async function verify(expected: typeof moved, wrists: typeof after) {
    expect(await state()).toEqual(expected)
    for (const client of clients) {
      for (const [index, arm] of arms.entries()) {
        await expect.poll(async () => {
          const actual = await inspect(client, arm)
          const wrist = wrists[index]!
          return actual ? Math.max(angle(actual.rotation, wrist.rotation), distance(actual.wrist, wrist.wrist)) : Infinity
        }).toBeLessThan(1e-5)
      }
    }
  }
  await verify(moved, after)
  await undo()
  await verify(initial, before)
  await redo()
  await verify(moved, after)
  await reopen()
  await openRig()
  await verify(moved, after)
}

export async function checkTouchIK({ page, observer, read, edit, send, commitStudio, undo, redo, reopen }: GestureHarness) {
  const { name } = mannyMix
  const placed = await edit(placement(mannyMix))
  const clients = [page, observer]
  const arms: Skeleton[] = [mixamo, { ...mixamo, side: 'R', arm: 'mixamorigRightArm', hand: 'mixamorigRightHand' }]
  async function open() {
    for (const client of clients) {
      await selectModel(client, name)
      await enterRig(client, 'fullbody', mixamo)
    }
  }
  const views = (client: Page) => Promise.all(arms.map(async arm => (await inspectRig(client, 'fullbody', arm))!))
  const state = async () => (await read()).sheetsById.Scene.staticOverrides.byObject[name]
  await open()
  const initial = await state()
  const start = await views(page)
  const cdp = await page.context().newCDPSession(page)
  const points = (offset: number) => start.map(({ x, y }, index) => ({ id: index + 1, x, y: y + offset }))
  async function gesture(cancel: boolean) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(0) })
    for (let step = 1; step <= 6; step++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(step * 6) })
    }
    await page.mouse.move(start[0]!.x + 110, start[0]!.y + 100)
    expect(await state()).toEqual(initial)
    await cdp.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] })
  }
  async function verify(expected: typeof initial, reference: typeof start) {
    expect(await state()).toEqual(expected)
    for (const client of clients) {
      await expect.poll(async () => Math.max(...(await views(client)).map((view, index) =>
        view ? distance(view.wrist, reference[index]!.wrist) : Infinity))).toBeLessThan(1e-5)
    }
  }
  await gesture(true)
  await verify(initial, start)
  expect((await send({ type: 'inspect' })).revision).toBe(placed.revision)
  const [request] = await Promise.all([
    page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/protocol')
      && req.postDataJSON().request?.kind === 'acquire'),
    commitStudio(() => gesture(false)),
  ])
  await cdp.detach()
  const { edits } = request.postDataJSON().request.intent
  expect(edits).toHaveLength(1)
  const source: string = edits[0].source
  expect(source).toMatch(/^target \| ik\("arm[LR]"/)
  const encoded = /targets=(.*)\)$/.exec(source)![1]!
  const targets = JSON.parse(encoded)
  expect(JSON.parse(targets)).toEqual([[source.startsWith('target | ik("armL"') ? 'armR' : 'armL',
    [expect.any(Number), expect.any(Number), expect.any(Number)]]])
  const moved = await state()
  const after = await views(page)
  for (const [index, view] of after.entries()) {
    expect(start[index]!.wrist[1]! - view.wrist[1]!).toBeGreaterThan(0.05)
  }
  await verify(moved, after)
  await undo()
  await verify(initial, start)
  const script = 'actor = object("model:' + name + '")\n' + source.replace(/^target /, 'actor ').replace(encoded, targets)
  await send({ type: 'validatePipe', script })
  await verify(initial, start)
  await edit({ type: 'executePipe', script })
  await verify(moved, after)
  await undo()
  await verify(initial, start)
  await redo()
  await reopen()
  await open()
  await verify(moved, after)
}

export function checkTimedFK(harness: GestureHarness) {
  return checkTimedRig(harness, 0)
}

export function checkNonzeroTimedFK(harness: GestureHarness) {
  return checkTimedRig(harness, 1)
}

export function checkFractionalTimedFK(harness: GestureHarness) {
  return checkTimedRig(harness, 1 / 30)
}

async function checkTimedRig(
  { page, observer, edit, read, undo, redo, reopen, drag }: GestureHarness,
  time: number,
) {
  await edit(placement(mannyMix))
  const { arm } = mixamo
  const right = 'mixamorigRightArm'
  const initialRightAngle = 0.15
  const sheet = async () => (await read()).sheetsById.Scene
  const setFrame = (rotation: number[], timeSeconds: number, rightAngle: number) => edit({
    type: 'applyCustomPose', objectId: 'model:MannyMix', timeSeconds,
    bones: [{ name: arm, rotation }, { name: right, rotation: [0, 0, Math.sin(rightAngle), Math.cos(rightAngle)] }],
  })
  const frame = async () => {
    const scene = await sheet()
    const tracks = scene.sequence.tracksByObject.MannyMix
    const track = tracks.trackData[tracks.trackIdByPropPath['["pose"]']]
    const keys = (Object.values(track.keyframes.byId) as { id: string, position: number, value: string }[])
      .sort((left, right) => left.position - right.position)
    expect(keys.map(key => key.position)).toEqual(time ? [0, time, 2] : [0])
    const key = keys.find(key => key.position === time)!
    const { value, ...metadata } = key
    return {
      metadata,
      bones: JSON.parse(value).bones,
      props: scene.staticOverrides.byObject.MannyMix,
      otherKeys: keys.filter(other => other.id !== key.id),
    }
  }
  if (time) {
    await setFrame([0, 0, Math.sin(0.1), Math.cos(0.1)], 0, -0.1)
    await setFrame([0, 0, Math.sin(0.2), Math.cos(0.2)], 2, 0.25)
  }
  await setFrame([0, 0, 0, 1], time, initialRightAngle)
  const initial = await frame()
  const clients = [page, observer]
  const inspect = (client: Page) => inspectRig(client, 'fk', mixamo)
  async function openRig() {
    for (const client of clients) {
      await selectModel(client, mannyMix.name)
      if (time) {
        await client.getByTitle('回到开头', { exact: true }).click()
        const bounds = await sceneCanvas(client).boundingBox()
        const expand = client.getByTitle('展开时间轴', { exact: true })
        const wasCollapsed = await expand.isVisible()
        if (wasCollapsed) await expand.click()
        await client.locator('[data-pos="0"]:has(> div)').click()
        const position = client.getByText('Sequence position', { exact: true }).locator('..').getByRole('textbox')
        await position.fill(String(Number(time.toFixed(3))))
        await position.press('Enter')
        if (wasCollapsed) {
          await client.getByTitle('收拢时间轴', { exact: true }).click()
          await expect.poll(async () => (await sceneCanvas(client).boundingBox())?.height).toBe(bounds?.height)
        }
      }
      await enterRig(client, 'fk', mixamo)
    }
  }
  await openRig()
  await verify(initial)
  const { x, y, height } = (await inspect(page))!
  await page.mouse.click(x, y)
  await expect.poll(async () => (await inspect(page))?.selected).toBe(true)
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
    for (const client of clients) {
      await expect.poll(async () => angle((await inspect(client))!.rotation, target)).toBeLessThan(1e-5)
    }
  }
  await verify(moved)
  await undo()
  await verify(initial)
  await redo()
  await verify(moved)
  await undo()
  await verify(initial)
  await setFrame(rotation, time, initialRightAngle)
  await verify(moved)
  await undo()
  await verify(initial)
  await redo()
  await verify(moved)
  await reopen()
  await openRig()
  await verify(moved)
}
