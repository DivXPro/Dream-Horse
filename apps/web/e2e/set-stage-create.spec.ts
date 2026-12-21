import { expect, test } from '@playwright/test'

test('布景卡片新建并绑定 3D 场景，刷新后可继续打开和更换', async ({ page, request }) => {
  const created = await request.post('/api/dramas', { data: { name: '布景场景创建测试', medium: 'film' } })
  expect(created.status()).toBe(201)
  const { id: dramaId } = await created.json() as { id: string }
  const base = `/api/dramas/${dramaId}`
  const setId = 'set_stage_create'
  try {
    const saved = await request.put(`${base}/sets/${setId}`, { data: { id: setId, name: '旧码头', createdAt: 1 } })
    expect(saved.status()).toBe(204)
    await page.goto(`/#/dramas/${dramaId}/sets`)
    const card = page.getByTestId(`entity-card-${setId}`)
    await card.getByRole('tab', { name: '3D 场景' }).click()
    const footer = card.locator('[data-slot="card-footer"]')
    await expect(footer.getByRole('button', { name: '绑定 3D 场景' })).toBeVisible()
    await expect(footer.getByRole('button', { name: '新建场景', exact: true })).toBeVisible()
    await footer.getByRole('button', { name: '新建场景', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '新建摄影棚场景' })
    await expect(dialog.getByRole('textbox', { name: '场景名称' })).toHaveValue('旧码头')
    await dialog.getByRole('textbox', { name: '场景名称' }).fill('码头夜景')
    await dialog.getByRole('button', { name: '创建', exact: true }).click()
    await expect(dialog).toBeHidden()
    const sceneLink = footer.getByRole('link', { name: '打开场景 码头夜景' })
    await expect(sceneLink).toBeVisible()
    await expect(footer.getByRole('button', { name: '更换场景', exact: true })).toBeVisible()
    await expect(footer.getByRole('button', { name: '3D 场景', exact: true })).toBeVisible()
    await footer.getByRole('button', { name: '3D 场景', exact: true }).click()
    await expect(page.getByRole('menuitem', { name: '引用到AI' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: '解除绑定' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(card.locator('.dl-entity-card-media').locator('button, a')).toHaveCount(0)
    const href = await sceneLink.getAttribute('href')
    expect(href).toMatch(new RegExp(`^#/dramas/${dramaId}/stage/`))
    const sceneId = href!.split('/').at(-1)!
    const getSet = async () => {
      const response = await request.get(`${base}/sets`)
      const { sets } = await response.json() as { sets: { id: string; stageSceneId?: string }[] }
      return sets.find((set) => set.id === setId)
    }
    await expect.poll(async () => (await getSet())?.stageSceneId).toBe(sceneId)
    const scenesResponse = await request.get(`${base}/scenes3d`)
    const { scenes } = await scenesResponse.json() as { scenes: { id: string; name: string }[] }
    expect(scenes).toEqual(expect.arrayContaining([expect.objectContaining({ id: sceneId, name: '码头夜景' })]))
    await page.reload()
    await card.getByRole('tab', { name: '3D 场景' }).click()
    await expect(card.getByRole('link', { name: '打开场景 码头夜景' })).toHaveAttribute('href', href!)
    await card.getByRole('button', { name: '更换场景', exact: true }).click()
    await expect(page.getByRole('dialog', { name: '更换场景' })).toBeVisible()
  } finally {
    await page.goto('about:blank')
    await request.delete(base)
  }
})
