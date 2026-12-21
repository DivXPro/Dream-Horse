import { expect, type Page } from '@playwright/test'
import type { Camera, Group, Mesh } from 'three'
import type { GestureHarness } from './stage-gestures.js'

type Vector = { x: number; y: number; z: number }
type Handles = { left: Vector; right: Vector }
type PathPoint = { key: string; position: Vector; handles?: Handles; handleType?: string }
type PathRoot = Group & { __r3f: { root: { getState(): { camera: Camera } } } }
type PathWindow = Window & { __cameraPathLines?: Record<string, { pathRoot: PathRoot }> }

const axes = ['x', 'y', 'z'] as const

async function projectPoint(page: Page, pathKey: string, position: Vector) {
  const canvas = page.getByRole('region', { name: '摄影棚画布', exact: true }).locator('canvas').first()
  const project = () => canvas.evaluate((element, { pathKey, position }) => {
    const scene = window as PathWindow
    const root = scene.__cameraPathLines?.[pathKey]?.pathRoot
    const camera = root?.__r3f?.root.getState().camera
    if (!root || !camera) return null
    const point = root.localToWorld(root.position.clone().set(position.x, position.y, position.z)).project(camera)
    const bounds = element.getBoundingClientRect()
    return { x: bounds.left + (point.x + 1) * bounds.width / 2, y: bounds.top + (1 - point.y) * bounds.height / 2 }
  }, { pathKey, position })
  await expect.poll(project).not.toBeNull()
  return (await project())!
}

async function preparePath({ page, observer, edit, finish, read }: GestureHarness) {
  const created = await edit({
    type: 'createCustomPath', closed: false,
    points: [{ x: -2, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }],
  })
  await finish()
  const pathId: string = created.operation.pathId
  const pathKey = pathId.slice('path:'.length)
  async function readPath() {
    const { points, ...properties } = (await read()).sheetsById.Scene.staticOverrides.byObject[pathKey]
    return { properties, points: JSON.parse(points) as PathPoint[] }
  }
  const initial = await readPath()
  expect(initial.points).toHaveLength(2)
  const first = initial.points[0]!
  const clients = [page, observer]

  async function enterPathEdit(client: Page) {
    const outline = client.getByRole('region', { name: '场景对象', exact: true })
    await outline.getByText(pathKey, { exact: true }).click()
    await client.keyboard.press('Tab')
    await expect(client.getByText('先点选一个控制点', { exact: true })).toBeVisible()
  }

  async function selectPoint(client: Page, position: Vector) {
    const point = await projectPoint(client, pathKey, position)
    await client.mouse.click(point.x, point.y)
  }

  for (const client of clients) {
    await enterPathEdit(client)
    await selectPoint(client, first.position)
  }
  return { clients, first, initial, pathId, pathKey, readPath, enterPathEdit, selectPoint }
}

export async function checkPath(harness: GestureHarness) {
  const { page, edit, finish, undo, redo, reopen, drag } = harness
  const { clients, first, initial, pathId, pathKey, readPath, enterPathEdit, selectPoint } = await preparePath(harness)

  async function verify(expected: typeof initial) {
    expect(await readPath()).toEqual(expected)
    for (const client of clients) {
      const coordinates = client.getByRole('group', { name: '位置', exact: true })
      for (const axis of axes) {
        await expect(coordinates.getByRole('spinbutton', { name: axis.toUpperCase(), exact: true }))
          .toHaveValue(String(Math.round(expected.points[0]!.position[axis] * 1000) / 1000))
      }
    }
  }

  await verify(initial)

  const select = page.getByRole('button', { name: '选择', exact: true }).first()
  await select.click()
  await expect(select).toHaveAttribute('aria-pressed', 'true')
  const from = await projectPoint(page, pathKey, first.position)
  await drag(from, { x: from.x + 55, y: from.y - 32 })
  const moved = await readPath()
  const { position } = moved.points[0]!
  expect(Math.hypot(...axes.map(axis => position[axis] - first.position[axis]))).toBeGreaterThan(0.1)
  expect(moved).toEqual({ ...initial, points: [{ ...first, position }, initial.points[1]] })
  await verify(moved)
  await undo()
  await verify(initial)
  await redo()
  await verify(moved)
  await undo()
  await verify(initial)

  await edit({ type: 'editPath', pathId, edit: { kind: 'update', pointKey: first.key, position } })
  await finish()
  await verify(moved)
  await undo()
  await verify(initial)
  await redo()
  await verify(moved)
  await reopen()
  for (const client of clients) {
    await enterPathEdit(client)
    await selectPoint(client, position)
  }
  await verify(moved)
}

