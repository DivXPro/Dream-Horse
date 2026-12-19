import { expect, type Page } from '@playwright/test'
import type { Camera, Group } from 'three'
import type { GestureHarness } from './stage-gestures.js'

type Vector = { x: number; y: number; z: number }
type PathPoint = { key: string; position: Vector }
type PathRoot = Group & { __r3f: { root: { getState(): { camera: Camera } } } }

const axes = ['x', 'y', 'z'] as const

async function projectPoint(page: Page, pathKey: string, position: Vector) {
  const canvas = page.getByRole('region', { name: '摄影棚画布', exact: true }).locator('canvas').first()
  const project = () => canvas.evaluate((element, { pathKey, position }) => {
    const scene = window as Window & { __cameraPathLines?: Record<string, { pathRoot: PathRoot }> }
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

export async function checkPath({ page, observer, edit, finish, read, undo, redo, reopen, drag }: GestureHarness) {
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

  for (const client of clients) {
    await enterPathEdit(client)
    await selectPoint(client, first.position)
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
