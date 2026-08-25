import { expect, test } from '@playwright/test'

// 大纲定位(场景锚点):点击大纲场次 → 该场标题钉到滚动容器上沿、光标落进
// 标题文本、标题闪烁一次;大纲跟随光标指示当前场。视口压矮以保证页面可滚动。
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 320 })
})

test('clicking an outline scene pins its heading to the top, focuses its text, and flashes it', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')
  const thirdHeading = page.locator('[data-block-type="scene-heading"]').nth(2)

  // 定位前第 3 场不在上沿(此刻它的 y 由自然排版决定,远离钉顶位)。
  const before = await thirdHeading.boundingBox()
  expect(before!.y).toBeGreaterThan(120)

  await page.locator('.dl-outline button').nth(2).click()

  // 钉到上沿:scroll-margin-top 12px + 页面上方的 h1/按钮排,给足容差。
  await expect
    .poll(async () => (await thirdHeading.boundingBox())!.y)
    .toBeLessThan(120)
  const after = await thirdHeading.boundingBox()
  expect(after!.y).toBeGreaterThanOrEqual(0)

  // 闪烁高亮(装饰 class,定时移除——断存在即可,不等动画结束)。
  await expect(thirdHeading).toHaveClass(/dl-locate-flash/)

  // 光标落在第 3 场标题文本内(而非前一场末尾)。
  const caretSceneId = await page.evaluate(
    () =>
      (
        window as unknown as {
          __dlGetEditor: () => {
            state: { selection: { $from: { parent: { attrs: { sceneId?: string } } } } }
          }
        }
      ).__dlGetEditor().state.selection.$from.parent.attrs.sceneId,
  )
  expect(caretSceneId).toBe('scene_003')
})

test('the outline marks the scene under the caret as current', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  // 点击第 2 场的动作块( fixture 中 block_006,scene_002)。
  await page.locator('[data-block-type="action"]').nth(1).click()

  const items = page.locator('.dl-outline button')
  await expect(items.nth(1)).toHaveAttribute('aria-current', 'true')
  await expect(items.nth(1)).toHaveClass(/dl-outline-current/)
  await expect(items.nth(0)).not.toHaveAttribute('aria-current', 'true')
  await expect(items.nth(2)).not.toHaveAttribute('aria-current', 'true')
})
