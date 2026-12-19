import { expect, type Locator, type Page } from '@playwright/test'
import type { GestureHarness } from './stage-gestures.js'

export async function checkTimeline({ page, observer, edit, send, finish, read, undo, redo, reopen, drag }: GestureHarness) {
  const name = 'TimelineBox'
  const objectId = `model:${name}`
  const property = 'position.x'
  const path = property.split('.')
  const propertyKey = JSON.stringify(path)
  const pages = [page, observer]

  await edit({ type: 'placePrimitive', name, kind: 'box', position: { x: 0, y: 0, z: 0 } })
  await edit({
    type: 'executePipe',
    script: `a = object("${objectId}")\na | keyframe("${property}", 1, 1) | keyframe("${property}", 2, 2) | keyframe("${property}", 4, 4)`,
  })
  await finish()

  const trackOf = async () => {
    const { trackData, trackIdByPropPath } = (await read()).sheetsById.Scene.sequence.tracksByObject[name]
    return trackData[trackIdByPropPath[propertyKey]] as {
      keyframes: { byId: Record<string, { id: string; position: number; value: number }> }
    }
  }
  const before = await trackOf()
  const keys = Object.values(before.keyframes.byId).sort((left, right) => left.position - right.position)
  expect(keys.map(key => [key.position, key.value])).toEqual([[1, 1], [2, 2], [4, 4]])
  const [first, middle, last] = [keys[0]!, keys[1]!, keys[2]!]
  const after = structuredClone(before)
  after.keyframes.byId[middle.id]!.position = 3

  const dot = (client: Page, keyId: string) => client.locator(
    `[data-shared-keyframe=${JSON.stringify(JSON.stringify([name, path, keyId]))}]`,
  )
  async function center(locator: Locator) {
    const box = await locator.boundingBox()
    if (!box) throw new Error('时间轴关键帧缺少可见坐标')
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  async function openTimeline(client: Page) {
    await client.getByRole('region', { name: '场景对象', exact: true })
      .getByRole('listitem').filter({ hasText: /^TimelineBox$/ }).click()
    const expand = client.getByTitle('展开时间轴', { exact: true })
    if (await expand.isVisible()) await expand.click()
    await dot(client, middle.id).scrollIntoViewIfNeeded()
    for (const key of keys) await expect(dot(client, key.id)).toBeInViewport()
  }
  async function verify(track: typeof before) {
    expect(await trackOf()).toEqual(track)
    const time = track.keyframes.byId[middle.id]!.position
    for (const client of pages) {
      await expect.poll(async () => {
        const [start, target, end] = await Promise.all([
          center(dot(client, first.id)), center(dot(client, middle.id)), center(dot(client, last.id)),
        ])
        return (target.x - start.x) / (end.x - start.x)
      }).toBeCloseTo((time - first.position) / (last.position - first.position), 2)
    }
  }

  for (const client of pages) await openTimeline(client)
  await verify(before)
  await dot(page, middle.id).hover()
  const from = await center(dot(page, middle.id))
  const end = await center(dot(page, last.id))
  await drag(from, { x: (from.x + end.x) / 2, y: from.y })
  await verify(after)
  await undo()
  await verify(before)
  await redo()
  await verify(after)
  await undo()
  await verify(before)

  const { revision } = await send({ type: 'inspect' })
  const replay = await edit({
    type: 'editTimelineKeys', objectId, property, timesSeconds: [2], edit: { kind: 'move', deltaSeconds: 1 },
  })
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
