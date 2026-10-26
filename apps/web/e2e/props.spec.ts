import { expect, test } from '@playwright/test'
import { writeStageFixtures } from './fixtures/stage-fixtures'

/**
 * 道具主流（真实 server + 真实 web dev server）：
 * 新建道具 → 上传 PNG 设定图（真实资产路由）→ 道具清单表格 →
 * 编辑分类 → 刷新后仍在（HTTP 持久）→ 删除确认 → 两个视图回到空态。
 *
 * 与 00-persistence/episodes 的落库门同一思路但不同判据：props 走
 * HttpEntityStore 的 write-through（同步改本地缓存、后台 PUT/DELETE，
 * 不经剧本文档的防抖 flush，/updates/meta 不计数），所以这里直接轮询
 * server 端的 props 列表判定写已落库，再刷新断言 —— 没有后台写时
 * 轮询超时即抓住回归。
 *
 * 共享 workspace 注意：workers: 1 按文件名字典序串行，props 排在
 * episodes 之后；本 spec 结束时删除所建道具，props 表回到空，
 * 不污染后续 scene-anchor / stage-editor。
 */
test('道具主流：新建/上传/清单/编辑/持久/删除', async ({ page, request }, testInfo) => {
  const propsUrl = '/api/workspaces/workspace_dreamloom/props'
  type PropDto = {
    id: string
    name: string
    category?: string
    description?: string
    imageAssetId?: string
  }
  const serverProps = async (): Promise<PropDto[]> => {
    const res = await request.get(propsUrl)
    if (!res.ok()) return []
    return ((await res.json()) as { props: PropDto[] }).props
  }

  await page.goto('/#/scripts/workspace_dreamloom')
  await expect(page.getByTestId('script-view')).toBeVisible()

  // ── 道具区：开局空态，新建「旧怀表」 ──────────────────────────────────────
  await page.getByRole('button', { name: /道具/ }).click()
  await expect(page.getByTestId('props-view')).toBeVisible()
  // Base UI 给 TabsContent 挂上对应 tab 名的 label，空态断言按 panel 收口
  // （切 tab 的退场动画期间两个 panel 会短暂同在 DOM）。
  const overviewPanel = page.getByLabel('总览')
  const listPanel = page.getByLabel('道具清单')
  await expect(overviewPanel.getByText('暂无道具，点击新建道具开始整理')).toBeVisible()

  await page.getByRole('button', { name: '新建道具' }).click()
  const drawer = page.getByTestId('entity-edit-drawer')
  await expect(drawer).toBeVisible()
  await page.getByLabel('道具名称').fill('旧怀表')
  await page.getByLabel('道具分类').fill('关键道具')
  await page.getByLabel('道具描述').fill('停在十一点')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.getByTestId('props-view')).toContainText('旧怀表')

  // ── 上传 PNG 设定图：走真实资产路由（fixtures 复用 stage-fixtures）──────
  const fixtures = await writeStageFixtures(testInfo.outputPath('fixtures'))
  await page.getByTestId(/^avatar-input-/).setInputFiles(fixtures.gltf[2])
  const cardImage = page.getByTestId('entity-grid').getByRole('img', { name: '旧怀表' })
  await expect(cardImage).toBeVisible()
  const assetSrc = await cardImage.getAttribute('src')
  expect(assetSrc).toMatch(/\/api\/workspaces\/workspace_dreamloom\/assets\//)
  const assetRes = await request.get(assetSrc!)
  expect(assetRes.ok()).toBe(true)
  expect(assetRes.headers()['content-type']).toContain('image')

  // ── 道具清单 tab：表格可见描述 ────────────────────────────────────────────
  await page.getByRole('tab', { name: '道具清单' }).click()
  await expect(page.getByRole('table')).toContainText('停在十一点')

  // 落库门：后台 PUT 完成后 server 端应有该道具（含图），再刷新断言。
  await expect
    .poll(
      async () => {
        const props = await serverProps()
        const found = props.find((p) => p.name === '旧怀表')
        return (
          found !== undefined &&
          found.category === '关键道具' &&
          found.description === '停在十一点' &&
          found.imageAssetId !== undefined
        )
      },
      { timeout: 10_000 },
    )
    .toBe(true)

  await page.reload()
  await expect(page.getByTestId('props-view')).toBeVisible()
  await page.getByRole('tab', { name: '道具清单' }).click()
  await expect(page.getByRole('table')).toContainText('旧怀表')
  await expect(page.getByRole('table')).toContainText('关键道具')

  // ── 编辑：分类改为「随身物品」────────────────────────────────────────────
  await page.getByRole('button', { name: '编辑旧怀表' }).click()
  await expect(drawer).toBeVisible()
  await expect(page.getByLabel('道具名称')).toHaveValue('旧怀表')
  await page.getByLabel('道具分类').fill('随身物品')
  await drawer.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('table')).toContainText('随身物品')

  // 编辑同样经后台写落库，轮询确认后再刷新。
  await expect
    .poll(
      async () =>
        (await serverProps()).find((p) => p.name === '旧怀表')?.category === '随身物品',
      { timeout: 10_000 },
    )
    .toBe(true)

  await page.reload()
  await expect(page.getByTestId('props-view')).toBeVisible()
  await page.getByRole('tab', { name: '道具清单' }).click()
  await expect(page.getByRole('table')).toContainText('旧怀表')
  await expect(page.getByRole('table')).toContainText('随身物品')

  // ── 删除：抽屉内删除 → 确认对话框 ────────────────────────────────────────
  await page.getByRole('button', { name: '编辑旧怀表' }).click()
  await expect(drawer).toBeVisible()
  await drawer.getByRole('button', { name: '删除' }).click()
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(drawer).toBeHidden()

  // 后台 DELETE 落库后门：server 端 props 清空。
  await expect
    .poll(async () => (await serverProps()).length, { timeout: 10_000 })
    .toBe(0)

  // 两个 store-backed 视图都回空态：清单无表格，总览无卡片网格。
  await expect(page.getByRole('table')).toHaveCount(0)
  await expect(listPanel.getByText('暂无道具，点击新建道具开始整理')).toBeVisible()
  await page.getByRole('tab', { name: '总览' }).click()
  await expect(overviewPanel.getByText('暂无道具，点击新建道具开始整理')).toBeVisible()
  await expect(page.getByTestId('entity-grid')).toHaveCount(0)
  await expect(page.getByTestId('props-view')).not.toContainText('旧怀表')
})
