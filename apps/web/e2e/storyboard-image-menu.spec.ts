import { expect, test } from '@playwright/test'
import { createDramaSession, createHttpDramaStore, seedFeatureFilm, snapshotRowFromSession } from '@dreamloom/script-core'

test('分镜卡片从左侧模型菜单打开高级生成', async ({ page, request, baseURL }) => {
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
    await page.getByRole('menuitem', { name: '高级生成' }).click()
    await expect(page.getByRole('dialog', { name: '高级生成' })).toBeVisible()
  } finally {
    await page.goto('about:blank')
    await request.delete(`/api/dramas/${dramaId}`)
  }
})
