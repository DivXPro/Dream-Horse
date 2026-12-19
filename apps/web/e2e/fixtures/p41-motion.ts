import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { expect, type Page } from '@playwright/test'
import type { GestureHarness } from './stage-gestures.js'

type Key = { id: string; timeMs: number; value: unknown }
type Channel = { kind: string; boneName?: string; keys: Key[] }
type Action = { id: string; channels: Channel[] }
type Strip = {
  id: string; actionId?: string; assetId: string; baked?: boolean; startMs: number
  sourceInMs: number; sourceOutMs: number; blendInMs?: number
  rootAlignment?: { x: number; y: number; z: number; yaw: number }
}
type Track = { kind: 'object' | 'bone'; strips: Strip[] }
type Animation = { tracks: Track[]; actions?: Action[] }

const name = 'MotionManny'
const objectId = 'model:' + name
const blendMs = 200
const fps = 5
const tolerance = 0.01
const transactionTimeout = 45_000

async function uploadWalk(page: Page) {
  const require = createRequire(import.meta.url)
  const asset = require('@dreamerbird/workbench/asset-manifest').seedAssetsManifest.animations
    .find((entry: { key: string }) => entry.key === 'mixamo-walk-in-place')
  const [, dramaId] = /\/dramas\/([^/]+)\/stage\//.exec(new URL(page.url()).hash) ?? []
  if (!asset || !dramaId) throw new Error('缺少步行动作素材或当前剧目 ID')
  const file = await readFile(require.resolve('@dreamerbird/workbench/assets/animations/' + asset.file))
  const library = '/api/dramas/' + dramaId + '/stage-library'
  const uploaded = await page.request.post(library + '/blobs', {
    multipart: { file: { name: asset.file, mimeType: 'model/gltf-binary', buffer: file } },
  })
  await expect(uploaded).toBeOK()
  const { blobId } = await uploaded.json()
  const id = 'walk-' + asset.contentHash
  const stored = await page.request.put(library + '/entries/' + id, {
    data: {
      entry: { id, kind: 'animation', name: asset.name, rig: asset.rig, duration: asset.duration,
        contentHash: asset.contentHash, blobId, createdAt: 0 },
      blobRefs: [{ blobId, role: 'animation' }],
    },
  })
  await expect(stored).toBeOK()
  return id
}

const stripOnTimeline = (page: Page, label: RegExp) =>
  page.getByRole('button', { name: label }).and(page.locator('.cs-strip-row-span'))

async function openTimeline(page: Page) {
  await page.getByRole('region', { name: '场景对象', exact: true })
    .getByRole('listitem').filter({ hasText: /^MotionManny$/ }).click()
  const expand = page.getByTitle('展开时间轴', { exact: true })
  if (await expand.isVisible()) await expand.click()
}

function bakedLayers(doc: Animation) {
  return doc.tracks.flatMap(track => track.strips.filter(strip => strip.baked).map(strip => {
    const { id, actionId, ...properties } = strip
    const action = doc.actions?.find(action => action.id === actionId)
    if (!action) throw new Error('烘焙片段缺少动作数据')
    return { kind: track.kind, properties, channels: action.channels }
  }))
}

