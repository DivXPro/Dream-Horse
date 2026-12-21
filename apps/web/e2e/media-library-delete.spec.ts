import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

test('媒体集删除确认、批量筛选和素材引用', async ({ page, request }) => {
  test.setTimeout(60_000)
  page.setDefaultTimeout(10_000)
  const created = await request.post('/api/dramas', { data: { name: '媒体集删除验收' } })
  expect(created.status()).toBe(201)
  const { id: dramaId } = await created.json() as { id: string }
  const base = `/api/dramas/${dramaId}`
  const assetPath = (assetId: string) => join(process.env.DREAMLOOM_E2E_DATA_DIR!, 'assets', assetId)
  const exists = async (assetId: string) => access(assetPath(assetId)).then(() => true, () => false)
  try {
    const buffer = await readFile(new URL('../public/production/styles/retro.webp', import.meta.url))
    const upload = async () => {
      const response = await request.post(`${base}/assets?type=production_image`, {
        multipart: { file: { name: 'image.webp', mimeType: 'image/webp', buffer } },
      })
      expect(response.status()).toBe(201)
      return (await response.json() as { assetId: string }).assetId
    }
    const [single, referenced, batch, hidden] = await Promise.all([upload(), upload(), upload(), upload()])
    const prop = await request.put(`${base}/props/prop_delete_reference`, {
      data: { id: 'prop_delete_reference', name: '保留引用', imageAssetId: referenced, createdAt: Date.now() },
    })
    expect(prop.ok()).toBe(true)
    const collect = async (title: string, assetId: string) => {
      const response = await request.post(`${base}/media-library`, { data: { title, members: [{ assetId }] } })
      expect(response.status()).toBe(201)
      return (await response.json() as { id: string }).id
    }
    const singleId = await collect('验收单项', single)
    const referencedId = await collect('验收批量引用', referenced)
    const batchId = await collect('验收批量无引用', batch)
    const hiddenId = await collect('验收筛选保留', hidden)
    await expect.poll(() => exists(single)).toBe(true)
    await expect.poll(() => exists(referenced)).toBe(true)

    await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
    await page.goto('/#/media')
    await page.getByRole('button', { name: '验收单项', exact: true }).hover()
    await page.getByRole('button', { name: '从媒体集删除「验收单项」' }).click()
    const dialog = page.getByRole('alertdialog', { name: '从媒体集删除？' })
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(page.getByText('验收单项', { exact: true })).toBeVisible()
    expect(await exists(single)).toBe(true)

    await page.getByRole('button', { name: '从媒体集删除「验收单项」' }).click()
    const singleResponse = page.waitForResponse((response) => response.url().endsWith('/api/media-library/entries') && response.request().method() === 'DELETE')
    await dialog.getByRole('button', { name: '删除', exact: true }).click()
    const singleResult = await singleResponse
    expect(singleResult.ok()).toBe(true)
    expect(singleResult.request().postDataJSON()).toEqual({ entryIds: [singleId] })
    expect(await singleResult.json()).toEqual({ removed: 1, deleted: 1, retained: 0, failed: 0 })
    await expect(page.getByText('验收单项', { exact: true })).toHaveCount(0)
    await expect.poll(() => exists(single)).toBe(false)
    expect((await request.get(`${base}/assets/${single}`)).status()).toBe(404)

    const search = page.getByRole('searchbox', { name: '搜索名称或来源' })
    await search.fill('验收批量')
    await page.getByRole('button', { name: '批量选择' }).click()
    const referencedBox = page.getByRole('checkbox', { name: '选择「验收批量引用」' })
    const referencedCard = page.locator('label').filter({ has: referencedBox })
    await referencedBox.check()
    const cardWidth = await referencedCard.evaluate((card) => card.getBoundingClientRect().width)
    await search.fill('验收筛选')
    const singleCard = page.locator('label').filter({ has: page.getByRole('checkbox', { name: '选择「验收筛选保留」' }) })
    expect(await singleCard.evaluate((card) => card.getBoundingClientRect().width)).toBe(cardWidth)
    await expect(page.getByRole('button', { name: '删除所选' })).toBeDisabled()
    await search.fill('验收批量')
    await expect(referencedBox).not.toBeChecked()
    await page.getByRole('button', { name: '全选当前筛选' }).click()
    await expect(referencedBox).toBeChecked()
    await expect(page.getByRole('checkbox', { name: '选择「验收批量无引用」' })).toBeChecked()
    await expect(referencedCard.locator('img').locator('..')).not.toHaveCSS('box-shadow', 'none')
    await expect(referencedCard).toHaveCSS('box-shadow', 'none')
    await page.getByRole('button', { name: '删除所选' }).click()
    const batchResponse = page.waitForResponse((response) => response.url().endsWith('/api/media-library/entries') && response.request().method() === 'DELETE')
    await dialog.getByRole('button', { name: '删除', exact: true }).click()
    const batchResult = await batchResponse
    expect(batchResult.ok()).toBe(true)
    expect(batchResult.request().postDataJSON().entryIds.sort()).toEqual([referencedId, batchId].sort())
    expect(await batchResult.json()).toEqual({ removed: 2, deleted: 1, retained: 1, failed: 0 })
    await expect(page.getByRole('status').filter({ hasText: '已移除 2 项素材' })).toContainText('已删除 1 个文件，保留 1 个文件')
    await expect.poll(() => exists(batch)).toBe(false)
    expect(await exists(referenced)).toBe(true)
    expect(await exists(hidden)).toBe(true)
    expect((await request.get(`${base}/assets/${referenced}`)).status()).toBe(200)
    const library = await request.get('/api/media-library?kind=all')
    const { entries } = await library.json() as { entries: { id: string }[] }
    expect(entries.map(({ id }) => id)).toContain(hiddenId)
    expect(entries.map(({ id }) => id)).not.toContain(referencedId)
    expect(entries.map(({ id }) => id)).not.toContain(batchId)
  } finally {
    await request.delete(base).catch(() => {})
  }
})
