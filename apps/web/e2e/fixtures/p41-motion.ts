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
type Track = { id: string; kind: 'object' | 'bone'; strips: Strip[] }
type Animation = { tracks: Track[]; actions?: Action[] }
type MotionAsset = { key: string; file: string; name: string; rig: string; duration: number; contentHash: string }

const name = 'MotionManny'
const objectId = 'model:' + name
const blendMs = 200
const fps = 5
const tolerance = 0.01
const transactionTimeout = 45_000

async function uploadMotion(page: Page, key: string) {
  const require = createRequire(import.meta.url)
  const entries: MotionAsset[] = require('@dreamerbird/workbench/asset-manifest').seedAssetsManifest.animations
  const asset = entries.find(entry => entry.key === key)
  const [, dramaId] = /\/dramas\/([^/]+)\/stage\//.exec(new URL(page.url()).hash) ?? []
  if (!asset || !dramaId) throw new Error('缺少动作素材或当前剧目 ID：' + key)
  const library = '/api/dramas/' + dramaId + '/stage-library'
  const id = 'motion-' + asset.contentHash
  const entryPath = library + '/entries/' + id
  const entry = { id, kind: 'animation', name: asset.name, rig: asset.rig, duration: asset.duration, contentHash: asset.contentHash }
  const existing = await page.request.get(entryPath)
  if (existing.status() !== 404) {
    await expect(existing).toBeOK()
    expect(await existing.json()).toMatchObject({ entry })
    return { id, name: asset.name }
  }
  const file = await readFile(require.resolve('@dreamerbird/workbench/assets/animations/' + asset.file))
  const uploaded = await page.request.post(library + '/blobs', {
    multipart: { file: { name: asset.file, mimeType: 'model/gltf-binary', buffer: file } },
  })
  await expect(uploaded).toBeOK()
  const { blobId } = await uploaded.json()
  const stored = await page.request.put(entryPath, {
    data: {
      entry: { ...entry, blobId, createdAt: 0 },
      blobRefs: [{ blobId, role: 'animation' }],
    },
  })
  await expect(stored).toBeOK()
  return { id, name: asset.name }
}

const stripOnTimeline = (page: Page, label: string | RegExp) =>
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

async function setupMotion({ edit, send, read, undo, redo }: GestureHarness) {
  await edit({
    type: 'placeModel', assetId: 'dreamhorse-mannequin-manny-mixamo', name, position: { x: 0, y: 0, z: 0 },
  })
  const { trackId } = (await edit({ type: 'createAnimationTrack', objectId })).operation
  const insert = async (assetId: string, startMs: number, sourceOutMs: number) => (await edit({
    type: 'insertAnimationClip', objectId, trackId, assetId, startMs,
    sourceInMs: 0, sourceOutMs, repeat: 1,
  })).operation.clipId as string
  const snapshot = async (): Promise<Animation> =>
    JSON.parse((await read()).sheetsById.Scene.staticOverrides.byObject[name].animationTracks)
  const replay = async (...operations: string[]) => {
    const script = [`actor = object("${objectId}")`, ...operations.map(source => `actor | ${source}`)].join('\n')
    const before = await snapshot()
    const plan = await send({ type: 'validatePipe', script })
    expect(await snapshot()).toEqual(before)
    const result = await edit({ type: 'executePipe', script })
    expect(result.revision).toBe(plan.revision + 1)
    return result.operation.motion?.[0]
  }
  async function verifyHistory(before: Animation, after: Animation) {
    await undo(transactionTimeout)
    expect(await snapshot()).toEqual(before)
    await redo(transactionTimeout)
    expect(await snapshot()).toEqual(after)
  }
  return { insert, snapshot, replay, verifyHistory }
}

async function alignInStudio({ page, commitStudio }: GestureHarness, label: string | RegExp, durationMs: number, phaseWindowMs: number) {
  await stripOnTimeline(page, label).click()
  const summary = page.getByText('自动对齐动作过渡', { exact: true })
  const panel = summary.locator('..')
  const apply = panel.getByRole('button', { name: '对齐到前一片段', exact: true })
  if (!await apply.isVisible()) await summary.click()
  await panel.getByRole('spinbutton', { name: '过渡时长 (ms)' }).fill(String(durationMs))
  await panel.getByRole('spinbutton', { name: '步态搜索范围 (ms)' }).fill(String(phaseWindowMs))
  await commitStudio(() => apply.click())
  await expect(panel.getByRole('status')).toContainText('过渡 ' + durationMs + ' ms')
  await expect(panel.getByRole('status')).toContainText('匹配支撑脚')
}

