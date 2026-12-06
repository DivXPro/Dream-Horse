import { expect, test } from '@playwright/test'

/**
 * 分集主流（真实 server + web）：
 * 新建集 → 新集自带一个空场 → 写入内容 → 切回第一集内容互不影响 →
 * 落库确认后刷新仍停在新集（hash 持久）→ 删除新集回退第一集。
 *
 * 共享 drama 注意：workers: 1 按文件名字典序串行，本 spec 排在
 * app-flow 之后 —— app-flow 已给第一集（episode_001「暗河」）加过一场，
 * 因此第一集场次数不硬编码，统一用开场基线对比。
 */
test('分集：新建/切换/持久/删除', async ({ page, request }) => {
  // 落库判定与 00-persistence.spec.ts 相同：轮询 server 端 updates 条数。
  // （persistence-status 仅在写失败时离开 idle，恒为 idle，不能当 flush 门。）
  const metaUrl = '/api/dramas/dreamloom/updates/meta'
  const updateCount = async (): Promise<number> => {
    const res = await request.get(metaUrl)
    if (!res.ok()) return -1
    return ((await res.json()) as { count: number }).count
  }

  await page.goto('/#/dramas/dreamloom')
  await expect(page.getByTestId('script-view')).toBeVisible()
  // 基线：第一集场次数与 updates 条数。
  const headings = page.locator('.dl-scene-heading')
  await expect(headings.first()).toBeVisible()
  const baselineScenes = await headings.count()
  expect(baselineScenes).toBeGreaterThanOrEqual(3)
  const baselineUpdates = await updateCount()
  expect(baselineUpdates).toBeGreaterThanOrEqual(0)

  // ── 新建集：hash 跳到新集，自带 1 个空场 ─────────────────────────────────
  await page.getByTestId('episode-create').click()
  await expect(page).toHaveURL(/#\/dramas\/dreamloom\/episodes\/episode_/)
  await expect(headings).toHaveCount(1)

  // ── 在新集写一行动作（空块 placeholder 是 CSS ::before，不进文档文本）─────
  await page.locator('[data-block-type="action"]').first().click()
  await page.keyboard.type('第二集的开场。')
  await expect(page.locator('[data-block-type="action"]').first()).toHaveText(
    '第二集的开场。',
  )

  // ── 切回第一集：基线场次数，无新集内容 ──────────────────────────────────
  await page.getByRole('button', { name: '暗河', exact: true }).click()
  await expect(page).toHaveURL(/#\/dramas\/dreamloom\/episodes\/episode_001$/)
  await expect(headings).toHaveCount(baselineScenes)
  await expect(page.locator('[data-block-type="action"]').first()).not.toHaveText(
    '第二集的开场。',
  )

  // ── 切回新集：内容仍在（新建默认名「第 2 集」）────────────────────────────
  await page.getByRole('button', { name: '第 2 集', exact: true }).click()
  await expect(page.locator('[data-block-type="action"]').first()).toHaveText(
    '第二集的开场。',
  )
  const newEpisodeUrl = page.url()

  // 等防抖（500ms）+ flush 落库：updates 条数增长即确认，再刷新。
  await expect
    .poll(async () => updateCount(), { timeout: 10_000 })
    .toBeGreaterThan(baselineUpdates)

  // ── 刷新：hash 持久，仍停在新集，内容仍在（顺带验证落库）──────────────────
  await page.reload()
  await expect(page.getByTestId('script-view')).toBeVisible()
  await expect(page).toHaveURL(newEpisodeUrl)
  await expect(page.locator('[data-block-type="action"]').first()).toHaveText(
    '第二集的开场。',
  )

  // ── 删除新集：确认后回退第一集 ────────────────────────────────────────────
  await page.getByTestId('episode-menu').last().click()
  const menu = page.getByRole('menu')
  const deleteItem = menu.getByRole('menuitem', { name: '删除本集' })
  await expect(menu.getByRole('menuitem').last()).toHaveText('删除本集')
  await expect(menu.getByRole('separator')).toHaveCount(0)
  const { normalColor, destructiveColor } = await deleteItem.evaluate((item) => {
    const style = getComputedStyle(item)
    return { normalColor: style.color, destructiveColor: style.getPropertyValue('--destructive').trim() }
  })
  expect(normalColor).not.toBe(destructiveColor)
  const icon = deleteItem.locator('svg')
  await expect(icon).toHaveCSS('color', normalColor)
  await deleteItem.hover()
  await expect(deleteItem).toHaveCSS('color', destructiveColor)
  await expect(icon).toHaveCSS('color', destructiveColor)
  await menu.getByRole('menuitem').first().hover()
  await expect(deleteItem).toHaveCSS('color', normalColor)
  await expect(icon).toHaveCSS('color', normalColor)
  await page.keyboard.press('End')
  await expect(deleteItem).toBeFocused()
  await expect(deleteItem).toHaveCSS('color', destructiveColor)
  await expect(icon).toHaveCSS('color', destructiveColor)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('episode-delete-dialog')).toBeVisible()
  await page.getByTestId('episode-delete-confirm').click()
  await expect(page).toHaveURL(/#\/dramas\/dreamloom\/episodes\/episode_001$/)
  await expect(headings).toHaveCount(baselineScenes)
})
