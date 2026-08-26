import { expect, test } from '@playwright/test'

/**
 * 应用级主流程（真实 server + 真实 web dev server）：
 * 新建角色 → 编辑改名 → 写作区写一场该角色的戏 → 人物区徽章 1场 →
 * 加关系「师徒」→ 图谱见边标签。
 *
 * 首启状态由 boot 播种（空 DATA_DIR → seedFeatureFilm 文档 + 实体表），
 * 因此开局已有 林萧/老周 两张角色卡、3 场戏。编辑器交互 selector 沿用
 * packages/script-react/playground/e2e 的既有写法（.dl-option-popup /
 * .dl-option-item / .dl-heading-tail / .dl-cue-formatted / Tab 循环）。
 */
test('实体主流程：建角色→写戏→统计→关系→图谱', async ({ page, request }) => {
  // 落库门(与 00-persistence / episodes 相同):本 spec 的场景是 scene-anchor
  // 的播种数据,必须等防抖 flush 落库后才能结束 —— 否则测试在 500ms 防抖窗口
  // 内收尾,页面关闭带走未触发的 flush,后续 spec 看不到这场戏。
  const metaUrl = '/api/workspaces/workspace_dreamloom/updates/meta'
  const updateCount = async (): Promise<number> => {
    const res = await request.get(metaUrl)
    if (!res.ok()) return -1
    return ((await res.json()) as { count: number }).count
  }

  // ── 人物区：新建角色并改名 ──────────────────────────────────────────────
  await page.goto('/#/characters')
  await expect(page.getByTestId('characters-view')).toBeVisible()
  // 播种基线：林萧、老周两张卡。
  await expect(page.locator('[data-testid^="entity-card-"]')).toHaveCount(2)
  const baselineUpdates = await updateCount()
  expect(baselineUpdates).toBeGreaterThanOrEqual(0)

  await page.getByRole('button', { name: '新建角色' }).click()
  const newCard = page
    .locator('[data-testid^="entity-card-"]')
    .filter({ hasText: '未命名角色' })
  await expect(newCard).toBeVisible()
  await newCard.getByRole('button', { name: '编辑' }).click()

  const drawer = page.getByTestId('entity-edit-drawer')
  await expect(drawer).toBeVisible()
  await page.getByLabel('角色名称').fill('测试角色')
  await drawer.getByRole('button', { name: '保存' }).click()
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
  const testCard = page
    .locator('[data-testid^="entity-card-"]')
    .filter({ hasText: '测试角色' })
  await expect(testCard).toBeVisible()
  // 新角色尚未出场：徽章 0场 0句。
  await expect(testCard.getByText('0场', { exact: true })).toBeVisible()

  // ── 写作区：写一场该角色的戏 ────────────────────────────────────────────
  await page.getByRole('button', { name: '写作', exact: true }).click()
  await expect(page.getByTestId('script-view')).toBeVisible()
  // 播种文档：3 个场次。
  await expect(page.locator('.dl-scene-heading')).toHaveCount(3)

  // 末块（对话「再会。」）末尾 Enter → 下方新增空白角色提示行，picker 自动打开。
  await page.locator('[data-block-type="dialogue"]').last().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()

  // 这里要的是新场次而非新 cue：Tab 三次沿 cue → action → transition →
  // sceneHeading 循环（popup 内 Tab 由 document 级监听转发，见
  // character-cue.spec.ts），落定后场次的自动编辑序列打开（内/外/内外）。
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  const popup = page.locator('.dl-option-popup').first()
  await expect(popup).toBeVisible()
  // 场次三段式自动序列（hollywood 序：内外 → 地点 → 时段），每选一项推进一段。
  await popup.locator('.dl-option-item').filter({ hasText: /^内$/ }).click()
  await popup.locator('.dl-option-item').filter({ hasText: /^旧货码头$/ }).click()
  await popup.locator('.dl-option-item').filter({ hasText: /^夜$/ }).click()
  await expect(page.locator('.dl-option-popup')).toHaveCount(0)

  const newHeading = page.locator('.dl-scene-heading').last()
  await expect(newHeading.locator('.dl-scene-heading-formatted')).toHaveText(
    '内. 旧货码头 - 夜',
  )

  // 场尾 Enter → 空 action；写一行动作；再 Enter 一个空 action，Tab 转成
  // 角色提示行（wn 已消费 → 空 action 的 Tab 目标是 characterCue），picker
  // 自动打开后从字典选「测试角色」。
  await newHeading.locator('.dl-heading-tail').click()
  await page.keyboard.press('Enter')
  await page.keyboard.type('测试角色推门而入。')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
  await page
    .locator('.dl-option-popup .dl-option-item')
    .filter({ hasText: /^测试角色$/ })
    .click()

  const cue = page.locator('.dl-character-cue').last()
  await expect(cue.locator('.dl-heading-segment')).toContainText('测试角色')

  // 点 cue 覆盖层尾部把光标放进原始文本（沿用 character-cue.spec.ts 的写法），
  // Enter → 下方新增对话块，写入台词。
  const formatted = cue.locator('.dl-cue-formatted')
  const box = await formatted.boundingBox()
  await formatted.click({ position: { x: box!.width - 8, y: box!.height / 2 } })
  await page.keyboard.press('Enter')
  await page.keyboard.type('测试台词。')
  await expect(page.locator('[data-block-type="dialogue"]').last()).toHaveText('测试台词。')

  // ── 人物区：出场徽章 1场 1句 ────────────────────────────────────────────
  await page.getByRole('button', { name: /人物/ }).click()
  await expect(testCard.getByText('1场', { exact: true })).toBeVisible()
  await expect(testCard.getByText('1句', { exact: true })).toBeVisible()

  // ── 加关系「师徒」（对方：林萧） ────────────────────────────────────────
  await testCard.getByRole('button', { name: '编辑' }).click()
  await expect(drawer).toBeVisible()
  await page.getByLabel('对方角色').click()
  await page.getByRole('option', { name: '林萧' }).click()
  await page.getByLabel('关系标签').fill('师徒')
  await drawer.getByRole('button', { name: '添加关系' }).click()
  await expect(drawer.getByTestId(/^relation-row-/)).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()

  // ── 关系图谱：边标签可见 ────────────────────────────────────────────────
  await page.getByRole('tab', { name: '关系图谱' }).click()
  const graph = page.getByTestId('relation-graph')
  await expect(graph).toBeVisible()
  await expect(graph.getByText('师徒')).toBeVisible()

  // ── 图谱交互:拖拽节点移动位置(抬手的 click 被抑制,抽屉不开) ──
  const node = graph.getByTestId(/^relation-node-/).first()
  const before = (await node.boundingBox())!
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
  await page.mouse.down()
  await page.mouse.move(before.x + before.width / 2 + 90, before.y + before.height / 2 + 50, {
    steps: 5,
  })
  await page.mouse.up()
  const after = (await node.boundingBox())!
  expect(after.x - before.x).toBeGreaterThan(30)
  expect(after.y - before.y).toBeGreaterThan(15)
  await expect(drawer).toBeHidden()

  // 拖拽后的普通点击仍然选中节点(抑制只作用于拖拽的抬手 click)。
  await node.click()
  await expect(drawer).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()

  // ── 图谱交互:把节点拖到另一节点上,后者被碰撞弹簧实时弹开 ──
  const nodeB = graph.getByTestId(/^relation-node-/).nth(1)
  const bBefore = (await nodeB.boundingBox())!
  const aNow = (await node.boundingBox())!
  await page.mouse.move(aNow.x + aNow.width / 2, aNow.y + aNow.height / 2)
  await page.mouse.down()
  await page.mouse.move(bBefore.x + bBefore.width / 2, bBefore.y + bBefore.height / 2, {
    steps: 8,
  })
  // 按住不放期间 B 就应在移动(实时物理,而非松手后才结算)。
  await expect
    .poll(async () => {
      const b = (await nodeB.boundingBox())!
      return Math.hypot(b.x - bBefore.x, b.y - bBefore.y)
    })
    .toBeGreaterThan(10)
  await page.mouse.up()
  await expect(drawer).toBeHidden()

  // ── 图谱交互:滚轮以光标为锚缩放,viewBox 收窄 ──
  const svg = graph.locator('svg')
  const widthBefore = Number((await svg.getAttribute('viewBox'))!.split(' ')[2])
  await graph.hover()
  await page.mouse.wheel(0, -400)
  await expect
    .poll(async () => Number((await svg.getAttribute('viewBox'))!.split(' ')[2]))
    .toBeLessThan(widthBefore)

  // ── 图谱交互:拖背景平移;同一坐标重复移动时 viewBox 必须稳定(防抖动回归:
  // 平移增量若用随 viewBox 变化的 CTM 换算,同一屏幕点会映射到不同 SVG 点,
  // 形成反馈回路) ──
  const zoomed = await svg.getAttribute('viewBox')
  const panel = (await graph.boundingBox())!
  const cx = panel.x + panel.width / 2
  const cy = panel.y + panel.height / 2
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx + 120, cy + 60, { steps: 5 })
  const panned = await svg.getAttribute('viewBox')
  expect(panned).not.toBe(zoomed)
  await page.mouse.move(cx + 120, cy + 60)
  await page.mouse.move(cx + 120, cy + 60)
  expect(await svg.getAttribute('viewBox')).toBe(panned)
  await page.mouse.up()

  // 落库门:等防抖(500ms)+ flush 完成,确认「测试角色」那场戏已在 server 端。
  await expect
    .poll(async () => updateCount(), { timeout: 10_000 })
    .toBeGreaterThan(baselineUpdates)
})
