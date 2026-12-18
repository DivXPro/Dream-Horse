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

  for (const prefix of ['video-model-', 'video-aspect-ratio-', 'video-resolution-', 'video-duration-']) {
    const controls = page.locator(`[data-testid^="${prefix}"]`)
    if (await controls.count() === 0) continue
    const borderColor = await controls.first().evaluate((element) => getComputedStyle(element).borderTopColor)
    expect(borderColor).toMatch(/^(rgba\(0, 0, 0, 0\)|transparent)$/)
  }

  await toolbar.getByRole('button', { name: '新建生成式卡片' }).click()
  await page.getByTestId('canvas-add-imageGen').click()
  const imageFrame = canvas.getByTestId('canvas-card-imageGen').locator('[data-testid^="image-card-frame-"]')
  await expect(imageFrame).toBeVisible()
  const imageWidth = await imageFrame.evaluate((element) => Number.parseFloat(getComputedStyle(element).width))
  expect(imageWidth).toBeGreaterThan(0)

  const ratio = async () => {
    const box = await emptyState.boundingBox()
    return box ? box.width / box.height : Number.NaN
  }
  const shortEdge = () => emptyState.evaluate((element) => {
    const style = getComputedStyle(element)
    return Math.min(Number.parseFloat(style.width), Number.parseFloat(style.height))
  })

  await expect.poll(ratio).toBeCloseTo(16 / 9, 2)
  await expect.poll(async () => Math.abs(await shortEdge() - imageWidth)).toBeLessThan(2)

  for (const [label, expected] of [['9:16', 9 / 16], ['1:1', 1], ['21:9', 21 / 9]] as const) {
    await video.hover()
    await ratioControl.click()
    await page.getByRole('menuitemradio', { name: label }).click()
    await expect(ratioControl).toContainText(label)
    await expect.poll(ratio).toBeCloseTo(expected, 2)
    await expect.poll(async () => Math.abs(await shortEdge() - imageWidth)).toBeLessThan(2)
  }
})
