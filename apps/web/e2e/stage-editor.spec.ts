import { createReadStream } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { ModelEntry } from '@dreamerbird/workbench'
import type { ObjectAddressKey, OnDiskState, SheetId } from '@dreamerbird/core'
import { registerStageSourceDrama, writeStageFixtures } from './fixtures/stage-fixtures'

test.use({ locale: 'zh-CN', viewport: { width: 1600, height: 900 } })

const sourceDramaId = 'dreamloom'
const sceneName = `Stage E2E Scene ${Date.now()}`
const secondDramaName = `Stage E2E Second Drama ${Date.now()}`
const positionKeyframe = { position: 1, value: 0.35 }

type SceneDocument = {
  id: string
  dramaId: string
  name: string
  revision: number
  state: OnDiskState | null
}

async function addFromToolbar(page: Page, kind: 'camera' | 'model') {
  const stage = page.getByRole('region', { name: '摄影棚画布', exact: true })
  await stage.getByRole('button', { name: '添加', exact: true }).click()
  await page.locator(`[data-command="add.${kind}"]`).click()
}

async function getScene(
  request: APIRequestContext,
  dramaId: string,
  sceneId: string,
): Promise<SceneDocument> {
  const response = await request.get(`/api/dramas/${dramaId}/scenes3d/${sceneId}`)
  expect(response.ok()).toBe(true)
  return ((await response.json()) as { scene: SceneDocument }).scene
}

function modelPositionKeyframes(state: SceneDocument['state'], model: string) {
  const tracks = state?.sheetsById['Scene' as SheetId]?.sequence?.tracksByObject[model as ObjectAddressKey]
  const trackId = Object.entries(tracks?.trackIdByPropPath ?? {})
    .find(([path]) => path === '["position","x"]')?.[1]
  return trackId ? Object.values(tracks?.trackData[trackId]?.keyframes.byId ?? {}) : []
}

function sceneObject(page: Page, name: string) {
  return page.getByRole('region', { name: '场景对象', exact: true })
    .getByRole('listitem').filter({ hasText: new RegExp(`^${name}$`) })
}

function positionX(page: Page) {
  return page.getByRole('textbox', { name: '位置 X', exact: true })
}

async function editNumber(input: Locator, value: number) {
  await input.click()
  await expect(input).toBeFocused()
  await input.press('ControlOrMeta+A')
  await input.pressSequentially(String(value))
  await input.press('Enter')
}

async function expectImportedTexture(request: APIRequestContext, dramaId: string) {
  const library = `/api/dramas/${dramaId}/stage-library`
  const list = await request.get(`${library}/entries?kind=model`)
  expect(list.ok()).toBe(true)
  const { entries } = await list.json() as { entries: ModelEntry[] }
  const model = entries.find((entry) => entry.name === 'stage-gltf')
  expect(model).toBeDefined()
  const response = await request.get(`${library}/blobs/${model!.blobId}`)
  expect(response.ok()).toBe(true)
  expectTexture(await response.body())
}

