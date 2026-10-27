import { expect, test } from '@playwright/test'
import type { APIRequestContext, Page } from '@playwright/test'
import { registerStageSourceWorkspace, writeStageFixtures } from './fixtures/stage-fixtures'

const sourceWorkspaceId = 'workspace_dreamloom'
const sceneName = `Stage E2E Scene ${Date.now()}`
const secondWorkspaceName = `Stage E2E Second Workspace ${Date.now()}`

type SceneDocument = {
  id: string
  workspaceId: string
  name: string
  revision: number
  state: unknown
}

async function getScene(
  request: APIRequestContext,
  workspaceId: string,
  sceneId: string,
): Promise<SceneDocument> {
  const response = await request.get(`/api/workspaces/${workspaceId}/scenes3d/${sceneId}`)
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
  workspaceId: string,
  sceneId: string,
) {
  await expect(page.getByTestId('stage-editor')).toHaveAttribute('data-stage-editor', sceneId)
  await expect(sceneObject(page, 'stage-glb')).toBeVisible({ timeout: 30_000 })
  const model = sceneObject(page, 'stage-gltf')
  await expect(model).toBeVisible({ timeout: 30_000 })
  await model.click()
  await expect(materialRoughness(page)).toHaveValue('0.35')
  const scene = await getScene(request, workspaceId, sceneId)
  expect(containsMaterialKeyframe(scene.state)).toBe(true)
}

test('Stage editor: models, materials, native playback, persistence, publish and import', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(180_000)
  const fixtures = await writeStageFixtures(testInfo.outputPath('models'))
  await registerStageSourceWorkspace()

  await page.goto(`/#/workspaces/${sourceWorkspaceId}/stage`)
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
    containsMaterialKeyframe((await getScene(request, sourceWorkspaceId, sourceSceneId!)).state)
  )).toBe(true)

  await page.reload()
  await expectRestoredScene(page, request, sourceWorkspaceId, sourceSceneId!)

  await page.goto(`/#/workspaces/${sourceWorkspaceId}/stage`)
  await page.getByRole('button', { name: `场景 ${sceneName} 操作`, exact: true }).click()
  await page.getByRole('menuitem', { name: '发布到全局', exact: true }).click()
  await page.getByRole('button', { name: '发布', exact: true }).click()
  await expect(page.getByText(`已将「${sceneName}」发布到全局场景库`)).toBeVisible()

  const secondWorkspaceResponse = await request.post('/api/workspaces', {
    data: { name: secondWorkspaceName },
  })
  expect(secondWorkspaceResponse.status()).toBe(201)
  const secondWorkspace = (await secondWorkspaceResponse.json()) as { id: string }

  await page.goto('/#/stage')
  await expect(page).toHaveURL(/#\/stage$/)
  await page.getByRole('button', { name: `导入场景 ${sceneName}`, exact: true }).click()
  await page.getByLabel('目标工作区').click()
  await page.getByRole('option', { name: secondWorkspaceName, exact: true }).click()
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await expect(page.getByText(`已将「${sceneName}」导入所选工作区`)).toBeVisible()

  await page.goto(`/#/workspaces/${secondWorkspace.id}/stage`)
  await page.getByRole('button', { name: `打开场景 ${sceneName}`, exact: true }).click()
  await expect(page).toHaveURL(/#\/stage\/stage_[^/]+$/)
  await expect(page.getByTestId('stage-editor')).toBeVisible({ timeout: 30_000 })
  const importedSceneId = await page.getByTestId('stage-editor').getAttribute('data-stage-editor')
  expect(importedSceneId).toBeTruthy()
  expect(importedSceneId).not.toBe(sourceSceneId)
  await expectRestoredScene(page, request, secondWorkspace.id, importedSceneId!)
})
