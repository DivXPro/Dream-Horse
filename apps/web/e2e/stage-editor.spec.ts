import { expect, test } from '@playwright/test'
import type { APIRequestContext, Page } from '@playwright/test'
import { registerStageSourceDrama, writeStageFixtures } from './fixtures/stage-fixtures'

test.use({ locale: 'zh-CN' })

const sourceDramaId = 'dreamloom'
const sceneName = `Stage E2E Scene ${Date.now()}`
const secondDramaName = `Stage E2E Second Drama ${Date.now()}`

type SceneDocument = {
  id: string
  dramaId: string
  name: string
  revision: number
  state: unknown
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

function containsMaterialKeyframe(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsMaterialKeyframe)
  if (typeof value !== 'object' || value === null) return false
  if ('position' in value && 'value' in value) {
    const candidate = value as { position: unknown; value: unknown }
    if (candidate.position === 1 && candidate.value === 0.35) return true
  }
  return Object.values(value).some(containsMaterialKeyframe)
}

function sceneObject(page: Page, name: string) {
  return page.getByRole('listitem').filter({ hasText: new RegExp(`^${name}$`) })
}

function materialRoughness(page: Page) {
  return page.getByText('roughness', { exact: true })
    .locator('..')
    .locator('..')
    .getByRole('textbox')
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
  await page.getByRole('region', { name: '3D 场景画布' })
    .getByRole('group')
    .nth(1)
    .getByRole('button')
    .first()
    .click()
  await expect(page.getByRole('dialog')).toHaveAttribute('data-slot', 'dialog-content')
  await page.getByTestId('native-model-file-input').setInputFiles(files)
  await page.getByRole('button', { name: '导入模型' }).click()
  const place = page.getByRole('button', { name: `放置 ${name}`, exact: true })
  await expect(place).toBeVisible({ timeout: 30_000 })
  if (placement === 'drag') {
    const card = place.locator('xpath=ancestor::div[@data-slot="card"]')
    const canvas = page.locator('canvas').first()
    await expect(card).toHaveAttribute('draggable', 'true')
    const cardBox = await card.boundingBox()
    const canvasBox = await canvas.boundingBox()
    expect(cardBox).not.toBeNull()
    expect(canvasBox).not.toBeNull()
    await page.mouse.move(cardBox!.x + cardBox!.width / 2, cardBox!.y + cardBox!.height / 2)
    await page.mouse.down()
    await page.mouse.move(canvasBox!.x + 480, canvasBox!.y + 260, { steps: 20 })
    await page.mouse.up()
  } else {
    await place.click()
  }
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
  await expect(materialRoughness(page)).toHaveValue('0.35')
  const scene = await getScene(request, dramaId, sceneId)
  expect(containsMaterialKeyframe(scene.state)).toBe(true)
}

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
  await importModel(page, fixtures.glb, 'stage-glb')
  await importModel(page, fixtures.gltf, 'stage-gltf', 'drag')

  await sceneObject(page, 'stage-gltf').click()
  const roughnessLabel = page.getByText('roughness', { exact: true })
  const roughness = materialRoughness(page)
  await expect(roughness).toBeVisible()
  await roughnessLabel.click({ button: 'right' })
  await page.getByRole('listitem').filter({ hasText: /^Sequence$/ }).click()

  const expandTimeline = page.getByTitle('展开时间轴', { exact: true })
  if (await expandTimeline.count()) await expandTimeline.click()
  await expectTimelineWithinEditor(page)
  await page.locator('[data-pos="0"]').first().dblclick()
  const positionInput = page.getByText('Sequence position', { exact: true }).locator('..').getByRole('textbox')
  await positionInput.fill('1')
  await positionInput.press('Enter')
  await roughness.fill('0.35')
  await roughness.press('Enter')
  await expect(roughness).toHaveValue('0.35')

  await page.getByTitle('播放', { exact: true }).click()
  await expect(page.getByTitle('暂停', { exact: true })).toBeVisible()
  await page.getByTitle('暂停', { exact: true }).click()
  await expect(page.getByTitle('播放', { exact: true })).toBeVisible()

  await expect(page.getByTestId('stage-save-status')).toHaveAttribute('data-save-status', 'saved', {
    timeout: 30_000,
  })
  await expect.poll(async () => (
    containsMaterialKeyframe((await getScene(request, sourceDramaId, sourceSceneId!)).state)
  )).toBe(true)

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
  await page.getByLabel('目标剧目').click()
  await page.getByRole('option', { name: secondDramaName, exact: true }).click()
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await expect(page.getByText(`已将「${sceneName}」导入所选剧目`)).toBeVisible()

  await page.goto(`/#/dramas/${secondDrama.id}/stage`)
  await page.getByRole('button', { name: `打开场景 ${sceneName}`, exact: true }).click()
  await expect(page).toHaveURL(/#\/stage\/stage_[^/]+$/)
  await expect(page.getByTestId('stage-editor')).toBeVisible({ timeout: 30_000 })
  const importedSceneId = await page.getByTestId('stage-editor').getAttribute('data-stage-editor')
  expect(importedSceneId).toBeTruthy()
  expect(importedSceneId).not.toBe(sourceSceneId)
  await expectRestoredScene(page, request, secondDrama.id, importedSceneId!)
})

test('Stage WebSocket reloads an idle tab and preserves edits in a saving tab', async ({
  page,
  context,
  request,
}, testInfo) => {
  test.setTimeout(120_000)
  const fixtures = await writeStageFixtures(testInfo.outputPath('sync-models'))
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
    await importModel(other, fixtures.gltf, 'stage-gltf')
    await expect(other.getByTestId('stage-save-status')).toHaveAttribute('data-save-status', 'saving')

    await sceneObject(page, 'stage-glb').click()
    await materialRoughness(page).fill('0.42')
    await materialRoughness(page).press('Enter')
    await expect.poll(() => revisions.at(-1)).toBe(3)
    await expect(other.getByText('服务器上有更新的场景版本')).toBeVisible()
    await expect(sceneObject(other, 'stage-gltf')).toBeVisible()

    const rejected = other.waitForResponse((response) => response.url().endsWith(path)
      && response.request().method() === 'PATCH' && response.status() === 412)
    releasePatch()
    await rejected
    await expect(other.getByTestId('stage-save-status')).toHaveAttribute('data-save-status', 'conflict')
    await expect(sceneObject(other, 'stage-gltf')).toBeVisible()
    await expect(sceneObject(page, 'stage-gltf')).toHaveCount(0)
    expect((await getScene(request, drama.id, scene.id)).revision).toBe(3)

    await other.goto('/#/stage')
    await expect(other.getByTestId('stage-editor')).toHaveCount(0)
    await other.goto(route)
    await expect(sceneObject(other, 'stage-glb')).toBeVisible()
    await expect(sceneObject(other, 'stage-gltf')).toHaveCount(0)
  } finally {
    releasePatch()
  }
})
