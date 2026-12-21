import { expect, test } from '@playwright/test'
import { createDramaSession, createHttpDramaStore, seedFeatureFilm, snapshotRowFromSession } from '@dreamloom/script-core'

test('分镜卡片从右侧更多菜单打开高级生成', async ({ page, request, baseURL }) => {
  const response = await request.post('/api/dramas', { data: { name: '分镜高级生成菜单', medium: 'film' } })
  expect(response.ok()).toBe(true)
  const { id: dramaId } = await response.json() as { id: string }
  try {
    const session = createDramaSession({ ...seedFeatureFilm(), dramaId })
    session.upsertShot({ id: 'shot_menu', episodeId: 'episode_001', sceneId: 'scene_001', order: 0, description: '码头全景', createdAt: 1 })
    const store = createHttpDramaStore(new URL('/api', baseURL).href, dramaId)
    await store.writeSnapshot(snapshotRowFromSession(session))
    await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
    await page.goto(`/#/dramas/${dramaId}/storyboard/episode_001/canvas/scene_001`)
    const card = page.getByTestId('canvas-card-shot_menu')
    await expect(card).toBeVisible()
    await expect(card.getByRole('button', { name: '高级生成' })).toHaveCount(0)
    await card.getByRole('button', { name: '选择模型' }).click()
    await expect(page.getByRole('menuitemradio').first()).toBeVisible()
    await expect(page.getByRole('menuitem', { name: '高级生成' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await card.getByRole('button', { name: '更多' }).click()
    await page.getByRole('menuitem', { name: '高级生成' }).click()
    const dialog = page.getByRole('dialog', { name: '高级生成' })
    await expect(dialog).toBeVisible()
    const description = dialog.getByRole('textbox', { name: '描述' })
    await description.blur()
    const borderColor = await description.evaluate((el) => getComputedStyle(el).borderColor)
    await description.focus()
    await description.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((animation) => animation.finished))
    })
    await expect(description).toBeFocused()
    await expect(description).toHaveCSS('border-color', borderColor)

    await dialog.getByRole('combobox', { name: '选择模型' }).click()
    const search = page.getByPlaceholder('搜索模型')
    await search.fill('test')
    await expect(search).toBeFocused()
    const separator = search.locator('..')
    const popupBorder = await separator.locator('..').evaluate((el) => getComputedStyle(el).borderColor)
    await expect(separator).toHaveCSS('border-bottom-color', popupBorder)
  } finally {
    await page.goto('about:blank')
    await request.delete(`/api/dramas/${dramaId}`)
  }
})
