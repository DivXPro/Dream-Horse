import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { createHttpDramaStore, restoreDrama, snapshotRowFromSession } from '@dreamloom/script-core'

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

test('视频生成节点空白状态可通过提示词区域点击拖拽移动', async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  const created = await request.post('/api/canvas', { data: { name: '视频节点拖拽' } })
  expect(created.ok()).toBe(true)
  const { id } = await created.json() as { id: string }

  await page.goto(`/#/canvas/${id}`)
  const canvas = page.getByTestId('infinite-canvas')
  const toolbar = canvas.getByTestId('canvas-toolbar')
  await expect(toolbar).toBeVisible({ timeout: 20_000 })
  await toolbar.getByRole('button', { name: '新建生成式卡片' }).click()
  await page.getByTestId('canvas-add-videoGen').click()

  const node = canvas.locator('.react-flow__node').filter({ has: page.getByTestId('canvas-card-videoGen') })
  const emptyState = node.locator('[data-testid^="video-empty-state-"]')
  await expect(emptyState).toBeVisible({ timeout: 20_000 })
  const before = (await node.boundingBox())!
  const startX = before.x + before.width / 2
  const startY = before.y + before.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + 80, startY + 40, { steps: 10 })
  await page.mouse.up()
  await expect.poll(async () => {
    const box = await node.boundingBox()
    return box ? box.x - before.x : 0
  }).toBeGreaterThan(40)
  await expect.poll(async () => {
    const box = await node.boundingBox()
    return box ? box.y - before.y : 0
  }).toBeGreaterThan(20)

  const prompt = node.getByRole('textbox', { name: '视频提示词' })
  await prompt.click()
  await prompt.fill('镜头缓慢推进')
  await expect(prompt).toHaveValue('镜头缓慢推进')
})

test('视频生成节点结果视频可通过画面点击拖拽移动并保留双击预览', async ({ page, request, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  const created = await request.post('/api/canvas', { data: { name: '视频结果拖拽' } })
  expect(created.ok()).toBe(true)
  const { id } = await created.json() as { id: string }
  const uploaded = await request.post(`/api/dramas/${id}/assets?type=production_video`, {
    multipart: {
      file: {
        name: 'phone.webm',
        mimeType: 'video/webm',
        buffer: await readFile(new URL('../interaction-assets/samples/phone.webm', import.meta.url)),
      },
    },
  })
  expect(uploaded.ok()).toBe(true)
  const { assetId } = await uploaded.json() as { assetId: string }
  const store = createHttpDramaStore(new URL('/api', baseURL).href, id)
  const session = await restoreDrama(store, id)
  session.addCanvasCard({
    id: 'video-result',
    kind: 'videoGen',
    name: '镜头测试',
    text: '镜头缓慢推进',
    assetId,
    inputs: [],
    position: { x: 120, y: 120 },
  })
  await store.writeSnapshot(snapshotRowFromSession(session))

  await page.goto(`/#/canvas/${id}`)
  const canvas = page.getByTestId('infinite-canvas')
  const node = canvas.locator('.react-flow__node').filter({ has: page.getByTestId('canvas-card-videoGen') })
  const player = node.getByTestId('video-player-video-result')
  await expect(player).toBeVisible({ timeout: 20_000 })
  const before = (await node.boundingBox())!
  const videoBox = (await player.boundingBox())!
  const startX = videoBox.x + videoBox.width * 0.3
  const startY = videoBox.y + videoBox.height * 0.3
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + 70, startY + 30, { steps: 10 })
  await page.mouse.up()
  await expect.poll(async () => {
    const box = await node.boundingBox()
    return box ? box.x - before.x : 0
  }).toBeGreaterThan(35)
  await expect.poll(async () => {
    const box = await node.boundingBox()
    return box ? box.y - before.y : 0
  }).toBeGreaterThan(15)
  await expect(page.getByTestId('video-preview-overlay')).toHaveCount(0)

  await player.dblclick({ position: { x: 40, y: 40 } })
  await expect(page.getByTestId('video-preview-overlay')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('video-preview-overlay')).toHaveCount(0)
})
