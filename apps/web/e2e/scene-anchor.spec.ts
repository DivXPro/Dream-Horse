import { expect, test } from '@playwright/test'

/**
 * 场景锚点深链(真实 server + web):人物抽屉「出场场次」→ 跳到对应集对应场,
 * 编辑器滚动到该场、光标落进场标题(大纲跟随标记当前场),hash 保留 sceneId,
 * 刷新后深链重新定位。
 *
 * 共享 workspace 注意:workers: 1 按文件名字典序串行,本 spec 排在 app-flow
 * 之后 —— 「测试角色」由 app-flow 创建且恰有 1 个出场场次(episode_001 的
 * 最后一场,app-flow 末尾的落库门保证它已在 server 端)。
 *
 * 不断「钉到上沿」的具体像素:目标场是末场,其后内容不足以撑满滚动口,
 * 钉顶不可达。钉顶+闪烁由 playground outline-locate.spec.ts 覆盖;这里断深链
 * 链路的端到端结果:滚动发生、该场进入视口、光标落在该场(大纲当前场)。
 */
test('抽屉出场场次:点击跳到对应场定位,刷新后深链仍生效', async ({ page }) => {
  // 矮视口保证剧本滚动容器溢出,定位才有滚动可言。
  await page.setViewportSize({ width: 1000, height: 400 })

  await page.goto('/#/scripts/workspace_dreamloom/characters')
  await expect(page.getByTestId('characters-view')).toBeVisible()
  const testCard = page
    .locator('[data-testid^="entity-card-"]')
    .filter({ hasText: '测试角色' })
  await testCard.getByRole('button', { name: '编辑' }).click()
  const drawer = page.getByTestId('entity-edit-drawer')
  await expect(drawer).toBeVisible()

  // 恰 1 个出场场次;sceneId 从 testid 取,避免跨 spec 硬编码。
  const refButton = drawer.locator('[data-testid^="scene-ref-"]')
  await expect(refButton).toHaveCount(1)
  const sceneId = (await refButton.getAttribute('data-testid'))!.replace('scene-ref-', '')
  const heading = page.locator('.dl-scene-heading').last()

  // 定位前的自然位置(滚动容器未滚动时应在视口下方或下沿)。
  await page.goto('/#/scripts/workspace_dreamloom')
  await expect(page.getByTestId('script-view')).toBeVisible()
  await expect(heading).toBeVisible()
  const before = (await heading.boundingBox())!.y

  await page.goto(`/#/scripts/workspace_dreamloom/characters`)
  await expect(page.getByTestId('characters-view')).toBeVisible()
  await testCard.getByRole('button', { name: '编辑' }).click()
  await expect(drawer).toBeVisible()
  await drawer.locator('[data-testid^="scene-ref-"]').click()

  // hash 带上集+场两段,切到剧本视图。
  await expect(page).toHaveURL(new RegExp(`#/scripts/workspace_dreamloom/episodes/episode_001/${sceneId}$`))
  await expect(page.getByTestId('script-view')).toBeVisible()

  // 定位生效:滚动发生,该场进入视口上半个区域(较自然位置上移)。
  await expect
    .poll(async () => (await heading.boundingBox())?.y ?? 9999, { timeout: 10_000 })
    .toBeLessThan(before - 100)
  expect((await heading.boundingBox())!.y).toBeLessThan(400)

  // 光标落在该场:大纲跟随标记当前场(末场按钮)。
  const lastOutlineButton = page.locator('.dl-outline button').last()
  await expect(lastOutlineButton).toHaveAttribute('aria-current', 'true')

  // hash 保留 sceneId:刷新后深链重新定位,仍滚动到位 + 当前场。
  await page.reload()
  await expect(page.getByTestId('script-view')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`#/scripts/workspace_dreamloom/episodes/episode_001/${sceneId}$`))
  await expect
    .poll(async () => (await heading.boundingBox())?.y ?? 9999, { timeout: 10_000 })
    .toBeLessThan(400)
  await expect(lastOutlineButton).toHaveAttribute('aria-current', 'true')
})
