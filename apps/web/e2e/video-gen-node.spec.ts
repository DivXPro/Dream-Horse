import { expect, test } from '@playwright/test'

test('视频生成节点空状态跟随所选画幅比例', async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  const created = await request.post('/api/canvas', { data: { name: '视频画幅比例' } })
  expect(created.ok()).toBe(true)
  const { id } = await created.json() as { id: string }

  await page.goto(`/#/canvas/${id}`)
  const canvas = page.getByTestId('infinite-canvas')
  const toolbar = canvas.getByTestId('canvas-toolbar')
  await expect(toolbar).toBeVisible({ timeout: 20_000 })
  await toolbar.getByRole('button', { name: '新建生成式卡片' }).click()
  await page.getByTestId('canvas-add-videoGen').click()

  const video = canvas.getByTestId('canvas-card-videoGen')
  const emptyState = video.locator('[data-testid^="video-empty-state-"]')
  const ratioControl = page.locator('[data-testid^="video-aspect-ratio-"]')
  await expect(emptyState).toBeVisible({ timeout: 20_000 })
  await video.hover()
  await expect(page.locator('[data-testid^="flow-video-node-"][data-testid$="-toolbar"]')).toBeVisible()
  await expect(ratioControl).toContainText('16:9', { timeout: 20_000 })

  const ratio = async () => {
    const box = await emptyState.boundingBox()
    return box ? box.width / box.height : Number.NaN
  }

  await expect.poll(ratio).toBeCloseTo(16 / 9, 2)

  for (const [label, expected] of [['9:16', 9 / 16], ['1:1', 1], ['21:9', 21 / 9]] as const) {
    await video.hover()
    await ratioControl.click()
    await page.getByRole('menuitemradio', { name: label }).click()
    await expect(ratioControl).toContainText(label)
    await expect.poll(ratio).toBeCloseTo(expected, 2)
  }
})