function expectTexture(glb: Buffer) {
  expect(glb.toString('utf8', 0, 4)).toBe('glTF')
  const jsonLength = glb.readUInt32LE(12)
  expect(JSON.parse(glb.toString('utf8', 20, 20 + jsonLength))).toMatchObject({
    materials: [{ pbrMetallicRoughness: { roughnessFactor: 0.8, baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [{ mimeType: 'image/png', bufferView: expect.any(Number) }],
  })
}

async function expectTimelineWithinEditor(page: Page) {
  const editor = page.getByTestId('stage-editor')
  const timeline = page.locator('[data-panel-id="sequenceEditor"]')
  await expect(timeline).toBeVisible()
  const editorBox = await editor.boundingBox()
  const timelineBox = await timeline.boundingBox()
  expect(editorBox).not.toBeNull()
  expect(timelineBox).not.toBeNull()
  expect(timelineBox!.x).toBeGreaterThanOrEqual(editorBox!.x)
  expect(timelineBox!.y).toBeGreaterThanOrEqual(editorBox!.y)
  expect(timelineBox!.x + timelineBox!.width).toBeLessThanOrEqual(editorBox!.x + editorBox!.width + 1)
  expect(timelineBox!.y + timelineBox!.height).toBeLessThanOrEqual(editorBox!.y + editorBox!.height + 1)
  const rootParent = await page.locator('#theatrejs-studio-root').evaluate(
    (element) => (element.parentElement as HTMLElement | null)?.dataset.testid,
  )
  expect(rootParent).toBe('stage-editor')
}

async function importModel(
  page: Page,
  files: string | string[],
  name: string,
  placement: 'click' | 'drag' = 'click',
) {
  if (placement === 'drag') {
    const collapseTimeline = page.getByTitle('收拢时间轴', { exact: true })
    if (await collapseTimeline.isVisible()) await collapseTimeline.click()
  }
  const stage = page.getByRole('region', { name: '摄影棚画布', exact: true })
  await addFromToolbar(page, 'model')
  await expect(page.getByRole('dialog')).toHaveAttribute('data-slot', 'dialog-content')
  await page.getByTestId('native-model-file-input').setInputFiles(files)
  const entryWrite = page.waitForRequest((request) =>
    request.method() === 'PUT' &&
    /\/stage-library\/entries\//.test(request.url()) &&
    (request.postDataJSON() as { entry?: { kind?: string } } | null)?.entry?.kind === 'model',
  )
  await page.getByRole('button', { name: '导入模型', exact: true }).click()
  // 目录库里可能已有同名模型(前面用例发布过 stage-glb)。用本次导入实际写入
  // 的 entry id 精确定位新条目,避免 strict mode 同时命中库条目和新条目。
  const written = await entryWrite
  const entryId = decodeURIComponent(new URL(written.url()).pathname.split('/').pop()!)
  const place = page.getByTestId(`native-model-entry-${entryId}`)
  await expect(place).toBeVisible({ timeout: 30_000 })
  await expect(place).toHaveAccessibleName(`放置 ${name}`)
  await placeModel(stage, place, name, placement, page.getByRole('dialog'))
}

async function importProjectModel(page: Page, files: string | string[], name: string, placement: 'click' | 'drag') {
  const stage = page.getByRole('region', { name: '摄影棚画布', exact: true })
  await addFromToolbar(page, 'model')
  const panel = page.locator('.cs-library-picker-model')
  await expect(panel).toBeVisible()
  const chooser = page.waitForEvent('filechooser')
  await panel.getByRole('button', { name: '导入文件', exact: true }).click()
  await (await chooser).setFiles(files)
  const place = panel.locator('.cs-model-card').filter({ hasText: name })
  await expect(place).toHaveAccessibleName(name, { timeout: 30_000 })
  await placeModel(stage, place, name, placement, panel)
}

async function placeModel(stage: Locator, place: Locator, name: string, placement: 'click' | 'drag', picker: Locator) {
  const page = stage.page()
  const canvas = stage.locator('canvas').first()
  if (placement === 'drag') {
    await place.hover()
    const cardBox = await place.boundingBox()
    expect(cardBox).not.toBeNull()
    await page.mouse.down()
    await page.mouse.move(cardBox!.x + cardBox!.width / 2 + 10, cardBox!.y + cardBox!.height / 2)
    await expect(stage.getByText('在视口松手放置 · Esc 取消', { exact: true })).toBeVisible()
    await expect(page.getByRole('dialog')).toBeHidden()
    const dropPoint = await canvas.evaluate((element) => {
      const { left, top, width, height } = element.getBoundingClientRect()
      for (let y = top + height * 0.65; y < top + height * 0.9; y += 24) {
        for (let x = left + width * 0.1; x < left + width * 0.9; x += 24) {
          if (document.elementFromPoint(x, y) === element) return { x, y }
        }
      }
      return null
    })
    expect(dropPoint, 'an unobstructed drop target on the canvas').not.toBeNull()
    await page.mouse.move(dropPoint!.x, dropPoint!.y, { steps: 20 })
    await page.mouse.up()
  } else {
    await place.click()
    await expect(stage.getByText(`${name} · 点击视口放置 · Esc 取消`, { exact: true })).toBeVisible()
    await expect(page.getByRole('dialog')).toBeHidden()
    if (await picker.isVisible()) await picker.locator('.cs-asset-head > button').last().click()
    await canvas.click({ position: { x: 480, y: 260 } })
  }
  if (await picker.isVisible()) await picker.locator('.cs-asset-head > button').last().click()
  await expect(picker).toBeHidden()
  await expect(sceneObject(page, name)).toBeVisible({ timeout: 30_000 })
}

async function expectRestoredScene(
  page: Page,
  request: APIRequestContext,
  dramaId: string,
  sceneId: string,
) {
  await expect(page.getByTestId('stage-editor')).toHaveAttribute('data-stage-editor', sceneId)
  await expect(sceneObject(page, 'stage-glb')).toBeVisible({ timeout: 30_000 })
  const model = sceneObject(page, 'stage-gltf')
  await expect(model).toBeVisible({ timeout: 30_000 })
  await model.click()
  await expect(positionX(page)).toHaveValue(String(positionKeyframe.value))
  const scene = await getScene(request, dramaId, sceneId)
  expect(modelPositionKeyframes(scene.state, 'stage-gltf')).toContainEqual(expect.objectContaining(positionKeyframe))
}

test('Theatre characters can be placed and restored alongside legacy mannequins', async ({ page, request }) => {
  test.setTimeout(120_000)
  const drama = await request.post('/api/dramas', { data: { name: 'Character model compatibility' } })
  expect(drama.ok()).toBe(true)
  const { id: dramaId } = await drama.json()
  const root = `/api/dramas/${dramaId}/scenes3d`
  const created = await request.post(root, { data: { name: 'Characters' } })
  expect(created.ok()).toBe(true)
  const { scene } = await created.json()
  const legacy = ['manny', 'quinn'].map((name, index) => ({
    key: `Legacy ${name}`, libraryEntryId: `dreamhorse-mannequin-${name}-mixamo`,
    position: { x: index * 2, y: 0, z: 0 },
  }))
  expect((await request.put(`${root}/${scene.id}`, { data: {
    name: 'Characters', expectedRevision: scene.revision,
    state: { definitionVersion: '0.4.0', revisionHistory: [], sheetsById: { Scene: { staticOverrides: { byObject: {
      Placements: { list: JSON.stringify(legacy) },
    } } } } },
  } })).ok()).toBe(true)

  const loadedModels = new Set<string>()
  page.on('response', (response) => {
    if (response.ok()) loadedModels.add(decodeURI(new URL(response.url()).pathname))
  })
  await page.goto(`/#/dramas/${dramaId}/stage/${scene.id}`)
  const stage = page.getByRole('region', { name: '摄影棚画布', exact: true })
  await expect(sceneObject(page, 'Legacy manny')).toBeVisible({ timeout: 30_000 })
  await expect(sceneObject(page, 'Legacy quinn')).toBeVisible({ timeout: 30_000 })
  for (const [label, name, id] of [
    ['女性人体', 'Female', 'seed-model-a61fa9b1cc08f6d6'],
    ['男性人体', 'Male', 'seed-model-fc55d96ed9b27445'],
  ] as const) {
    await addFromToolbar(page, 'model')
    await page.getByRole('button', { name: /人物.*2/ }).click()
    const model = page.getByTestId(`native-model-entry-${id}`)
    await expect(model).toHaveAccessibleName(`放置 ${label}`)
    await model.click()
    await expect(stage.getByText(`${name} · 点击视口放置 · Esc 取消`, { exact: true })).toBeVisible()
    await stage.locator('canvas').first().click({ position: { x: 480, y: 260 } })
    await expect(sceneObject(page, name)).toBeVisible({ timeout: 30_000 })
  }
  await expect.poll(() => [
    '/mannequins/manny-mixamo.glb', '/mannequins/quinn-mixamo.glb',
    '/camera-studio-catalog/models/X Bot.glb', '/camera-studio-catalog/models/Y Bot.glb',
  ].every((path) => loadedModels.has(path))).toBe(true)
  const thumbnail = await page.evaluate(async (moduleUrl) => {
    const { thumbnail } = await import(moduleUrl)
    const response = await fetch('/camera-studio-catalog/animations/Mixamo%20Action%20Adventure%20-%20Walking.glb')
    if (!response.ok) throw new Error('Animation is unavailable')
    const bytes = await response.arrayBuffer()
    const image = await thumbnail({ kind: 'animation', rig: 'rig-16a71e249f45355b' }, async () => bytes, new AbortController().signal)
    return image && { type: image.type, size: image.size }
  }, '/src/stage/studioThumbnails.ts')
  expect(thumbnail).toMatchObject({ type: 'image/png', size: expect.any(Number) })
  expect(thumbnail!.size).toBeGreaterThan(0)
  await expect.poll(async () => {
    const saved = await getScene(request, dramaId, scene.id)
    const placement = saved.state?.sheetsById['Scene' as SheetId]?.staticOverrides?.byObject?.['Placements' as ObjectAddressKey]
    return JSON.parse(String(placement?.list ?? '[]')).map((item: { libraryEntryId: string }) => item.libraryEntryId)
  }).toEqual(expect.arrayContaining([
    ...legacy.map((item) => item.libraryEntryId), 'seed-model-a61fa9b1cc08f6d6', 'seed-model-fc55d96ed9b27445',
  ]))
  await page.reload()
  for (const name of ['Legacy manny', 'Legacy quinn', 'Female', 'Male']) {
    await expect(sceneObject(page, name)).toBeVisible({ timeout: 30_000 })
  }
})

test('Stage covers reuse mounted models while other images load', async ({ page, request }, testInfo) => {
  test.setTimeout(60_000)
  const fixtures = await writeStageFixtures(testInfo.outputPath('models'), 3)
  const drama = await request.post('/api/dramas', { data: { name: 'Stage cover E2E' } })
  expect(drama.status()).toBe(201)
  const { id: dramaId } = await drama.json()
  const root = `/api/dramas/${dramaId}`
  const upload = await request.post(`${root}/assets?type=set_image`, { multipart: { file: createReadStream(fixtures.gltf[2]!) } })
  expect(upload.ok()).toBe(true)
  const { assetId } = await upload.json()
  const response = await request.post(`${root}/scenes3d`, { data: { name: 'Cover E2E' } })
  expect(response.status()).toBe(201)
  const { scene } = await response.json()
  await page.goto(`/#/stage/${scene.id}`)
  await expect(page.getByTestId('stage-editor')).toBeVisible({ timeout: 30_000 })
  await importModel(page, fixtures.glb, 'stage-glb')
  const loads: string[] = []
  page.on('request', req => {
    if (req.method() === 'GET' && /stage-renderer|stage-library\/blobs\//.test(req.url())) loads.push(req.url())
  })
  const url = `${root}/scenes3d/${scene.id}/cover`
  const nextCover = (locked: boolean) => page.waitForResponse(res => res.url().endsWith(url) &&
    res.request().method() === 'PUT' && res.request().postDataJSON().locked === locked)
  const pin = nextCover(true)
  await page.locator('[data-stage-cover]').click()
  const action = page.getByRole('menuitem', { name: '将当前画面设为封面并锁定' })
  await action.evaluate((el, src) => {
    el.addEventListener('click', () => {
      const image = document.createElement('img')
      image.id = 'concurrent-image'
      image.src = src
      document.body.append(image)
    }, { once: true })
  }, `${root}/assets/${assetId}`)
  await action.click()
  expect(await (await pin).json()).toMatchObject({ coverLocked: true })
  await expect(page.locator('#concurrent-image')).toHaveJSProperty('naturalWidth', 1)
  expect(loads).toEqual([])

  const unlock = nextCover(false)
  await page.locator('[data-stage-cover]').click()
  await page.getByRole('menuitem', { name: '恢复封面自动更新' }).click()
  expect(await (await unlock).json()).toMatchObject({ coverLocked: false })
  const automatic = nextCover(false)
  const changed = page.waitForResponse(res => res.request().method() === 'PATCH' && res.url().endsWith('/' + scene.id))
  await addFromToolbar(page, 'camera')
  expect((await changed).ok()).toBe(true)
  await page.goto(`/#/dramas/${dramaId}/stage`)
  const updated = await (await automatic).json()
  expect(updated).toMatchObject({ coverLocked: false })
  const cover = page.locator(`img[src*="/${scene.id}/cover?v=${updated.coverVersion}"]`)
  await expect(cover).toHaveJSProperty('naturalWidth', 640)
  await expect(cover).toHaveJSProperty('naturalHeight', 360)
  expect(loads).toEqual([])
})

test('Stage editor: models, materials, native playback, persistence, publish and import', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(180_000)
  const fixtures = await writeStageFixtures(testInfo.outputPath('models'))
  await registerStageSourceDrama()

  await page.goto(`/#/dramas/${sourceDramaId}/stage`)
  await page.getByRole('button', { name: '新建场景', exact: true }).first().click()
  await page.getByLabel('场景名称').fill(sceneName)
  await page.getByRole('button', { name: '创建', exact: true }).click()
  await page.getByRole('button', { name: `打开场景 ${sceneName}`, exact: true }).click()
  await expect(page).toHaveURL(/#\/stage\/stage_[^/]+$/)
  const sceneId = page.getByTestId('stage-editor')
  await expect(sceneId).toBeVisible({ timeout: 30_000 })
  const sourceSceneId = await sceneId.getAttribute('data-stage-editor')
  expect(sourceSceneId).toBeTruthy()
  await expect(
    page.getByRole('listitem').filter({ hasText: new RegExp(`^${sceneName}`) }),
  ).toBeVisible({ timeout: 30_000 })

  await expect(sceneObject(page, 'Thingy')).toHaveCount(0)
  await expect(page.getByTestId('add-primitive-box')).toHaveCount(0)
  await expect(page.getByTestId('open-model-library')).toHaveCount(0)
  await importProjectModel(page, fixtures.glb, 'stage-glb', 'click')
  await importProjectModel(page, fixtures.gltf, 'stage-gltf', 'drag')
  const project = await getScene(request, sourceDramaId, sourceSceneId!)
  const assets = (project.state as OnDiskState & { libraryAssets: { entry: ModelEntry; modelBytes: string }[] }).libraryAssets
  const list = project.state!.sheetsById['Scene' as SheetId]!.staticOverrides.byObject['Placements' as ObjectAddressKey]!.list
  for (const name of ['stage-glb', 'stage-gltf']) {
    const model = assets.find(asset => asset.entry.name === name)!
    expect(JSON.parse(String(list))).toContainEqual(expect.objectContaining({ key: name, libraryEntryId: model.entry.id }))
    if (name === 'stage-gltf') {
      expect(model.modelBytes).toMatch(/^raw:/)
      expectTexture(Buffer.from(Array.from(model.modelBytes.slice(4), c => c.charCodeAt(0) - 256)))
    }
  }

  await sceneObject(page, 'stage-gltf').click()
  const expandTimeline = page.getByTitle('展开时间轴', { exact: true })
  if (await expandTimeline.count()) await expandTimeline.click()
  await expectTimelineWithinEditor(page)
  await page.locator('[data-pos="0"]').first().click()
  const positionInput = page.getByText('Sequence position', { exact: true }).locator('..').getByRole('textbox')
  await editNumber(positionInput, positionKeyframe.position)
  await page.getByRole('button', { name: '位置 · 插入关键帧', exact: true }).click()
  await editNumber(positionX(page), positionKeyframe.value)
  await expect(positionX(page)).toHaveValue(String(positionKeyframe.value))

  await page.getByTitle('播放', { exact: true }).click()
  await expect(page.getByTitle('暂停', { exact: true })).toBeVisible()
  await page.getByTitle('暂停', { exact: true }).click()
  await expect(page.getByTitle('播放', { exact: true })).toBeVisible()

  await expect.poll(async () => (
    modelPositionKeyframes((await getScene(request, sourceDramaId, sourceSceneId!)).state, 'stage-gltf')
  ), { timeout: 30_000 }).toContainEqual(expect.objectContaining(positionKeyframe))
  await expect(page.getByTestId('stage-save-status')).toHaveCount(0)

  await page.reload()
  await expectRestoredScene(page, request, sourceDramaId, sourceSceneId!)

  await page.goto(`/#/dramas/${sourceDramaId}/stage`)
  await page.getByRole('button', { name: `场景 ${sceneName} 操作`, exact: true }).click()
  await page.getByRole('menuitem', { name: '发布到全局', exact: true }).click()
  await page.getByRole('button', { name: '发布', exact: true }).click()
  await expect(page.getByText(`已将「${sceneName}」发布到全局场景库`)).toBeVisible()

  const secondDramaResponse = await request.post('/api/dramas', {
    data: { name: secondDramaName },
  })
  expect(secondDramaResponse.status()).toBe(201)
  const secondDrama = (await secondDramaResponse.json()) as { id: string }

  await page.goto('/#/stage')
  await expect(page).toHaveURL(/#\/stage$/)
  await page.getByRole('button', { name: `导入场景 ${sceneName}`, exact: true }).click()
  await page.getByLabel('目标项目').click()
  await page.getByRole('option', { name: secondDramaName, exact: true }).click()
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await expect(page.getByText(`已将「${sceneName}」导入所选项目`)).toBeVisible()

  await page.goto(`/#/dramas/${secondDrama.id}/stage`)
  await page.getByRole('button', { name: `打开场景 ${sceneName}`, exact: true }).click()
  await expect(page).toHaveURL(/#\/stage\/stage_[^/]+$/)
  await expect(page.getByTestId('stage-editor')).toBeVisible({ timeout: 30_000 })
  const importedSceneId = await page.getByTestId('stage-editor').getAttribute('data-stage-editor')
  expect(importedSceneId).toBeTruthy()
  expect(importedSceneId).not.toBe(sourceSceneId)
  const imported = await request.get(`/api/dramas/${secondDrama.id}/scenes3d/${importedSceneId}`)
  expect(await imported.json()).toMatchObject({ protocol: 4, collaboration: true, canEdit: true })
  await expectRestoredScene(page, request, secondDrama.id, importedSceneId!)
  await page.reload()
  await expectRestoredScene(page, request, secondDrama.id, importedSceneId!)
})

test('Stage WebSocket reloads an idle tab and preserves edits in a saving tab', async ({
  page,
  context,
  request,
}, testInfo) => {
  test.setTimeout(120_000)
  const fixtures = await writeStageFixtures(testInfo.outputPath('sync-models'), 2)
  const dramaResponse = await request.post('/api/dramas', { data: { name: 'Stage sync E2E' } })
  expect(dramaResponse.status()).toBe(201)
  const drama = await dramaResponse.json() as { id: string }
  const created = await request.post(`/api/dramas/${drama.id}/scenes3d`, { data: { name: 'Sync scene' } })
  expect(created.status()).toBe(201)
  const { scene } = await created.json() as { scene: SceneDocument }
  const path = `/api/dramas/${drama.id}/scenes3d/${scene.id}`
  const route = `/#/stage/${scene.id}`
  const other = await context.newPage()
  const revisions: number[] = []
  other.on('websocket', (socket) => {
    if (!socket.url().endsWith(`${path}/events`)) return
    socket.on('framereceived', ({ payload }) => {
      const event = JSON.parse(String(payload)) as { revision: number }
      revisions.push(event.revision)
    })
  })
  await Promise.all([page.goto(route), other.goto(route)])
  await expect.poll(() => revisions.at(-1), { timeout: 30_000 }).toBe(1)
  await importModel(page, fixtures.glb, 'stage-glb')
  await expect.poll(() => revisions.at(-1)).toBe(2)
  await expect(sceneObject(other, 'stage-glb')).toBeVisible({ timeout: 30_000 })
  expect(await other.evaluate(async () => (await indexedDB.databases()).map(({ name }) => name)
    .filter((name) => name?.startsWith('theatrejs-saaz-')))).toEqual([])

  let releasePatch!: () => void
  const heldPatch = new Promise<void>((resolve) => { releasePatch = resolve })
  await other.route(`**${path}`, async (route) => {
    if (route.request().method() === 'PATCH') await heldPatch
    await route.continue()
  })
  try {
    await Promise.all([
      other.waitForRequest((request) => request.method() === 'PATCH' && request.url().endsWith(path)),
      importModel(other, fixtures.gltf, 'stage-gltf'),
    ])
    await expectImportedTexture(request, drama.id)

    await addFromToolbar(page, 'camera')
    await expect(sceneObject(page, 'Shot Camera')).toBeVisible()
    await expect.poll(async () => (
      (await getScene(request, drama.id, scene.id)).state?.sheetsById['Scene' as SheetId]?.staticOverrides.byObject
    )).toHaveProperty('Shot Camera')
    const { revision: competingRevision } = await getScene(request, drama.id, scene.id)
    await expect.poll(() => revisions.at(-1)).toBe(competingRevision)
    await expect(other.getByText('服务器上有更新的场景版本')).toBeVisible()
    await expect(other.getByTestId('stage-save-status')).toHaveCount(0)
    await expect(sceneObject(other, 'stage-gltf')).toBeVisible()

    const rejected = other.waitForResponse((response) => response.url().endsWith(path)
      && response.request().method() === 'PATCH' && response.status() === 412)
    releasePatch()
    await rejected
    await expect(other.getByTestId('stage-save-status')).toHaveAttribute('data-save-status', 'conflict')
    await expect(sceneObject(other, 'stage-gltf')).toBeVisible()
    await expect(sceneObject(page, 'stage-gltf')).toHaveCount(0)
    expect((await getScene(request, drama.id, scene.id)).revision).toBe(competingRevision)

    await other.goto('/#/stage')
    await expect(other.getByTestId('stage-editor')).toHaveCount(0)
    await other.goto(route)
    await expect(sceneObject(other, 'stage-glb')).toBeVisible()
    await expect(sceneObject(other, 'Shot Camera')).toBeVisible()
    await expect(sceneObject(other, 'stage-gltf')).toHaveCount(0)
  } finally {
    releasePatch()
  }
})

test('Stage media exports a local image and adds a draft attachment without sending', async ({ page, request }) => {
  test.setTimeout(240_000)
  const provider = `custom-${crypto.randomUUID()}`
  const settings = '/api/settings/providers'
  await expect(await request.put(settings, { data: { agentLlm: { providers: {
    [provider]: { added: true, protocol: 'openai', label: 'Stage export', baseUrl: 'http://127.0.0.1:9/v1', model: 'export-test', apiKey: 'test-key' },
  } } } })).toBeOK()
  try {
    const response = await request.post(`/api/dramas/${sourceDramaId}/scenes3d`, { data: { name: 'Stage export E2E' } })
    expect(response.status()).toBe(201)
    const { scene } = await response.json()
    await page.goto(`/#/stage/${scene.id}`)
    const editor = page.getByTestId('stage-editor')
    await addFromToolbar(page, 'camera')
    const exportMenu = editor.getByRole('button', { name: '导出', exact: true })
    const still = page.getByText('导出图片', { exact: true })
    await exportMenu.click()
    await still.click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: '保存到本地' }).click()
    const image = await download
    expect(image.suggestedFilename()).toMatch(/\.png$/i)
    expect(await image.failure()).toBeNull()
    await exportMenu.click()
    await still.click()
    const uploaded = page.waitForResponse(r => r.url().endsWith('/attachments') && r.request().method() === 'POST')
    await page.getByRole('button', { name: '添加到 Agent 对话' }).click()
    await expect(page.getByTestId('pi-attachments')).toContainText('.png')
    expect((await uploaded).ok()).toBe(true)
    await expect(page.getByTestId('pi-attachment-item')).toHaveCount(1)
    await page.getByTestId('pi-panel').getByRole('button', { name: '关闭', exact: true }).click()
    await exportMenu.click()
    await page.getByText('导出视频', { exact: true }).click()
    await page.getByRole('button', { name: '添加到 Agent 对话' }).click({ timeout: 180_000 })
    await expect(page.getByTestId('pi-attachment-item')).toHaveCount(2)
    await expect(page.getByTestId('pi-attachments')).toContainText(/\.(webm|mp4)/i)
    await expect(page.getByRole('button', { name: '发送', exact: true })).toBeEnabled()
  } finally {
    await request.put(settings, { data: { agentLlm: { providers: { [provider]: { added: false } } } } })
  }
})