async function bakeInStudio({ page, commitStudio }: GestureHarness, sampleRate: number) {
  await page.locator('.cs-timeline-add').and(page.getByRole('button', { name: '添加', exact: true })).click()
  await page.getByText('烘焙动画…', { exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '烘焙动画', exact: true })
  await dialog.getByRole('spinbutton', { name: '采样帧率' }).fill(String(sampleRate))
  await commitStudio(() => dialog.getByRole('button', { name: '烘焙动画', exact: true }).click(), transactionTimeout)
  await expect(dialog).toBeHidden()
}

export async function checkMotion(harness: GestureHarness) {
  const { page, observer, undo, reopen, restart, redo, commitStudio } = harness
  const pages = [page, observer]
  const { id: assetId } = await uploadMotion(page, 'mixamo-walk-in-place')
  const { insert, snapshot, replay, verifyHistory } = await setupMotion(harness)
  const fromStripId = await insert(assetId, 0, 1000)
  const toStripId = await insert(assetId, 1000, 1000)
  const original = await snapshot()
  for (const client of pages) {
    await openTimeline(client)
    await expect(stripOnTimeline(client, /\(1\.00–2\.00s\)$/)).toBeVisible()
  }
  await alignInStudio(harness, /\(1\.00–2\.00s\)$/, blendMs, 350)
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

  await bakeInStudio(harness, fps)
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

function findStrip(doc: Animation, id: string) {
  const strip = doc.tracks.flatMap(track => track.strips).find(strip => strip.id === id)
  if (!strip) throw new Error('未找到动作片段：' + id)
  return strip
}

export async function checkMotionCombinations(harness: GestureHarness) {
  const { page, observer, undo, reopen } = harness
  const walk = await uploadMotion(page, 'mixamo-walk-in-place')
  const run = await uploadMotion(page, 'mixamo-locomotion-running')
  const turn = await uploadMotion(page, 'mixamo-locomotion-right-turn-90')
  expect(new Set([walk.id, run.id, turn.id]).size).toBe(3)
  const { insert, snapshot, replay, verifyHistory } = await setupMotion(harness)
  const walkId = await insert(walk.id, 0, 1000)
  const runId = await insert(run.id, 1000, 650)
  const turnId = await insert(turn.id, 1650, 900)
  const clips = new Map([[walkId, walk], [runId, run], [turnId, turn]])
  const pages = [page, observer]
  const label = (strip: Strip) => {
    const format = (ms: number) => (ms / 1000).toFixed(2)
    const endMs = strip.startMs + strip.sourceOutMs - strip.sourceInMs
    return `${clips.get(strip.id)!.name} (${format(strip.startMs)}–${format(endMs)}s)`
  }
  async function verify(doc: Animation) {
    expect(await snapshot()).toEqual(doc)
    for (const [id, asset] of clips) {
      const strip = findStrip(doc, id)
      expect(strip.assetId).toBe(asset.id)
      for (const client of pages) await expect(stripOnTimeline(client, label(strip))).toBeVisible()
    }
  }

  for (const client of pages) await openTimeline(client)
  let before = await snapshot()
  await verify(before)
  for (const { fromId, toId, durationMs, phaseWindowMs, blendInMs, blendOutMs, addedTracks } of [
    { fromId: walkId, toId: runId, durationMs: 200, phaseWindowMs: 180, blendInMs: 200, blendOutMs: 0, addedTracks: 1 },
    { fromId: runId, toId: turnId, durationMs: 175, phaseWindowMs: 160, blendInMs: 0, blendOutMs: 175, addedTracks: 0 },
  ]) {
    const from = findStrip(before, fromId)
    const target = findStrip(before, toId)
    const startMs = from.startMs + from.sourceOutMs - from.sourceInMs - durationMs
    await alignInStudio(harness, label(target), durationMs, phaseWindowMs)
    const aligned = await snapshot()
    const incoming = findStrip(aligned, toId)
    expect(aligned.tracks).toHaveLength(before.tracks.length + addedTracks)
    expect(incoming).toMatchObject({ startMs, blendInMs, sourceOutMs: target.sourceOutMs })
    expect(findStrip(aligned, fromId)).toMatchObject({ blendOutMs })
    expect(incoming.sourceInMs).toBeGreaterThanOrEqual(target.sourceInMs)
    expect(incoming.sourceInMs).toBeLessThanOrEqual(target.sourceInMs + phaseWindowMs)
    expect(incoming.rootAlignment).toMatchObject({
      x: expect.any(Number), y: expect.any(Number), z: expect.any(Number), yaw: expect.any(Number),
    })
    expect(Math.abs(incoming.rootAlignment!.yaw)).toBeLessThanOrEqual(Math.PI)
    await verify(aligned)
    await verifyHistory(before, aligned)
    await undo(transactionTimeout)
    await verify(before)
    const result = await replay(
      `match_motion(fromStripId="${fromId}", toStripId="${toId}", blendMs=${durationMs}, phaseWindowMs=${phaseWindowMs})`,
    )
    expect(result).toMatchObject({
      tool: 'align', data: { fromStripId: fromId, toStripId: toId, blendMs: durationMs, startMs,
        phaseMs: incoming.sourceInMs - target.sourceInMs, offset: incoming.rootAlignment },
    })
    await verify(aligned)
    await verifyHistory(before, aligned)
    before = aligned
  }
  await reopen()
  for (const client of pages) await openTimeline(client)
  await verify(before)
}

export async function checkLayeredMotionBake(harness: GestureHarness) {
  const { page, observer, undo, redo, restart, commitStudio } = harness
  const clients = [page, observer]
  const walk = await uploadMotion(page, 'mixamo-walk-in-place')
  const run = await uploadMotion(page, 'mixamo-locomotion-running')
  const { insert, snapshot, replay, verifyHistory } = await setupMotion(harness)
  const walkId = await insert(walk.id, 0, 1000)
  const runId = await insert(run.id, 1000, 650)
  const original = await snapshot()
  for (const client of clients) await openTimeline(client)

  const runLabel = (range: string) => new RegExp(`^${run.name} \\(${range}`)
  const incoming = (client: Page) => stripOnTimeline(client, runLabel('0\\.60–'))
  await alignInStudio(harness, runLabel('1\\.00–1\\.65s\\)$'), 400, 180)
  const aligned = await snapshot()
  const alignedRun = findStrip(aligned, runId)
  expect(aligned.tracks).toHaveLength(2)
  expect(alignedRun).toMatchObject({ startMs: 600, blendInMs: 400, rootAlignment: expect.any(Object) })
  expect(alignedRun.startMs + alignedRun.sourceOutMs - alignedRun.sourceInMs).toBeGreaterThan(1000)
  const overlayId = aligned.tracks.find(track => track.strips.some(strip => strip.id === runId))!.id
  await undo(transactionTimeout)
  expect(await snapshot()).toEqual(original)
  expect(await replay(`match_motion(fromStripId="${walkId}", toStripId="${runId}", blendMs=400, phaseWindowMs=180)`))
    .toMatchObject({ tool: 'align', data: { startMs: 600, offset: alignedRun.rootAlignment } })
  expect(await snapshot()).toEqual(aligned)

  const properties = (client: Page) => client.getByRole('form', { name: '片段属性', exact: true })
  const select = (client: Page, label: string) => properties(client).getByRole('combobox', { name: label, exact: true })
  const field = (client: Page, label: string) => properties(client).getByRole('spinbutton', { name: label, exact: true })
  const crossfade = (client: Page) => properties(client).getByRole('switch', { name: '自动交叉淡化', exact: true })
  const history = [aligned]
  await incoming(page).click()
  for (const [label, option] of [['混合模式', '叠加'], ['骨骼遮罩', '左臂']] as const) {
    await select(page, label).click()
    await commitStudio(() => page.getByRole('option', { name: option, exact: true }).click())
    history.push(await snapshot())
  }
  for (const [label, value] of [
    ['图层权重', '0.5'], ['片段权重', '0.75'], ['淡入（秒）', '0.1'], ['淡出（秒）', '0.15'],
  ] as const) {
    await commitStudio(async () => {
      const input = field(page, label)
      await input.fill(value)
      await input.press('Enter')
    })
    history.push(await snapshot())
  }
  await commitStudio(() => crossfade(page).click())
  const mixed = await snapshot()
  expect(mixed.tracks.find(track => track.id === overlayId)).toMatchObject({ blend: 'additive', influence: 0.5 })
  expect(findStrip(mixed, runId)).toMatchObject({
    mask: 'left_arm', influence: 0.75, blendInMs: 100, blendOutMs: 150, autoCrossfade: true,
  })
  for (const expected of history.reverse()) {
    await undo(transactionTimeout)
    expect(await snapshot()).toEqual(expected)
  }
  await replay(
    `blend_track("${overlayId}", mode="additive", weight=0.5)`,
    `blend_strip("${runId}", mask="left_arm", influence=0.75, fade_in=0.1, fade_out=0.15, auto_crossfade=true)`,
  )
  expect(await snapshot()).toEqual(mixed)
  await verifyHistory(aligned, mixed)

  async function verifyMixedUI(client: Page) {
    await incoming(client).click()
    await expect(select(client, '混合模式')).toHaveText('叠加')
    await expect(select(client, '骨骼遮罩')).toHaveText('左臂')
    await expect(field(client, '图层权重')).toHaveValue('0.5')
    await expect(field(client, '片段权重')).toHaveValue('0.75')
    await expect(field(client, '淡入（秒）')).toHaveValue('0.1')
    await expect(field(client, '淡出（秒）')).toHaveValue('0.15')
    await expect(crossfade(client)).toBeChecked()
  }
  await verifyMixedUI(observer)
  const bake = `bake_motion(fps=${fps})`
  await replay(`blend_track("${overlayId}", mute=true)`)
  await replay(bake)
  const mutedLayers = bakedLayers(await snapshot())
  await undo(transactionTimeout)
  await undo(transactionTimeout)
  expect(await snapshot()).toEqual(mixed)

  await bakeInStudio(harness, fps)
  const studioBake = await snapshot()
  expect(studioBake.tracks.slice(0, mixed.tracks.length)).toEqual(mixed.tracks)
  const layers = bakedLayers(studioBake)
  const sampleBone = (source: typeof layers, boneName: string, timeMs: number) => {
    const sample = source.find(layer => layer.kind === 'bone')?.channels
      .find(channel => channel.boneName === boneName)?.keys.find(key => key.timeMs === timeMs)
    expect(sample).toBeDefined()
    return sample!.value
  }
  expect(sampleBone(layers, 'mixamorigLeftArm', 400)).toEqual(sampleBone(mutedLayers, 'mixamorigLeftArm', 400))
  expect(sampleBone(layers, 'mixamorigLeftArm', 800)).not.toEqual(sampleBone(mutedLayers, 'mixamorigLeftArm', 800))
  expect(sampleBone(layers, 'mixamorigLeftLeg', 800)).toEqual(sampleBone(mutedLayers, 'mixamorigLeftLeg', 800))
  await verifyHistory(mixed, studioBake)
  await undo(transactionTimeout)
  expect(await snapshot()).toEqual(mixed)
  expect(await replay(bake)).toMatchObject({ tool: 'bake', data: { fps, durationMs: 10000, frames: 51, boneCount: 65 } })
  const agentBake = await snapshot()
  expect(agentBake.tracks.slice(0, mixed.tracks.length)).toEqual(mixed.tracks)
  expect(bakedLayers(agentBake)).toEqual(layers)

  await restart()
  expect(await snapshot()).toEqual(agentBake)
  for (const client of clients) {
    await openTimeline(client)
    await expect(stripOnTimeline(client, /^烘焙动画 \(/)).toHaveCount(2)
    await verifyMixedUI(client)
  }
  for (const expected of [mixed, aligned, original]) {
    await undo(transactionTimeout)
    expect(await snapshot()).toEqual(expected)
  }
  for (const expected of [aligned, mixed, agentBake]) {
    await redo(transactionTimeout)
    expect(await snapshot()).toEqual(expected)
  }
}

export async function checkMotionRefinement(harness: GestureHarness) {
  const { page, observer, edit, undo, restart, commitStudio } = harness
  const { id: assetId } = await uploadMotion(page, 'mixamo-walk-in-place')
  const { insert, snapshot, replay, verifyHistory } = await setupMotion(harness)
  await insert(assetId, 0, 1000)
  for (const client of [page, observer]) await openTimeline(client)
  await expect(stripOnTimeline(page, /\(0\.00–1\.00s\)$/)).toBeVisible()
  expect(await replay('bake_motion(fps=1)')).toMatchObject({ tool: 'bake', data: { fps: 1, durationMs: 10000, frames: 11 } })
  const baked = await snapshot()
  const strip = baked.tracks.find(track => track.kind === 'object')!.strips[0]!
  const times = [0, 1000, 2000, 3000, 4000]
  const xValues = [0, 4, 0, 8, 2]
  for (const [timeMs, x] of [[1000, 4], [3000, 8], [4000, 2], [7000, 7]]) {
    await edit({
      type: 'setActionKeyframe', objectId, clipId: strip.id, timeMs,
      assignment: { channel: { kind: 'position' }, value: { x, y: 0, z: 0 } },
    })
  }
  await edit({
    type: 'updateAnimationClip', objectId, clipId: strip.id, startMs: 0, sourceInMs: 0, sourceOutMs: 4000, repeat: 1,
  })

  const positionAt = (x: number) => ({ x, y: 0, z: 0 })
  const actionOf = (doc: Animation) => doc.actions!.find(action => action.id === strip.actionId)!
  const positionKeys = (doc: Animation) => actionOf(doc).channels.find(channel => channel.kind === 'position')!.keys
  const bakedStrip = (client: Page) => stripOnTimeline(client, /^烘焙动画 \(/)
  let before = await snapshot()
  expect(positionKeys(before).slice(0, 5).map(key => key.timeMs)).toEqual(times)
  expect(positionKeys(before).slice(0, 5).map(key => key.value)).toEqual(xValues.map(positionAt))
  expect(positionKeys(before)[7]).toMatchObject({ timeMs: 7000, value: positionAt(7) })
  const checks = [
    { operation: 'smooth', button: '平滑', input: '强度（0–1）', option: 'strength', value: 0.5, changedChannels: 1 },
    { operation: 'remap', button: '时间重映射', input: '时间指数', option: 'exponent', value: 2, changedChannels: 3 },
    { operation: 'loop', button: '首尾闭合', changedChannels: 1 },
  ] as const
  for (const check of checks) {
    const expected = structuredClone(before)
    if (check.operation === 'smooth') {
      for (const [index, x] of [0, 2, 3, 4.5, 2].entries()) positionKeys(expected)[index]!.value = positionAt(x)
    } else if (check.operation === 'remap') {
      for (const channel of actionOf(expected).channels) {
        for (const [index, timeMs] of [0, 250, 1000, 2250, 4000].entries()) channel.keys[index]!.timeMs = timeMs
      }
    } else {
      const keys = positionKeys(expected)
      expect(keys[4]!.value).not.toEqual(keys[0]!.value)
      keys[4]!.value = keys[0]!.value
    }
    await expect(bakedStrip(page)).toHaveCount(2)
    await bakedStrip(page).first().dblclick()
    await page.getByText('关键帧处理', { exact: true }).click()
    if ('input' in check) await page.getByRole('spinbutton', { name: check.input, exact: true }).fill(String(check.value))
    await page.getByRole('button', { name: check.button, exact: true }).click()
    const count = actionOf(expected).channels.reduce((total, channel) => total + channel.keys.length, 0)
    await expect(page.getByRole('status').filter({ hasText: '修改通道' }))
      .toHaveText(`关键帧 ${count} → ${count} · 修改通道 ${check.changedChannels}`)
    expect(await snapshot()).toEqual(before)
    await commitStudio(() => page.getByRole('button', { name: '保存并退出', exact: true }).click(), transactionTimeout)
    expect(await snapshot()).toEqual(expected)
    await verifyHistory(before, expected)
    await undo(transactionTimeout)
    expect(await snapshot()).toEqual(before)
    const option = 'option' in check ? `, ${check.option}=${check.value}` : ''
    const result = await replay(`refine_action(stripId="${strip.id}", operation="${check.operation}"${option})`)
    expect(result).toMatchObject({
      tool: 'refine', data: { stripId: strip.id, operation: check.operation, before: count, after: count, changedChannels: check.changedChannels },
    })
    expect(await snapshot()).toEqual(expected)
    await verifyHistory(before, expected)
    before = expected
  }
  await restart()
  expect(await snapshot()).toEqual(before)
  for (const client of [page, observer]) {
    await openTimeline(client)
    await expect(bakedStrip(client)).toHaveCount(2)
  }
}

export async function checkClipTiming(harness: GestureHarness) {
  const { page, edit, send, restart } = harness
  const { id: assetId } = await uploadMotion(page, 'mixamo-walk-in-place')
  const { insert, snapshot, verifyHistory } = await setupMotion(harness)
  await insert(assetId, 500, 1000)
  const original = await snapshot()
  const trackId = original.tracks[0]!.id
  const playbackCurve = [0.25, 0, 0.75, 1]
  const { clipId } = (await edit({
    type: 'insertAnimationClip', objectId, trackId, assetId, startMs: 0,
    sourceInMs: 500, sourceOutMs: 1000, repeat: 1, playbackCurve,
  })).operation
  const inserted = await snapshot()
  expect(findStrip(inserted, clipId)).toMatchObject({ playbackCurve, sourceInMs: 500 })
  await verifyHistory(original, inserted)
  await edit({ type: 'updateAnimationClip', objectId, clipId, sourceInMs: 600 })
  const trimmed = await snapshot()
  expect(findStrip(trimmed, clipId)).toEqual({ ...findStrip(inserted, clipId), sourceInMs: 600 })
  const { trackId: destination } = (await edit({ type: 'createAnimationTrack', objectId })).operation
  const beforeMove = await snapshot()
  await edit({ type: 'moveAnimationClip', objectId, clipId, trackId: destination, startMs: 1200 })
  const moved = await snapshot()
  expect(moved.tracks.find(track => track.id === destination)?.strips).toEqual([
    { ...findStrip(trimmed, clipId), startMs: 1200 },
  ])
  await restart()
  await verifyHistory(beforeMove, moved)
  const resources = await send({ type: 'listResources', kind: 'animationTracks', objectId })
  expect(resources.entries).toContainEqual(expect.objectContaining({
    id: destination, clips: [expect.objectContaining({ id: clipId, playbackCurve, startMs: 1200, sourceInMs: 600 })],
  }))
  await edit({ type: 'updateAnimationClip', objectId, clipId, playbackCurve: [0, 0, 1, 1] })
  const linear = await snapshot()
  expect(findStrip(linear, clipId)).not.toHaveProperty('playbackCurve')
  await verifyHistory(moved, linear)
}

export async function checkMannequinMaterial(harness: GestureHarness) {
  await harness.edit({ type: 'placeModel', assetId: 'dreamhorse-mannequin-manny-mixamo', name, position: { x: 0, y: 0, z: 0 } })
  await checkMaterialSlot(harness, name, 0)
}

export async function checkMaterialSlot({ edit, send, read, undo, redo, reopen }: GestureHarness, name: string, slot: number) {
  const objectId = 'model:' + name
  const rows = async () => (await read()).sheetsById.Scene.staticOverrides.byObject
  const before = await rows()
  const placement = JSON.parse(before.Placements.list).find((row: { key: string }) => row.key === name)
  const slots: string[] = placement.materialSlots
  expect(slots.length).toBeGreaterThan(slot)
  const catalog = await send({ type: 'listResources', kind: 'materialSlots', objectId })
  expect(catalog.entries).toEqual(slots.map((id, slot) => ({ id, label: id, slot })))
  const operation = { type: 'updateMaterial', objectId, slot, color: '#224488' }
  const { revision } = await edit(operation)
  const expected = { [slots[slot]!]: { color: operation.color } }
  expect((await rows())[name].materialOverrides).toEqual(expected)
  await send({ type: 'editStage', expectedRevision: revision, operation: { ...operation, slot: slots.length } }, 'INVALID_STAGE_EDIT')
  expect((await send({ type: 'inspect' })).revision).toBe(revision)
  await undo()
  expect((await rows())[name]?.materialOverrides).toEqual(before[name]?.materialOverrides)
  await redo()
  await reopen()
  expect((await rows())[name].materialOverrides).toEqual(expected)
}
