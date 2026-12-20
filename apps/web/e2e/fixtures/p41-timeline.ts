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

export function checkTimelineMultiObject(harness: GestureHarness) {
  return checkKeyDrag(harness, 'objects')
}

export function checkLargeSelection(harness: GestureHarness) {
  return checkKeyDrag(harness, 'large')
}

type Track = {
  keyframes: { byId: Record<string, { id: string; position: number; value: number }> }
}
type Tracks = { trackData: Record<string, Track>; trackIdByPropPath: Record<string, string> }
type ObjectTracks = Record<string, Tracks>

async function center(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('时间轴关键帧缺少可见坐标')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function checkKeyDrag({ page, observer, edit, send, finish, read, undo, redo, reopen, drag }: GestureHarness,
  selection: 'single' | 'range' | 'tracks' | 'objects' | 'large') {
  const pages = [page, observer]
  const objects = [{ name: 'TimelineBox', properties: ['position.x'] }]
  if (selection === 'tracks' || selection === 'objects' || selection === 'large') objects[0]!.properties.push('position.y')
  if (selection === 'objects') objects.push({ name: 'TimelineSphere', properties: ['position.z'] })
  const selected = selection === 'large' ? Array.from({ length: 33 }, (_, i) => (i + 4) / 8) : [1, 2]
  const timesSeconds = selection === 'single' ? [2] : selected
  const positions = [...selected, selected.at(-1)! + 2]
  const pivot = selected.length - 1
  const reference = selected.length
  for (const [index, { name }] of objects.entries()) {
    await edit({ type: 'placePrimitive', name, kind: index === 0 ? 'box' : 'sphere', position: { x: index * 3, y: 0, z: 0 } })
  }
  const tracks = objects.flatMap(({ name, properties }, index) => properties.map(property => ({
    name, objectId: `model:${name}`, variable: `object${index}`, property,
  })))
  await edit({
    type: 'executePipe',
    script: [
      ...objects.map(({ name }, index) => `object${index} = object("model:${name}")`),
      ...tracks.map(({ variable, property }, index) =>
        [variable, ...positions.map(time => `keyframe("${property}", ${time}, ${time + index})`)].join(' | ')),
    ].join('\n'),
  })
  await finish()

  const readTracks = async (): Promise<ObjectTracks> => (await read()).sheetsById.Scene.sequence.tracksByObject
  const before = await readTracks()
  const after = structuredClone(before)
  const rows = tracks.map(({ name, property }, index) => {
    const path = property.split('.')
    const id = before[name]!.trackIdByPropPath[JSON.stringify(path)]!
    const keys = Object.values(before[name]!.trackData[id]!.keyframes.byId).sort((a, b) => a.position - b.position)
    expect(keys.map(key => [key.position, key.value])).toEqual(positions.map(t => [t, t + index]))
    for (const key of keys) {
      if (timesSeconds.includes(key.position)) {
        after[name]!.trackData[id]!.keyframes.byId[key.id]!.position = key.position + 1
      }
    }
    const dot = (client: Page, key: number) => client.locator(
      `[data-shared-keyframe=${JSON.stringify(JSON.stringify([name, path, keys[key]!.id]))}]`,
    )
    return { name, id, keys, dot }
  })

  async function openTimeline(client: Page) {
    const outline = client.getByRole('region', { name: '场景对象', exact: true })
    for (const [index, { name }] of objects.entries()) {
      await outline.getByRole('listitem').filter({ hasText: new RegExp(`^${name}$`) })
        .click({ modifiers: index === 0 ? [] : ['ControlOrMeta'] })
    }
    const expand = client.getByTitle('展开时间轴', { exact: true })
    if (await expand.isVisible()) await expand.click()
    for (const row of rows) {
      await row.dot(client, pivot).scrollIntoViewIfNeeded()
      for (const index of row.keys.keys()) await expect(row.dot(client, index)).toBeInViewport()
    }
  }

  async function verify(expected: ObjectTracks) {
    expect(await readTracks()).toEqual(expected)
    for (const { name, id, keys, dot } of rows) {
      const positions = keys.map(key => expected[name]!.trackData[id]!.keyframes.byId[key.id]!.position)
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
    const ends = await Promise.all(rows.map(async row => ({
      start: await center(row.dot(page, 0)), end: await center(row.dot(page, pivot)),
    })))
    await page.keyboard.down('Shift')
    await page.mouse.move(Math.min(...ends.map(({ start }) => start.x)) - 14, Math.min(...ends.map(({ start }) => start.y)) - 7)
    await page.mouse.down()
    await page.mouse.move(Math.max(...ends.map(({ end }) => end.x)) + 14, Math.max(...ends.map(({ end }) => end.y)) + 7, { steps: 10 })
    await page.mouse.up()
    await page.keyboard.up('Shift')
    await verify(before)
    expect((await send({ type: 'inspect' })).revision).toBe(baseline)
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
  const [primary, ...additionalTracks] = tracks.map(({ objectId, property }) => ({ objectId, property, timesSeconds }))
  const operation = {
    type: 'editTimelineKeys', ...primary!, edit: { kind: 'move', deltaSeconds: 1 },
    ...(additionalTracks.length > 0 && { additionalTracks }),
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

export async function checkTransformClip({ edit, read, send, restart, undo, redo }: GestureHarness) {
  const name = 'AxisBox'
  const objectId = 'model:' + name
  await edit({ type: 'placePrimitive', name, kind: 'box', position: { x: 0, y: 0, z: 0 } })
  await edit({
    type: 'executePipe',
    script: 'box = object("model:AxisBox") | keyframe("position.x", 1, 2) | keyframe("position.x", 2, 4) | keyframe("position.y", 1, 3)',
  })
  const tracks = async () => (await read()).sheetsById.Scene.sequence.tracksByObject[name]
  const original = await tracks()
  const { clipId } = (await edit({ type: 'packTransform', objectId, property: 'position', axis: 'x' })).operation
  const remaining = await tracks()
  expect(Object.keys(remaining.trackIdByPropPath)).toEqual(['["position","y"]'])
  await restart()
  const resources = await send({ type: 'listResources', kind: 'animationTracks', objectId })
  expect(resources.entries).toContainEqual(expect.objectContaining({
    trackKind: 'object', clips: [expect.objectContaining({ id: clipId })],
  }))
  await undo()
  expect(await tracks()).toEqual(original)
  await redo()
  expect(await tracks()).toEqual(remaining)
  await edit({ type: 'unpackTransform', objectId, clipId })
  expect(await tracks()).toEqual(original)
  await undo()
  expect(await tracks()).toEqual(remaining)
  await redo()
  expect(await tracks()).toEqual(original)
}

export async function checkOutline({ edit, read, undo, redo, reopen }: GestureHarness) {
  for (const name of ['First', 'Second', 'Third']) {
    await edit({ type: 'placePrimitive', name, kind: 'box', position: { x: 0, y: 0, z: 0 } })
  }
  const layout = async () => JSON.parse((await read()).sheetsById.Scene.staticOverrides.byObject['Workbench / Tree'].layout)
  const change = (action: string, ...names: string[]) => edit({
    type: 'editOutline', action, objectIds: names.map(name => 'model:' + name),
  })
  await change('hide', 'First', 'Second')
  await change('show', 'First')
  await change('moveToFront', 'Third', 'First', 'Second')
  await change('moveToFront', 'Second')
  expect(await layout()).toMatchObject({ hidden: ['Second'], order: ['Second', 'Third', 'First'] })
  await undo()
  expect(await layout()).toMatchObject({ hidden: ['Second'], order: ['Third', 'First', 'Second'] })
  await redo()
  await reopen()
  expect(await layout()).toMatchObject({ hidden: ['Second'], order: ['Second', 'Third', 'First'] })
}
