import { expect, test } from '@playwright/test'

/**
 * 实体清单（真实 server + 真实 web dev server）：
 * 场地页新建场地 → 场地清单表格行 + 编辑动作 → 改名/分组/描述后台写落库 →
 * 刷新后仍在 → 删除恢复种子态；道具页新建道具 → 道具清单表格 →
 * 删除恢复空态。不触碰任何付费生成链路。
 *
 * 与 props.spec 同一思路：实体走 HttpEntityStore 的 write-through（同步改
 * 本地缓存、后台 PUT/DELETE），所以轮询 server 端列表判定写已落库后再刷新
 * 断言。共享 workspace 注意：workers: 1 按文件名字典序串行，本 spec 排在
 * episodes / props 之前；结束时删除所建场地与道具，locations 表回到种子的
 * 旧货码头/茶馆后门两颗、props 表回到空，不污染后续 spec。
 */
test('实体清单：场地清单建改删与道具清单表格', async ({ page, request }) => {
  const locationsUrl = '/api/workspaces/workspace_dreamloom/locations'
  const propsUrl = '/api/workspaces/workspace_dreamloom/props'
  type LocationDto = { id: string; name: string; groupName?: string; description?: string }
  type PropDto = { id: string; name: string }
  const serverLocations = async (): Promise<LocationDto[]> => {
    const res = await request.get(locationsUrl)
    if (!res.ok()) throw new Error(`GET ${locationsUrl} failed: ${res.status}`)
    return ((await res.json()) as { locations: LocationDto[] }).locations
  }
  const serverProps = async (): Promise<PropDto[]> => {
    const res = await request.get(propsUrl)
    if (!res.ok()) throw new Error(`GET ${propsUrl} failed: ${res.status}`)
    return ((await res.json()) as { props: PropDto[] }).props
  }

  // ── 场地区：新建场地直接落库（无创建抽屉）────────────────────────────────
  await page.goto('/#/scripts/workspace_dreamloom/locations')
  await expect(page.getByTestId('locations-view')).toBeVisible()
  await page.getByRole('button', { name: '新建场地' }).click()
  await expect(page.getByTestId('locations-view')).toContainText('未命名场地')

  // ── 场地清单 tab：种子行兜底 + 新行行内编辑动作 ──────────────────────────
  await page.getByRole('tab', { name: '场地清单' }).click()
  const table = page.getByRole('table')
  await expect(table).toContainText('未命名场地')
  // 种子场地：无分组 → 未分组兜底，无描述 → 描述兜底。
  await expect(table).toContainText('旧货码头')
  await expect(table).toContainText('茶馆后门')
  await expect(table).toContainText('未分组')
  await expect(table).toContainText('暂无场地描述…')
  await expect(table).toContainText('编辑未命名场地')

  // 编辑动作打开抽屉，改名/分组/描述后清单行同步更新。
  await page.getByRole('button', { name: '编辑未命名场地' }).click()
  const drawer = page.getByTestId('entity-edit-drawer')
  await expect(drawer).toBeVisible()
  await page.getByLabel('场地名称').fill('钟楼天台')
  await page.getByLabel('场地分组').fill('城外')
  await page.getByLabel('场地描述').fill('雨夜的天台戏')
  await drawer.getByRole('button', { name: '保存' }).click()
  await expect(table).toContainText('钟楼天台')
  await expect(table).toContainText('城外')
  await expect(table).toContainText('雨夜的天台戏')
  await expect(table).toContainText('编辑钟楼天台')

  // 落库门：后台 PUT 完成后 server 端应有该场地（含分组/描述），再刷新断言。
  await expect
    .poll(
      async () => {
        const found = (await serverLocations()).find((location) => location.name === '钟楼天台')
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
  await expect(page.getByTestId('locations-view')).toBeVisible()
  await page.getByRole('tab', { name: '场地清单' }).click()
  await expect(page.getByRole('table')).toContainText('钟楼天台')

  // ── 删除：抽屉内删除 → 确认对话框，server 端 locations 回种子态 ──────────
  await page.getByRole('button', { name: '编辑钟楼天台' }).click()
  await expect(drawer).toBeVisible()
  await drawer.getByRole('button', { name: '删除' }).click()
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(drawer).toBeHidden()

  await expect
    .poll(
      async () => (await serverLocations()).map((location) => location.name).sort(),
      { timeout: 10_000 },
    )
    .toEqual(['旧货码头', '茶馆后门'])

  // ── 道具区：新建道具 → 道具清单表格 ──────────────────────────────────────
  await page.goto('/#/scripts/workspace_dreamloom/props')
  await expect(page.getByTestId('props-view')).toBeVisible()
  await page.getByRole('button', { name: '新建道具' }).click()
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
