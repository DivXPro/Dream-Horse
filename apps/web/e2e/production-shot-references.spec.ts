import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { createDramaSession, createHttpDramaStore, restoreDrama, seedFeatureFilm, snapshotRowFromSession } from '@dreamloom/script-core'

test('制片文本卡片在卡片和放大编辑框中即时排版并保存 Markdown', async ({ page, request, baseURL }) => {
  const created = await request.post('/api/dramas', { data: { name: '文本卡片验收', medium: 'film' } })
  expect(created.ok()).toBe(true)
  const { id: dramaId } = await created.json() as { id: string }
  try {
    const session = createDramaSession({ ...seedFeatureFilm(), dramaId })
    const source = [
      '## 镜头说明',
      '- **近景**',
      '- [ ] 复核',
      '```txt\n淡出\n```',
      '| 镜头 | 景别 |\n| --- | --- |\n| 1 | 近景 |',
      '参考图 ![日落](/production/styles/realist.webp)',
      '![构图](/production/styles/symmetry.webp)',
    ].join('\n\n')
    session.upsertProductionRoll({
      id: 'proll_markdown', episodeId: 'episode_001', sceneId: 'scene_001', order: 0, createdAt: 1,
      textNodes: [{ id: 'ptext_markdown', name: '拍摄备忘', text: source, createdAt: 1, updatedAt: 1 }],
      nodePositions: { 'text:ptext_markdown': { x: 0, y: 0 }, roll: { x: 450, y: 0 } },
    })
    const store = createHttpDramaStore(new URL('/api', baseURL).href, dramaId)
    await store.writeSnapshot(snapshotRowFromSession(session))
    await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
    await page.goto(`/#/dramas/${dramaId}/production`)
    const card = page.getByTestId('flow-text-node-ptext_markdown')
    const editor = card.getByRole('textbox', { name: '文本内容' })
    await expect(editor).toHaveValue(source, { timeout: 20000 })
    await card.getByRole('button', { name: 'Markdown' }).click()
    await expect(editor.getByRole('heading', { name: '镜头说明', level: 2 })).toBeVisible()
    await expect(editor.getByRole('listitem').locator('strong')).toHaveText('近景')
    await expect(editor.locator('pre code')).toContainText('淡出')
    await expect(editor.getByRole('table').getByRole('columnheader', { name: '景别' })).toHaveCount(1)
    await expect(editor.getByRole('img', { name: '日落' })).toHaveCount(1)
    await expect(editor.getByRole('img', { name: '构图' })).toHaveCount(1)
    const task = editor.getByRole('checkbox', { name: '复核' })
    await task.check()
    await expect(task).toBeChecked()

    await card.hover()
    await page.getByTestId('text-expand-ptext_markdown').click()
    const dialog = page.getByRole('dialog', { name: '拍摄备忘' })
    const expanded = dialog.getByRole('textbox', { name: '文本内容' })
    await expect(expanded).toBeFocused()
    await expanded.getByRole('heading', { name: '镜头说明' }).click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await expanded.pressSequentially('## ')
    await page.keyboard.insertText('补拍')
    await expect(expanded.getByRole('heading', { name: '补拍', level: 2 })).toBeVisible()
    await page.keyboard.press('Enter')
    await expanded.evaluate((element) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', '**现场记录**')
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    })
    await expect(expanded.locator('strong').filter({ hasText: '现场记录' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(editor.getByRole('heading', { name: '补拍', level: 2 })).toBeVisible()

    await card.getByRole('button', { name: 'TXT' }).click()
    await expect(editor).toHaveValue(/## 补拍/)
    await card.getByRole('button', { name: 'Markdown' }).click()
    await expect(editor.getByRole('heading', { name: '补拍', level: 2 })).toBeVisible()
    await expect.poll(async () => (await restoreDrama(store, dramaId)).getProductionRoll('proll_markdown')?.textNodes?.[0])
      .toMatchObject({ text: expect.stringContaining('## 补拍'), format: 'markdown' })
    await page.reload()
    await expect(editor.getByRole('heading', { name: '补拍', level: 2 })).toBeVisible()
    await expect(editor.locator('strong').filter({ hasText: '现场记录' })).toHaveCount(1)
    await expect(editor.getByRole('table')).toHaveCount(1)
    await expect(task).toBeChecked()
  } finally {
    await request.delete(`/api/dramas/${dramaId}`)
  }
})

test('shot reference thumbnails reorder in the preview and stay ordered after reload', async ({ page, request, baseURL }) => {
  const created = await request.post('/api/dramas', { data: { name: '镜头参考帧验收', medium: 'film' } })
  expect(created.ok()).toBe(true)
  const { id: dramaId } = await created.json() as { id: string }
  try {
    const uploadFrame = async (name: string) => {
      const file = new URL(`../public/production/styles/${name}.webp`, import.meta.url)
      const uploaded = await request.post(`/api/dramas/${dramaId}/assets?type=production_image`, { multipart: { file: {
        name: `${name}.webp`, mimeType: 'image/webp', buffer: await readFile(file),
      } } })
      expect(uploaded.ok()).toBe(true)
      const { assetId } = await uploaded.json() as { assetId: string }
      return assetId
    }
    const [opening, middleFirst, middleSecond, closing, extra] = await Promise.all([
      uploadFrame('symmetry'), uploadFrame('retro'), uploadFrame('realist'), uploadFrame('noir'), uploadFrame('fresh'),
    ])
    const session = createDramaSession({ ...seedFeatureFilm(), dramaId })
    const imageNodes = Object.entries({ opening, middleFirst, middleSecond, closing, extra }).map(([key, assetId]) => ({
      id: `pimage_${key}`, kind: 'upload' as const, prompt: '', imageAssetId: assetId, createdAt: 1, updatedAt: 1,
    }))
    session.upsertProductionRoll({
      id: 'proll_preview', episodeId: 'episode_001', sceneId: 'scene_001', order: 0, createdAt: 1,
      imageNodes,
      nodePositions: { 'image:pimage_extra': { x: 0, y: 0 }, roll: { x: 450, y: 0 } },
    })
    session.upsertProductionShot({
      id: 'pshot_preview', episodeId: 'episode_001', sceneId: 'scene_001', rollId: 'proll_preview', order: 0,
      text: '摄影机沿码头缓慢前推，全程无切镜。', createdAt: 1,
      referenceFrameNodeIds: ['pimage_opening', 'pimage_middleFirst', 'pimage_middleSecond', 'pimage_closing'],
    })
    const store = createHttpDramaStore(new URL('/api', baseURL).href, dramaId)
    await store.writeSnapshot(snapshotRowFromSession(session))
    const updateCount = async () => (await (await request.get(`/api/dramas/${dramaId}/updates/meta`)).json()).count as number

    await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
    await page.goto(`/#/dramas/${dramaId}/production`)
    const card = page.getByTestId('flow-shot-pshot_preview')
    const cardImage = card.getByRole('img', { name: '镜头 1 的配图' })
    const preview = page.getByRole('dialog', { name: '参考帧预览' })
    const frameStrip = preview.getByRole('list', { name: /参考帧顺序/ })
    await expect(card.getByRole('list', { name: /参考帧顺序/ })).toHaveCount(0)
    await expect(cardImage).toHaveAttribute('src', new RegExp(`${opening}$`))
    for (const [name, assetId] of [['下一张图片', middleFirst], ['上一张图片', opening]]) {
      const arrow = card.getByRole('button', { name })
      await expect(arrow).toBeEnabled()
      await arrow.scrollIntoViewIfNeeded()
      const bounds = (await arrow.boundingBox())!
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 5)
      await page.mouse.down()
      const pressedY = await arrow.evaluate(async (button) => {
        await Promise.allSettled(button.getAnimations().map((animation) => animation.finished))
        return button.getBoundingClientRect().y
      })
      await page.mouse.up()
      expect.soft(pressedY).toBeCloseTo(bounds.y, 1)
      await expect(cardImage).toHaveAttribute('src', new RegExp(`${assetId}$`))
    }
    await cardImage.click()
    await expect(preview).toBeVisible()
    const baseline = await updateCount()

    const thumb = frameStrip.getByRole('button', { name: '中间帧 2' })
    const target = frameStrip.getByRole('button', { name: '中间帧 1' })
    const from = (await thumb.boundingBox())!
    const to = (await target.boundingBox())!
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 })
    await page.mouse.up()
    await expect(frameStrip.locator('img')).toHaveCount(4)
    await expect(frameStrip.locator('img').nth(1)).toHaveAttribute('src', new RegExp(`${middleSecond}$`))
    await expect(frameStrip.locator('img').nth(2)).toHaveAttribute('src', new RegExp(`${middleFirst}$`))
    const closingThumb = frameStrip.getByRole('button', { name: '落幅' })
    const openingThumb = frameStrip.getByRole('button', { name: '起幅' })
    const closingBox = (await closingThumb.boundingBox())!
    const openingBox = (await openingThumb.boundingBox())!
    await page.mouse.move(closingBox.x + closingBox.width / 2, closingBox.y + closingBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(openingBox.x + openingBox.width / 2, openingBox.y + openingBox.height / 2, { steps: 8 })
    await page.mouse.up()
    await expect(frameStrip.locator('img').nth(0)).toHaveAttribute('src', new RegExp(`${closing}$`))
    await expect(frameStrip.locator('img').nth(3)).toHaveAttribute('src', new RegExp(`${middleFirst}$`))
    await page.keyboard.press('Escape')
    await expect(preview).toBeHidden()
    await expect(cardImage).toHaveAttribute('src', new RegExp(`${closing}$`))
    await card.getByRole('button', { name: '下一张图片' }).click()
    await expect(cardImage).toHaveAttribute('src', new RegExp(`${opening}$`))
    await expect.poll(updateCount).toBeGreaterThan(baseline)

    await page.reload()
    await expect(cardImage).toHaveAttribute('src', new RegExp(`${closing}$`))
    await card.getByRole('button', { name: '下一张图片' }).click()
    await expect(cardImage).toHaveAttribute('src', new RegExp(`${opening}$`))
    const imageNode = page.getByTestId('flow-image-node-pimage_extra')
    await imageNode.hover()
    const output = imageNode.locator('.react-flow__handle.source')
    const input = card.locator('.react-flow__handle.target')
    await expect(output.getByTestId('handle-visual-right')).toHaveClass(/opacity-100/)
    const outputBox = (await output.boundingBox())!
    const outputX = outputBox.x + outputBox.width / 2
    const outputY = outputBox.y + outputBox.height / 2
    await page.mouse.move(outputX, outputY)
    await page.mouse.down()
    await page.mouse.move(outputX + 10, outputY)
    await expect(input.getByTestId('handle-visual-left')).toHaveClass(/opacity-100/)
    const inputBox = (await input.boundingBox())!
    const inputX = inputBox.x + inputBox.width / 2
    const inputY = inputBox.y + inputBox.height / 2
    await page.mouse.move(inputX, inputY, { steps: 12 })
    await expect.poll(async () => {
      const bounds = (await input.boundingBox())!
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
      return input.evaluate((handle) => handle.classList.contains('valid'))
    }).toBe(true)
    await page.mouse.up()
    await expect(card.getByTestId('shot-input-label-image-pshot_preview')).toContainText('5/9')
    await cardImage.click()
    await expect(frameStrip.locator('img')).toHaveCount(5)
    await expect(frameStrip.getByRole('button', { name: '落幅' }).locator('img')).toHaveAttribute('src', new RegExp(`${extra}$`))
    await preview.getByRole('button', { name: '管理参考帧' }).click()
    await expect(page.getByRole('menuitem', { name: '下载图片', exact: true })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /添加参考帧|替换草图|移除参考帧/ })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(preview).toBeVisible()
    await page.setViewportSize({ width: 360, height: 640 })
    await expect(preview.getByRole('img')).toBeInViewport({ ratio: 1 })
    await expect(frameStrip).toBeInViewport({ ratio: 1 })
    await page.mouse.click(4, 4)
    await expect(preview).toBeHidden()
  } finally {
    await request.delete(`/api/dramas/${dramaId}`)
  }
})
