import { expect, test } from '@playwright/test'

/**
 * 场景锚点深链(真实 server + web):
 * `#/dramas/<dramaId>/episodes/<episodeId>/<sceneId>` 进入剧本视图后,
 * 编辑器滚动到该场、光标落进场标题(大纲跟随标记当前场),hash 保留 sceneId,
 * 刷新后深链重新定位。
 *
 * 用播种文档里位置稳定的 scene_002(block_005)作为目标;app-flow 在全量
 * 运行时会往 episode_001 末尾追加一场戏,不能再用「最后一场」当锚点。
 *
 * 不断「钉到上沿」的具体像素:钉顶+闪烁由 playground outline-locate.spec.ts
 * 覆盖;这里断深链链路的端到端结果:滚动发生、该场进入视口、光标落在该场
 * (大纲当前场)。
 */
test('场景深链:跳到对应场定位,刷新后深链仍生效', async ({ page }) => {
  // 矮视口保证剧本滚动容器溢出,定位才有滚动可言。
  await page.setViewportSize({ width: 1000, height: 400 })

  const sceneId = 'scene_002'
  const heading = page.locator('.dl-scene-heading[data-block-id="block_005"]')

  await page.goto('/#/dramas/dreamloom')
  await expect(page.getByTestId('script-view')).toBeVisible()
  await expect(heading).toHaveCount(1)
  await expect(heading).toBeVisible()
  const before = (await heading.boundingBox())!.y

  await page.goto(`/#/dramas/dreamloom/episodes/episode_001/${sceneId}`)
  await expect(page.getByTestId('script-view')).toBeVisible()
  await expect(page).toHaveURL(
    new RegExp(`#/dramas/dreamloom/episodes/episode_001/${sceneId}$`),
  )

  // 定位生效:滚动发生,该场进入视口上半个区域(较自然位置上移)。
  await expect
    .poll(async () => (await heading.boundingBox())?.y ?? 9999, { timeout: 10_000 })
    .toBeLessThan(before - 100)
  expect((await heading.boundingBox())!.y).toBeLessThan(400)

  // 光标落在该场:大纲跟随标记当前场(scene_002 是第二场)。
  const currentOutlineButton = page.locator('.dl-outline button').nth(1)
  await expect(currentOutlineButton).toHaveAttribute('aria-current', 'true')

  // hash 保留 sceneId:刷新后深链重新定位,仍滚动到位 + 当前场。
  await page.reload()
  await expect(page.getByTestId('script-view')).toBeVisible()
  await expect(page).toHaveURL(
    new RegExp(`#/dramas/dreamloom/episodes/episode_001/${sceneId}$`),
  )
  await expect
    .poll(async () => (await heading.boundingBox())?.y ?? 9999, { timeout: 10_000 })
    .toBeLessThan(400)
  await expect(currentOutlineButton).toHaveAttribute('aria-current', 'true')
})
