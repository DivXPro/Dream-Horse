import { expect, test } from '@playwright/test'
import { createDramaSession, createHttpDramaStore, seedFeatureFilm, snapshotRowFromSession } from '@dreamloom/script-core'

for (const workspace of ['production', 'canvas'] as const) {
  test(`${workspace} 纯图标工具栏支持拖动画布、临时平移和文本输入`, async ({ page, request, baseURL }) => {
    const production = workspace === 'production'
    const response = await request.post(production ? '/api/dramas' : '/api/canvas', {
      data: production ? { name: '制片工具栏', medium: 'film' } : { name: '画布工具栏' },
    })
    expect(response.ok()).toBe(true)
    const { id } = await response.json()
    if (production) {
      const session = createDramaSession({ ...seedFeatureFilm(), dramaId: id })
      session.upsertProductionRoll({
        id: 'proll_tools', episodeId: 'episode_001', sceneId: 'scene_001', order: 0, createdAt: 1,
      })
      await createHttpDramaStore(new URL('/api', baseURL).href, id).writeSnapshot(snapshotRowFromSession(session))
    }
    await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
    await page.goto(production ? `/#/dramas/${id}/production` : `/#/canvas/${id}`)
    const toolbar = page.getByTestId(`${workspace}-toolbar`)
    await expect(toolbar).toBeVisible({ timeout: 20000 })
    const button = (name: string) => toolbar.getByRole('button', { name, exact: true })
    const select = button('选择模式')
    const pan = button('拖动画布')
    await expect(toolbar.getByRole('button')).toHaveText(Array(production ? 6 : 5).fill(''))
    await expect(toolbar.locator('button svg')).toHaveCount(production ? 6 : 5)
    await expect(select).toHaveAttribute('aria-pressed', 'true')
    await pan.hover()
    await expect(page.getByRole('tooltip', { name: '拖动画布 · H' })).toBeVisible()
    await button('上传文件').click()
    await expect(page.getByTestId(`${workspace}-upload-image`)).toBeVisible()
    await expect(page.getByTestId(`${workspace}-upload-video`)).toBeVisible()
    await expect(page.getByTestId(`${workspace}-upload-audio`)).toHaveCount(production ? 0 : 1)
    await expect(page.getByText(/JPG \/ PNG|MP4 \/ WebM|MP3 \/ WAV/)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId(`${workspace}-upload-image`)).toBeHidden()
    await page.mouse.move(0, 0)
    await pan.focus()
    await page.keyboard.press('Shift+Tab')
    await expect(select).toBeFocused()
    await expect(page.getByRole('tooltip', { name: '选择模式 · V' })).toBeVisible()
    await expect(page.getByRole('tooltip', { name: '拖动画布 · H' })).toBeHidden()
    if (production) {
      await button('功能设置').click()
      const settings = page.getByRole('group', { name: '拍摄参考' })
      await expect(settings.getByRole('switch')).toHaveCount(2)
      await settings.getByRole('switch', { name: '智能补全' }).click()
      await expect(settings.getByRole('switch', { name: '智能补全', exact: true })).not.toBeChecked()
      await page.keyboard.press('Escape')
      await button('资源管理器').click()
      await expect(page.getByTestId('production-add-character')).toBeVisible()
      await page.keyboard.press('Escape')
    }
    await button('新建生成式卡片').click()
    await expect(page.getByTestId(`${workspace}-add-videoGen`)).toHaveCount(production ? 0 : 1)
    await page.getByTestId(`${workspace}-add-text`).click()
    const flow = page.getByTestId(production ? 'production-flow' : 'infinite-canvas')
    const node = flow.locator('.react-flow__node').filter({ has: page.getByRole('textbox', { name: '文本内容' }) })
    const text = node.getByRole('textbox', { name: '文本内容' })
    await text.pressSequentially('h v')
    await expect(text).toHaveValue('h v')
    await expect(select).toHaveAttribute('aria-pressed', 'true')
    await pan.click()
    await expect(pan).toHaveAttribute('aria-pressed', 'true')
    const position = () => node.evaluate((element) => (element as HTMLElement).style.transform)
    const original = await position()
    const dragCard = async () => {
      const box = (await text.boundingBox())!
      const startX = box.x + box.width / 2
      const startY = box.y + box.height / 2
      await page.mouse.move(startX, startY)
      await page.mouse.down()
      await page.mouse.move(startX + 50, startY + 34, { steps: 8 })
      await page.mouse.up()
      await expect.poll(async () => (await text.boundingBox())!.x - box.x).toBeCloseTo(50, 0)
      expect(await position()).toBe(original)
    }
    await dragCard()
    await page.keyboard.press('v')
    await expect(select).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.down('Space')
    await expect(pan).toHaveAttribute('aria-pressed', 'true')
    await dragCard()
    await page.keyboard.up('Space')
    await expect(select).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('h')
    await expect(pan).toHaveAttribute('aria-pressed', 'true')
    await select.click()
    await expect(select).toHaveAttribute('aria-pressed', 'true')
    if (production) {
      await page.reload()
      await button('功能设置').click()
      await expect(page.getByRole('switch', { name: '智能补全' })).not.toBeChecked()
      await page.keyboard.press('Escape')
    }
    await page.setViewportSize({ width: 480, height: 800 })
    const zoom = page.getByTestId(production ? 'production-canvas-zoom-controls' : 'infinite-canvas-zoom-controls')
    await expect.poll(async () => {
      const dock = (await toolbar.boundingBox())!
      const controls = (await zoom.boundingBox())!
      return dock.x >= 0 && dock.x + dock.width <= 480 && controls.y + controls.height <= dock.y
    }).toBe(true)
  })
}
