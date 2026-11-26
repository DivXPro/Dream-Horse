import { expect, test } from '@playwright/test'
import { fileURLToPath } from 'node:url'

test('在卡片内预览旧图，确认后刷新仍使用选定版本', async ({ page, request }) => {
  const drama = await request.post('/api/dramas', { data: { name: '图片历史测试' } })
  expect(drama.ok()).toBe(true)
  const { id } = await drama.json() as { id: string }
  const base = '/api/dramas/' + id
  try {
    for (const [propId, name] of [['prop_history', '旧怀表'], ['prop_neighbor', '表盒']] as const) {
      const saved = await request.put(base + '/props/' + propId, {
        data: { id: propId, name, createdAt: Date.now() },
      })
      expect(saved.ok()).toBe(true)
    }
    await page.goto('/#/dramas/' + id + '/props')
    const card = page.getByTestId('entity-card-prop_history')
    const neighbor = page.getByTestId('entity-card-prop_neighbor')
    const upload = card.getByTestId('avatar-input-prop_history')
    const photo = card.getByRole('img', { name: '旧怀表', exact: true })
    const area = card.getByTestId('image-area')
    const expand = card.locator('[data-image-preview]')
    const history = card.getByTestId('image-history-toggle')
    const current = async () => {
      const response = await request.get(base + '/props')
      const { props } = await response.json() as { props: { id: string; imageAssetId?: string }[] }
      return props.find(prop => prop.id === 'prop_history')?.imageAssetId
    }
    const ids: string[] = []
    for (const name of ['retro', 'noir', 'realist', 'cyberpunk', 'coldthriller', 'medieval', 'candlelight', 'fresh', 'wasteland', 'anime2d', 'symmetry']) {
      await upload.setInputFiles(fileURLToPath(new URL('../public/production/styles/' + name + '.webp', import.meta.url)))
      await expect.poll(current).toMatch(/^asset_/)
      if (ids.length) await expect.poll(current).not.toBe(ids.at(-1))
      const assetId = (await current())!
      await expect(photo).toHaveAttribute('src', base + '/assets/' + assetId)
      if (ids.length === 0) {
        await expect(history).toHaveCount(0)
        await expect(expand).toHaveCSS('right', '8px')
      }
      ids.push(assetId)
    }
    const oldImage = ids[0]!
    const newImage = ids.at(-1)!
    const controls = card.getByTestId('image-history-actions')
    const reel = card.getByTestId('image-history-reel')
    const older = reel.getByRole('button', { name: '较早的版本' })
    const newer = reel.getByRole('button', { name: '较新的版本' })
    await neighbor.hover()
    await expect(controls).toHaveCSS('opacity', '0')
    await expect(expand).toHaveCSS('opacity', '0')
    await expect(controls).toHaveCSS('pointer-events', 'none')
    await expect(expand).toHaveCSS('pointer-events', 'none')
    await area.hover()
    await expect(controls).toHaveCSS('opacity', '1')
    await history.hover()
    await expect(expand).toHaveCSS('opacity', '1')
    await expect(expand).toHaveCSS('right', '8px')
    const expandBox = (await expand.boundingBox())!
    const historyBox = (await history.boundingBox())!
    expect(historyBox.width).toBe(expandBox.width)
    expect(historyBox.height).toBe(expandBox.height)
    expect(expandBox.y).toBe(historyBox.y)
    expect(expandBox.x - historyBox.x - historyBox.width).toBe(4)
    const bounds = await card.boundingBox()
    const neighborBounds = await neighbor.boundingBox()
    await history.click()
    await expect(card.getByTestId('image-area')).toHaveCount(0)
    const perPage = await reel.locator('[data-testid^="image-history-version-"]').count()
    const pages = Math.ceil(ids.length / perPage)
    expect(pages).toBeGreaterThan(1)
    await expect(reel.getByRole('status')).toHaveText(`1 / ${pages}`)
    await expect(newer).toBeDisabled()
    const cancel = controls.getByRole('button', { name: '取消' })
    const cancelPosition = await cancel.boundingBox()
    const moveToOldest = async () => {
      for (let page = 2; page <= pages; page++) {
        await older.click()
        await expect(reel.getByRole('status')).toHaveText(`${page} / ${pages}`)
      }
      await expect(older).toBeDisabled()
      await expect(card.getByTestId('image-history-preview')).toHaveAttribute('src', base + '/assets/' + newImage)
    }
    await moveToOldest()
    await card.getByTestId('image-history-version-' + oldImage).click()
    await expect(card.getByTestId('image-history-preview')).toHaveAttribute('src', base + '/assets/' + oldImage)
    const apply = controls.getByRole('button', { name: '设为当前' })
    await expect(apply).toBeEnabled()
    await neighbor.hover()
    await expect(controls).toHaveCSS('opacity', '1')
    expect(await cancel.boundingBox()).toEqual(cancelPosition)
    const actionBounds = (await apply.boundingBox())!
    expect(actionBounds.y).toBe(cancelPosition!.y)
    expect(cancelPosition!.x - actionBounds.x - actionBounds.width).toBe(4)
    expect(actionBounds.width).toBe(cancelPosition!.width)
    expect(actionBounds.height).toBe(cancelPosition!.height)
    expect(actionBounds.y + actionBounds.height).toBeLessThan((await reel.boundingBox())!.y)
    expect(await card.boundingBox()).toEqual(bounds)
    expect(await neighbor.boundingBox()).toEqual(neighborBounds)
    expect(await current()).toBe(newImage)
    await cancel.click()
    await expect(photo).toHaveAttribute('src', base + '/assets/' + newImage)
    await area.hover()
    await history.click()
    await moveToOldest()
    await card.getByTestId('image-history-version-' + oldImage).click()
    await apply.click()
    await expect.poll(current).toBe(oldImage)
    await expect(photo).toHaveAttribute('src', base + '/assets/' + oldImage)
    await page.reload()
    await expect(photo).toHaveAttribute('src', base + '/assets/' + oldImage)
    await area.hover()
    await history.click()
    await expect(card.getByTestId('image-history-version-' + oldImage)).toHaveAttribute('aria-current', 'true')
    await expect(reel.getByRole('status')).toHaveText(`${pages} / ${pages}`)
    for (let page = pages; page > 1; page--) await newer.click()
    await expect(card.getByTestId('image-history-version-' + newImage)).toBeVisible()
  } finally {
    await page.goto('about:blank')
    await request.delete(base)
  }
})
