import { expect, test } from '@playwright/test'

/**
 * Fix-1 回归（review 指名要求）：编辑必须经防抖 flush 落库，刷新后仍在。
 *
 * 文件名的 `00-` 前缀是有意的：整套 spec 共享一个 server 端 workspace
 * （workers: 1，按文件名字典序串行），本测试必须第一个跑 —— 它用「编辑前
 * 的 updates 基线」判定自己的 flush 已落库，先跑则基线干净（首启 baseline
 * 是 snapshot 写入，updates count 从 0 开始），不受其他 spec 编辑的干扰。
 *
 * 等待方式确定性化 —— 轮询 server 的 /updates/meta（Playwright request
 * fixture），不用固定 sleep。没有防抖 flush 时 count 永不增长，轮询超时
 * 即抓住回归。
 */
test('编辑内容经防抖 flush 落库，刷新后仍在', async ({ page, request }) => {
  const metaUrl = '/api/workspaces/workspace_dreamloom/updates/meta'
  const updateCount = async (): Promise<number> => {
    const res = await request.get(metaUrl)
    if (!res.ok()) return -1
    return ((await res.json()) as { count: number }).count
  }

  await page.goto('/#/scripts/workspace_dreamloom')
  await expect(page.getByTestId('script-view')).toBeVisible()

  // 基线：编辑前的 update 条数（首个 spec → 通常为 0）。
  const baseline = await updateCount()
  expect(baseline).toBeGreaterThanOrEqual(0)

  const firstAction = page.locator('p[data-block-type="action"]').first()
  await expect(firstAction).toBeVisible()
  const marker = '潮声淹没了码头。'
  await firstAction.click()
  await page.keyboard.press('End')
  await page.keyboard.type(marker)
  await expect(firstAction).toContainText(marker)

  // 等防抖（500ms）+ flush 完成：baseline snapshot 已存在，本次编辑的 flush
  // 会 append 一条 update（小数据量不会触发 compaction 清零 count）。
  await expect
    .poll(async () => updateCount(), { timeout: 10_000 })
    .toBeGreaterThan(baseline)

  await page.reload()
  await expect(page.getByTestId('script-view')).toBeVisible()
  await expect(page.locator('p[data-block-type="action"]').first()).toContainText(marker)
})
