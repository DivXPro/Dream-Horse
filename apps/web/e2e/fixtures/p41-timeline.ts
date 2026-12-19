import { expect, type Locator, type Page } from '@playwright/test'
import type { GestureHarness } from './stage-gestures.js'

export function checkTimeline(harness: GestureHarness) {
  return checkKeyDrag(harness, 'single')
}

export function checkTimelineSelection(harness: GestureHarness) {
  return checkKeyDrag(harness, 'range')
}

export function checkTimelineTracks(harness: GestureHarness) {
  return checkKeyDrag(harness, 'tracks')
}

export function checkLargeSelection(harness: GestureHarness) {
  return checkKeyDrag(harness, 'large')
}

type Track = {
  keyframes: { byId: Record<string, { id: string; position: number; value: number }> }
}
type Tracks = { trackData: Record<string, Track>; trackIdByPropPath: Record<string, string> }

async function center(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('时间轴关键帧缺少可见坐标')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function checkKeyDrag({ page, observer, edit, send, finish, read, undo, redo, reopen, drag }: GestureHarness,
  selection: 'single' | 'range' | 'tracks' | 'large') {
  const name = 'TimelineBox'
  const objectId = 'model:' + name
  const pages = [page, observer]
  const properties = selection === 'tracks' || selection === 'large' ? ['position.x', 'position.y'] : ['position.x']
  const selected = selection === 'large' ? Array.from({ length: 33 }, (_, i) => (i + 4) / 8) : [1, 2]
  const timesSeconds = selection === 'single' ? [2] : selected
  const positions = [...selected, selected.at(-1)! + 2]
  const pivot = selected.length - 1
  const reference = selected.length
  await edit({ type: 'placePrimitive', name, kind: 'box', position: { x: 0, y: 0, z: 0 } })
  await edit({
    type: 'executePipe',
    script: [`a = object("${objectId}")`, ...properties.map((prop, i) =>
      ['a', ...positions.map(time => `keyframe("${prop}", ${time}, ${time + i})`)].join(' | '))].join('\n'),
  })
  await finish()

  const readTracks = async (): Promise<Tracks> => (await read()).sheetsById.Scene.sequence.tracksByObject[name]
  const before = await readTracks()
  const after = structuredClone(before)
  const rows = properties.map((property, index) => {
    const path = property.split('.')
    const id = before.trackIdByPropPath[JSON.stringify(path)]!
    const keys = Object.values(before.trackData[id]!.keyframes.byId).sort((a, b) => a.position - b.position)
    expect(keys.map(key => [key.position, key.value])).toEqual(positions.map(t => [t, t + index]))
    for (const key of keys) {
      if (timesSeconds.includes(key.position)) {
        after.trackData[id]!.keyframes.byId[key.id]!.position = key.position + 1
      }
    }
    const dot = (client: Page, key: number) => client.locator(
      `[data-shared-keyframe=${JSON.stringify(JSON.stringify([name, path, keys[key]!.id]))}]`,
    )
    return { id, keys, dot }
  })

  async function openTimeline(client: Page) {
    await client.getByRole('region', { name: '场景对象', exact: true })
      .getByRole('listitem').filter({ hasText: /^TimelineBox$/ }).click()
    const expand = client.getByTitle('展开时间轴', { exact: true })
    if (await expand.isVisible()) await expand.click()
    for (const row of rows) {
      await row.dot(client, pivot).scrollIntoViewIfNeeded()
      for (const index of row.keys.keys()) await expect(row.dot(client, index)).toBeInViewport()
    }
  }

  async function verify(expected: Tracks) {
    expect(await readTracks()).toEqual(expected)
    for (const { id, keys, dot } of rows) {
      const positions = keys.map(key => expected.trackData[id]!.keyframes.byId[key.id]!.position)
      const ratio = (positions[pivot]! - positions[0]!) / (positions[reference]! - positions[0]!)
      for (const client of pages) {
        await expect.poll(async () => {
          const [start, target, end] = await Promise.all([
            center(dot(client, 0)), center(dot(client, pivot)), center(dot(client, reference)),
          ])
          return (target.x - start.x) / (end.x - start.x)
        }).toBeCloseTo(ratio, 2)
      }
    }
  }

  for (const client of pages) await openTimeline(client)
  await verify(before)
  const { revision: baseline } = await send({ type: 'inspect' })
  const { dot } = rows[0]!
  if (selection !== 'single') {
    const start = await center(dot(page, 0))
    const end = await center(rows.at(-1)!.dot(page, pivot))
    await page.keyboard.down('Shift')
    await page.mouse.move(start.x - 14, Math.min(start.y, end.y) - 7)
    await page.mouse.down()
    await page.mouse.move(end.x + 14, Math.max(start.y, end.y) + 7, { steps: 10 })
    await page.mouse.up()
    await page.keyboard.up('Shift')
    await verify(before)
  }
  await dot(page, pivot).hover()
  const from = await center(dot(page, pivot))
  const end = await center(dot(page, reference))
  await drag(from, { x: (from.x + end.x) / 2, y: from.y })
  await verify(after)
  expect((await send({ type: 'inspect' })).revision).toBe(baseline + 1)
  await undo()
  await verify(before)
  await redo()
  await verify(after)
  await undo()
  await verify(before)

  const { revision } = await send({ type: 'inspect' })
  const operation = {
    type: 'editTimelineKeys', objectId, property: properties[0], timesSeconds, edit: { kind: 'move', deltaSeconds: 1 },
    ...(properties.length > 1 && { additionalTracks: [{ objectId, property: properties[1], timesSeconds }] }),
  }
  const replay = await edit(operation)
  expect(replay.operation).toEqual(operation)
  expect(replay.revision).toBe(revision + 1)
  await finish()
  await verify(after)
  await undo()
  await verify(before)
  await redo()
  await verify(after)
  await reopen()
  for (const client of pages) await openTimeline(client)
  await verify(after)
}
