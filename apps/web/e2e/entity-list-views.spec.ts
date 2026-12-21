import { expect, test } from '@playwright/test'

/**
 * 实体清单（真实 server + 真实 web dev server）：
 * 布景页新建布景 → 布景清单表格行 + 编辑动作 → 改名/分组/描述后台写落库 →
 * 刷新后仍在 → 删除恢复种子态；道具页新建道具 → 道具清单表格 →
 * 删除恢复空态。不触碰任何付费生成链路。
 *
 * 与 props.spec 同一思路：实体走 HttpEntityStore 的 write-through（同步改
 * 本地缓存、后台 PUT/DELETE），所以轮询 server 端列表判定写已落库后再刷新
 * 断言。共享 drama 注意：workers: 1 按文件名字典序串行，本 spec 排在
 * episodes / props 之前；结束时删除所建布景与道具，sets 表回到种子的
 * 旧货码头/茶馆后门两颗、props 表回到空，不污染后续 spec。
 */
test('实体清单：布景清单建改删与道具清单表格', async ({ page, request }) => {
  const setsUrl = '/api/dramas/dreamloom/sets'
  const propsUrl = '/api/dramas/dreamloom/props'
  type SetDto = { id: string; name: string; groupName?: string; description?: string }
  type PropDto = { id: string; name: string }
  const serverSets = async (): Promise<SetDto[]> => {
    const res = await request.get(setsUrl)
    if (!res.ok()) throw new Error(`GET ${setsUrl} failed: ${res.status}`)
    return ((await res.json()) as { sets: SetDto[] }).sets
  }
  const serverProps = async (): Promise<PropDto[]> => {
    const res = await request.get(propsUrl)
    if (!res.ok()) throw new Error(`GET ${propsUrl} failed: ${res.status}`)
    return ((await res.json()) as { props: PropDto[] }).props
  }

  // ── 布景区：新建布景走创建抽屉，空名保存后得到占位名 ────────────────────
  await page.goto('/#/dramas/dreamloom/sets')
  const drawer = page.getByTestId('entity-edit-drawer')
  await expect(page.getByTestId('sets-view')).toBeVisible()
  await page.getByRole('button', { name: '新建布景' }).click()
  await expect(drawer).toBeVisible()
  await drawer.getByRole('button', { name: '保存' }).click()
  await expect(drawer).toBeHidden()
  await expect(page.getByTestId('sets-view')).toContainText('未命名布景')

  const newCard = page.getByTestId(/^entity-card-/).filter({ hasText: '未命名布景' })
  await expect(newCard.getByRole('button', { name: '编辑' })).toBeInViewport()
  await expect(newCard.getByRole('button', { name: '生成堪景图' })).toBeInViewport()
  await newCard.getByRole('button', { name: '操作' }).press('Enter')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: '上传堪景图' }).click()
  expect(await (await chooser).element().getAttribute('data-testid')).toMatch(/^avatar-input-/)
  await expect(page.getByRole('menu')).toBeHidden()

  // ── 布景清单 tab：种子行兜底 + 新行行内编辑动作 ──────────────────────────
  await page.getByRole('tab', { name: '布景清单' }).click()
  const table = page.getByRole('table')
  await expect(table).toContainText('未命名布景')
  // 种子布景：无分组 → 未分组兜底，无描述 → 描述兜底。
  await expect(table).toContainText('旧货码头')
  await expect(table).toContainText('茶馆后门')
  await expect(table).toContainText('未分组')
  await expect(table).toContainText('暂无布景描述…')
  await expect(table).toContainText('编辑未命名布景')

  // 编辑动作打开抽屉，改名/分组/描述后清单行同步更新。
  await page.getByRole('button', { name: '编辑未命名布景' }).click()
  await expect(drawer).toBeVisible()
  await page.getByLabel('布景名称').fill('钟楼天台')
  await page.getByLabel('布景分组').fill('城外')
  await page.getByLabel('布景描述').fill('雨夜的天台戏')
  await drawer.getByRole('button', { name: '保存' }).click()
  await expect(table).toContainText('钟楼天台')
  await expect(table).toContainText('城外')
  await expect(table).toContainText('雨夜的天台戏')
  await expect(table).toContainText('编辑钟楼天台')

  // 落库门：后台 PUT 完成后 server 端应有该布景（含分组/描述），再刷新断言。
  await expect
    .poll(
      async () => {
        const found = (await serverSets()).find((set) => set.name === '钟楼天台')
        return (
          found !== undefined &&
          found.groupName === '城外' &&
          found.description === '雨夜的天台戏'
        )
      },
      { timeout: 10_000 },
    )
    .toBe(true)

  await page.reload()
  await expect(page.getByTestId('sets-view')).toBeVisible()
  await page.getByRole('tab', { name: '布景清单' }).click()
  await expect(page.getByRole('table')).toContainText('钟楼天台')

  // ── 删除：抽屉内删除 → 确认对话框，server 端 sets 回种子态 ──────────
  await page.getByRole('button', { name: '编辑钟楼天台' }).click()
  await expect(drawer).toBeVisible()
  await drawer.getByRole('button', { name: '删除' }).click()
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(drawer).toBeHidden()

  await expect
    .poll(
      async () => (await serverSets()).map((set) => set.name).sort(),
      { timeout: 10_000 },
    )
    .toEqual(['旧货码头', '茶馆后门'])

  // ── 道具区：新建道具 → 道具清单表格 ──────────────────────────────────────
  await page.goto('/#/dramas/dreamloom/props')
  await expect(page.getByTestId('props-view')).toBeVisible()
  await page.getByLabel('总览').getByRole('button', { name: '新建道具' }).click()
  const propDrawer = page.getByTestId('entity-edit-drawer')
  await expect(propDrawer).toBeVisible()
  await page.getByLabel('道具名称').fill('铜铃铛')
  await propDrawer.getByRole('button', { name: '保存' }).click()
  await expect(page.getByTestId('props-view')).toContainText('铜铃铛')

  await page.getByRole('tab', { name: '道具清单' }).click()
  const propTable = page.getByRole('table')
  await expect(propTable).toContainText('铜铃铛')
  await expect(propTable).toContainText('编辑铜铃铛')

  // 删除恢复 props 空态，不污染随后运行的 props.spec。
  await page.getByRole('button', { name: '编辑铜铃铛' }).click()
  await expect(propDrawer).toBeVisible()
  await propDrawer.getByRole('button', { name: '删除' }).click()
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(propDrawer).toBeHidden()

  await expect
    .poll(async () => (await serverProps()).length, { timeout: 10_000 })
    .toBe(0)
})