function offsetPoint(position: Vector, offset: Vector): Vector {
  return { x: position.x + offset.x, y: position.y + offset.y, z: position.z + offset.z }
}

export async function checkPathTangent(harness: GestureHarness) {
  const { page, edit, finish, undo, redo, reopen, drag } = harness
  const { clients, first, initial, pathId, pathKey, readPath, enterPathEdit, selectPoint } = await preparePath(harness)
  const other = initial.points[1]!
  const autoHandles = { left: { x: -4 / 3, y: 0, z: 0 }, right: { x: 4 / 3, y: 0, z: 0 } }

  async function verify(expected: typeof initial) {
    expect(await readPath()).toEqual(expected)
    const { position, handles = autoHandles } = expected.points[0]!
    const expectedMarkers = [position, other.position, offsetPoint(position, handles.left), offsetPoint(position, handles.right)]
    for (const client of clients) {
      await expect.poll(() => client.evaluate((key) => {
        const root = (window as PathWindow).__cameraPathLines?.[key]?.pathRoot
        return root?.children.filter(node => {
          const mesh = node as Mesh
          return mesh.visible && mesh.renderOrder === 20 && mesh.geometry?.type === 'CircleGeometry'
        }).map(node => ({ x: node.position.x, y: node.position.y, z: node.position.z }))
      }, pathKey)).toEqual(expect.arrayContaining(expectedMarkers))
    }
  }

  async function replayTangent(before: typeof initial, after: typeof initial, side: keyof Handles, offset: Vector) {
    await verify(after)
    await undo()
    await verify(before)
    await redo()
    await verify(after)
    await undo()
    await verify(before)

    await edit({ type: 'editPath', pathId, edit: { kind: 'update', pointKey: first.key, handles: { side, offset } } })
    await finish()
    await verify(after)
    await undo()
    await verify(before)
    await redo()
    await verify(after)
  }

  await verify(initial)
  const from = await projectPoint(page, pathKey, offsetPoint(first.position, autoHandles.right))
  await drag(from, { x: from.x + 35, y: from.y - 46 })
  const moved = await readPath()
  const { handles } = moved.points[0]!
  if (!handles) throw new Error('拖动后缺少路径切线')
  const { left, right } = handles
  expect(Math.hypot(...axes.map(axis => right[axis] - autoHandles.right[axis]))).toBeGreaterThan(0.1)
  expect(Math.hypot(left.x, left.y, left.z)).toBeCloseTo(4 / 3)
  const ratio = -Math.hypot(left.x, left.y, left.z) / Math.hypot(right.x, right.y, right.z)
  for (const axis of axes) expect(left[axis]).toBeCloseTo(right[axis] * ratio)
  await replayTangent(initial, { ...initial, points: [{ ...first, handles, handleType: 'aligned' }, other] }, 'right', right)

  await edit({ type: 'editPath', pathId, edit: { kind: 'update', pointKey: first.key, handleType: 'free' } })
  await finish()
  const free = { ...initial, points: [{ ...first, handles, handleType: 'free' }, other] }
  await verify(free)
  const freeFrom = await projectPoint(page, pathKey, offsetPoint(first.position, left))
  await drag(freeFrom, { x: freeFrom.x - 24, y: freeFrom.y - 37 })
  const changed = (await readPath()).points[0]!.handles?.left
  if (!changed) throw new Error('拖动后缺少自由路径切线')
  expect(Math.hypot(...axes.map(axis => changed[axis] - left[axis]))).toBeGreaterThan(0.1)
  const dot = axes.reduce((sum, axis) => sum + changed[axis] * right[axis], 0)
  const lengths = Math.hypot(changed.x, changed.y, changed.z) * Math.hypot(right.x, right.y, right.z)
  expect(Math.abs(dot / lengths)).toBeLessThan(0.99)
  const after = { ...initial, points: [{ ...first, handles: { left: changed, right }, handleType: 'free' }, other] }
  await replayTangent(free, after, 'left', changed)

  await reopen()
  for (const client of clients) {
    await enterPathEdit(client)
    await selectPoint(client, first.position)
  }
  await verify(after)
}
