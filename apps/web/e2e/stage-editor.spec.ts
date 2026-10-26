import { expect, test } from '@playwright/test'
import type { APIRequestContext, Page } from '@playwright/test'
import { registerStageSourceWorkspace, writeStageFixtures } from './fixtures/stage-fixtures'

const sourceWorkspaceId = 'workspace_dreamloom'
const sceneName = 'Stage E2E Scene'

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

async function importModel(page: Page, files: string | string[], name: string) {
  await page.getByTestId('open-model-library').click()
  await page.getByTestId('model-file-input').setInputFiles(files)
  await page.getByRole('button', { name: '导入所选文件' }).click()
  const place = page.getByRole('button', { name: `放置 ${name}`, exact: true })
  await expect(place).toBeVisible({ timeout: 30_000 })
  await place.click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: new RegExp(`${name} model`) })).toBeVisible()
}

async function expectRestoredScene(
  page: Page,
  request: APIRequestContext,
  workspaceId: string,
  sceneId: string,
) {
  await expect(page.getByTestId('stage-editor')).toHaveAttribute('data-stage-editor', sceneId)
  await expect(page.getByRole('button', { name: /box model/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /stage-glb model/ })).toBeVisible()
  const model = page.getByRole('button', { name: /stage-gltf model/ })
  await expect(model).toBeEnabled({ timeout: 30_000 })
  await model.click()
  await expect(page.getByTestId('material-roughness')).toHaveValue('0.35')
  await expect(page.getByText(/materialOverrides.*roughness/).first()).toBeVisible()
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

  await page.getByTestId('add-primitive-box').click()
  await expect(page.getByRole('button', { name: /box model/ })).toBeVisible()
  await importModel(page, fixtures.glb, 'stage-glb')
  await importModel(page, fixtures.gltf, 'stage-gltf')

  await page.getByRole('button', { name: /stage-gltf model/ }).click()
  const roughness = page.getByTestId('material-roughness')
  await expect(roughness).toBeVisible()
  await roughness.focus()
  await roughness.press('Home')
  await expect(roughness).toHaveValue('0')
  for (let step = 0; step < 35; step += 1) {
    await expect(roughness).toBeEnabled()
    await roughness.press('ArrowRight')
  }
  await expect(roughness).toHaveValue('0.35')

  await page.getByTitle('展开时间轴', { exact: true }).click()
  await page.locator('[data-pos="0"]').first().dblclick()
  const positionInput = page.getByText('Sequence position', { exact: true }).locator('..').getByRole('textbox')
  await positionInput.fill('1')
  await positionInput.press('Enter')
  await page.getByTestId('add-material-keyframe').click()
  await expect(page.getByText(/materialOverrides.*roughness/).first()).toBeVisible()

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
    data: { name: 'Stage E2E Second Workspace' },
  })
  expect(secondWorkspaceResponse.status()).toBe(201)
  const secondWorkspace = (await secondWorkspaceResponse.json()) as { id: string }

  await page.goto('/#/stage')
  await expect(page).toHaveURL(/#\/stage$/)
  await page.getByRole('button', { name: `导入场景 ${sceneName}`, exact: true }).click()
  await page.getByLabel('目标工作区').click()
  await page.getByRole('option', { name: 'Stage E2E Second Workspace', exact: true }).click()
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
