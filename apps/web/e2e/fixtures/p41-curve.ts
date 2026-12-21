import { expect, type Locator, type Page } from '@playwright/test'
import type { GestureHarness } from './stage-gestures.js'

type Handles = [number, number, number, number]
type Frame = { id: string; position: number; value: number; type: 'bezier' | 'hold'; handles: Handles }
type Track = { keyframes: { byId: Record<string, Frame> } }
type Point = { x: number; y: number }

async function center(locator: Locator) {
  const bounds = await locator.boundingBox()
  if (!bounds) throw new Error('曲线编辑器标记缺少可见坐标')
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
}

export async function checkCurveHandle({ page, observer, edit, finish, read, undo, redo, reopen, drag }: GestureHarness) {
  const name = 'CurveBox'
  const objectId = `model:${name}`
  const property = 'position.x'
  const clients = [page, observer]
  const setCurve = (position: number, handles: Handles) => edit({
    type: 'editTimelineKeys', objectId, property, timesSeconds: [position],
    edit: { kind: 'curve', interpolation: 'bezier', handles },
  })

  await edit({ type: 'placePrimitive', name, kind: 'box', position: { x: 0, y: 0, z: 0 } })
  await edit({
    type: 'executePipe',
    script: `a = object("${objectId}")\na | keyframe("${property}", 1, 1) | keyframe("${property}", 4, 4)`,
  })
  await setCurve(1, [0.5, 0.5, 0.28, 0.25])
  await finish()

  const trackOf = async (): Promise<Track> => {
    const { trackData, trackIdByPropPath } = (await read()).sheetsById.Scene.sequence.tracksByObject[name]
    return trackData[trackIdByPropPath[JSON.stringify(property.split('.'))]]
  }
  const before = await trackOf()
  const keys = Object.values(before.keyframes.byId).sort((left, right) => left.position - right.position)
  expect(keys.map(key => [key.position, key.value])).toEqual([[1, 1], [4, 4]])
  const [startKey, endKey] = [keys[0]!, keys[1]!]
  const handle = (client: Page, side: 'left' | 'right') => client.locator(`[data-graph-handle="${side}"]`)
  const graphKey = (client: Page, id: string) => client.locator(`[data-graph-keyframe=${JSON.stringify(id)}]`)

  async function openGraph(client: Page) {
    await client.getByRole('region', { name: '场景对象', exact: true }).getByText(name, { exact: true }).click()
    const expand = client.getByTitle('展开时间轴', { exact: true })
    if (await expand.isVisible()) await expand.click()
    const outgoing = handle(client, 'left')
    if (!await outgoing.isVisible()) {
      const dot = client.locator(`[data-shared-keyframe=${JSON.stringify(JSON.stringify([name, property.split('.'), startKey.id]))}]`)
      await dot.scrollIntoViewIfNeeded()
      const toolbar = client.getByRole('toolbar', { name: '时间轴', exact: true })
      await toolbar.getByRole('button', { name: /^(时间轴|关键帧|曲线编辑器)$/ }).click()
      const mode = client.getByRole('menuitemradio', { name: '曲线编辑器', exact: true })
      await expect(mode).toBeEnabled()
      await mode.click()
    }
    await expect(outgoing).toBeInViewport()
    await expect(handle(client, 'right')).toBeInViewport()
  }

  async function verify(track: Track) {
    expect(await trackOf()).toEqual(track)
    const first = track.keyframes.byId[startKey.id]!
    const last = track.keyframes.byId[endKey.id]!
    for (const client of clients) {
      await expect.poll(async () => {
        const [start, end, outgoing, incoming] = await Promise.all([
          center(graphKey(client, startKey.id)), center(graphKey(client, endKey.id)),
          center(handle(client, 'left')), center(handle(client, 'right')),
        ])
        const ratio = (point: Point) => [
          (point.x - start.x) / (end.x - start.x),
          (point.y - start.y) / (end.y - start.y),
        ]
        return [...ratio(outgoing), ...ratio(incoming)]
      }).toEqual([...first.handles.slice(2), ...last.handles.slice(0, 2)].map(value => expect.closeTo(value, 2)))
    }
  }

  async function replayHandle(track: Track, side: 'left' | 'right', destination: (from: Point) => Point) {
    const locator = handle(page, side)
    await locator.hover()
    const from = await center(locator)
    await drag(from, destination(from))
    const id = side === 'left' ? startKey.id : endKey.id
    const frame = track.keyframes.byId[id]!
    const { handles } = (await trackOf()).keyframes.byId[id]!
    const expected = structuredClone(track)
    expected.keyframes.byId[id]!.handles = side === 'left'
      ? [frame.handles[0], frame.handles[1], handles[2], handles[3]]
      : [handles[0], handles[1], frame.handles[2], frame.handles[3]]
    await verify(expected)
    await undo()
    await verify(track)
    await redo()
    await verify(expected)
    await undo()
    await verify(track)

    await setCurve(frame.position, handles)
    await finish()
    await verify(expected)
    await undo()
    await verify(track)
    await redo()
    await verify(expected)
    return expected
  }

  for (const client of clients) await openGraph(client)
  await verify(before)
  const outgoing = await replayHandle(before, 'left', from => ({ x: from.x + 23, y: from.y - 8 }))
  const outgoingHandles = outgoing.keyframes.byId[startKey.id]!.handles
  expect(outgoingHandles[2]).toBeGreaterThan(startKey.handles[2])
  expect(outgoingHandles[3]).toBeGreaterThan(startKey.handles[3])

  const end = await center(graphKey(page, endKey.id))
  const after = await replayHandle(outgoing, 'right', from => ({ x: from.x - 23, y: end.y - 12 }))
  const incomingHandles = after.keyframes.byId[endKey.id]!.handles
  expect(incomingHandles[0]).toBeLessThan(endKey.handles[0])
  expect(incomingHandles[1]).toBeGreaterThan(1)
  await reopen()
  for (const client of clients) await openGraph(client)
  await verify(after)
}