export async function checkMotion({ page, observer, edit, send, read, undo, redo, reopen, restart, commitStudio }: GestureHarness) {
  const pages = [page, observer]
  const assetId = await uploadWalk(page)
  await edit({
    type: 'placeModel', assetId: 'dreamhorse-mannequin-manny-mixamo', name, position: { x: 0, y: 0, z: 0 },
  })
  const { trackId } = (await edit({ type: 'createAnimationTrack', objectId })).operation
  const insert = async (startMs: number) => (await edit({
    type: 'insertAnimationClip', objectId, trackId, assetId, startMs,
    sourceInMs: 0, sourceOutMs: 1000, repeat: 1,
  })).operation.clipId as string
  const fromStripId = await insert(0)
  const toStripId = await insert(1000)
  const snapshot = async (): Promise<Animation> =>
    JSON.parse((await read()).sheetsById.Scene.staticOverrides.byObject[name].animationTracks)
  const replay = async (source: string) => {
    const script = 'actor = object("' + objectId + '")\nactor | ' + source
    const before = await snapshot()
    const plan = await send({ type: 'validatePipe', script })
    expect(await snapshot()).toEqual(before)
    const result = await edit({ type: 'executePipe', script })
    expect(result.revision).toBe(plan.revision + 1)
    return result.operation.motion[0]
  }
  async function verifyHistory(before: Animation, after: Animation) {
    await undo(transactionTimeout)
    expect(await snapshot()).toEqual(before)
    await redo(transactionTimeout)
    expect(await snapshot()).toEqual(after)
  }

  const original = await snapshot()
  for (const client of pages) {
    await openTimeline(client)
    await expect(stripOnTimeline(client, /\(1\.00–2\.00s\)$/)).toBeVisible()
  }
  await stripOnTimeline(page, /\(1\.00–2\.00s\)$/).click()
  await page.getByText('自动对齐动作过渡', { exact: true }).click()
  await page.getByRole('spinbutton', { name: '过渡时长 (ms)' }).fill(String(blendMs))
  await commitStudio(() => page.getByRole('button', { name: '对齐到前一片段', exact: true }).click())
  await expect(page.getByRole('status').filter({ hasText: '匹配支撑脚' })).toContainText('过渡 200 ms')
  const aligned = await snapshot()
  const incoming = aligned.tracks.flatMap(track => track.strips).find(strip => strip.id === toStripId)!
  expect(aligned.tracks).toHaveLength(2)
  expect(incoming).toMatchObject({ startMs: 800, blendInMs: 200, rootAlignment: expect.any(Object) })
  expect(incoming.sourceInMs).toBeGreaterThan(0)
  const verifyAligned = async () => {
    expect(await snapshot()).toEqual(aligned)
    for (const client of pages) await expect(stripOnTimeline(client, /\(0\.80–/)).toBeVisible()
  }
  await verifyAligned()
  await verifyHistory(original, aligned)
  await undo(transactionTimeout)
  expect(await snapshot()).toEqual(original)
  const match = await replay('match_motion(fromStripId="' + fromStripId + '", toStripId="' + toStripId
    + '", blendMs=' + blendMs + ', phaseWindowMs=350)')
  expect(match).toMatchObject({
    tool: 'align', data: { fromStripId, toStripId, blendMs, startMs: 800,
      phaseMs: incoming.sourceInMs, offset: incoming.rootAlignment },
  })
  await verifyAligned()
  await verifyHistory(original, aligned)
  await reopen()
  for (const client of pages) await openTimeline(client)
  await verifyAligned()

  await page.locator('.cs-timeline-add').and(page.getByRole('button', { name: '添加', exact: true })).click()
  await page.getByText('烘焙动画…', { exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '烘焙动画', exact: true })
  await dialog.getByRole('spinbutton', { name: '采样帧率' }).fill(String(fps))
  await commitStudio(() => dialog.getByRole('button', { name: '烘焙动画', exact: true }).click())
  await expect(dialog).toBeHidden()
  const studioBake = await snapshot()
  expect(studioBake.tracks.slice(0, aligned.tracks.length)).toEqual(aligned.tracks)
  const layers = bakedLayers(studioBake)
  expect(layers.map(layer => [layer.kind, layer.channels.length])).toEqual([['object', 3], ['bone', 65]])
  const endMs = layers[0]!.properties.sourceOutMs
  const frames = Math.ceil(endMs * fps / 1000) + 1
  const times = Array.from({ length: frames }, (_, i) => i === frames - 1 ? endMs : i * 1000 / fps)
  for (const { channels } of layers)
    for (const { keys } of channels) expect(keys.map(key => key.timeMs)).toEqual(times)
  const arm = layers[1]!.channels.find(channel => channel.boneName === 'mixamorigLeftArm')!
  expect(arm.keys[1]!.value).not.toEqual(arm.keys[0]!.value)
  const verifyBaked = async () => {
    for (const client of pages) {
      await expect(stripOnTimeline(client, /^烘焙动画 \(/)).toHaveCount(2)
      await expect(stripOnTimeline(client, /\(0\.80–/)).toBeVisible()
    }
  }
  await verifyBaked()
  await verifyHistory(aligned, studioBake)
  await undo(transactionTimeout)
  expect(await snapshot()).toEqual(aligned)
  const bake = await replay('bake_motion(fps=' + fps + ')')
  expect(bake).toMatchObject({
    tool: 'bake', data: { fps, durationMs: endMs, frames, keyCount: frames * 68, boneCount: 65 },
  })
  const baked = await snapshot()
  expect(baked.tracks.slice(0, aligned.tracks.length)).toEqual(aligned.tracks)
  expect(bakedLayers(baked)).toEqual(layers)
  await verifyBaked()
  await verifyHistory(aligned, baked)
  await reopen()
  for (const client of pages) await openTimeline(client)
  await verifyBaked()
  expect(await snapshot()).toEqual(baked)

  const objectStrip = baked.tracks.find(track => track.kind === 'object')!.strips[0]!
  const bakedAction = baked.actions!.find(action => action.id === objectStrip.actionId)!
  await stripOnTimeline(page, /^烘焙动画 \(/).first().dblclick()
  await page.getByText('关键帧处理', { exact: true }).click()
  await page.getByRole('spinbutton', { name: '误差（单位或弧度）' }).fill(String(tolerance))
  await page.getByRole('button', { name: '简化', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '修改通道' }))
    .toHaveText('关键帧 ' + frames * 3 + ' → 6 · 修改通道 3')
  const apply = page.getByRole('button', { name: '保存并退出', exact: true })
  const agentMenu = page.getByRole('button', { name: '梦马', exact: true })
  await apply.scrollIntoViewIfNeeded()
  const applyBounds = (await apply.boundingBox())!
  const agentBounds = (await agentMenu.boundingBox())!
  expect(applyBounds.x + applyBounds.width).toBeLessThanOrEqual(agentBounds.x)
  const [manifest, firstChunk, secondChunk] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST'
      && new URL(response.url()).pathname.endsWith('/transactions')),
    page.waitForResponse(response => response.request().method() === 'PUT'
      && /\/transactions\/[^/]+\/chunks\/0$/.test(new URL(response.url()).pathname)),
    page.waitForResponse(response => response.request().method() === 'PUT'
      && /\/transactions\/[^/]+\/chunks\/1$/.test(new URL(response.url()).pathname)),
    commitStudio(() => apply.click(), transactionTimeout),
  ])
  expect(manifest.request().postDataJSON()).toMatchObject({ totalEdits: frames * 3 - 6, totalChunks: 2 })
  for (const response of [manifest, firstChunk, secondChunk]) expect(response.ok()).toBe(true)
  const refined = await snapshot()
  expect(refined.tracks).toEqual(baked.tracks)
  expect(refined.actions?.filter(action => action.id !== bakedAction.id))
    .toEqual(baked.actions!.filter(action => action.id !== bakedAction.id))
  expect(refined.actions?.find(action => action.id === bakedAction.id)).toEqual({
    ...bakedAction,
    channels: bakedAction.channels.map(channel => ({ ...channel, keys: [channel.keys[0]!, channel.keys.at(-1)!] })),
  })
  await verifyHistory(baked, refined)
  await undo(transactionTimeout)
  expect(await snapshot()).toEqual(baked)
  const result = await replay('refine_action(stripId="' + objectStrip.id + '", operation="simplify", tolerance=' + tolerance + ')')
  expect(result).toMatchObject({
    tool: 'refine', data: { stripId: objectStrip.id, before: frames * 3, after: 6, changedChannels: 3 },
  })
  expect(await snapshot()).toEqual(refined)
  await restart()
  expect(await snapshot()).toEqual(refined)
  for (const client of pages) await openTimeline(client)
  await verifyBaked()
  for (const expected of [baked, aligned, original]) {
    await undo(transactionTimeout)
    expect(await snapshot()).toEqual(expected)
  }
  for (const expected of [aligned, baked, refined]) {
    await redo(transactionTimeout)
    expect(await snapshot()).toEqual(expected)
  }
  await reopen()
  for (const client of pages) await openTimeline(client)
  await verifyBaked()
  expect(await snapshot()).toEqual(refined)
}
