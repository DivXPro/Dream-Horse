import { expect, test } from '@playwright/test'

// 结构化转场:Tab 循环落定空转场块 → 类型弹窗自动打开 → 选中后按当前格式渲染
// (hollywood 英文/asian 中文,切换联动);点击标签可改选。旧文档的无 kind
// 自由文本块保持原样(由单测覆盖)。
test('tab-cycling into a transition opens the kind picker, picks render per format', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')
  const popup = page.locator('.dl-option-popup')

  // 末块(对话「再会。」)Enter → 空角色提示行(picker 自动打开)。
  await page.locator('[data-block-type="dialogue"]').last().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await expect(popup).toBeVisible()

  // Tab 两次沿 cue → action(wn)→ transition 循环;落定后转场类型弹窗自动打开。
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(popup).toBeVisible()
  await expect(popup.locator('.dl-option-item .dl-option-item-label').first()).toHaveText(
    'CUT TO:',
  )
  await expect(popup.locator('.dl-option-item')).toHaveCount(9)
  // 每项带第二行解释文字(灰色小一号,样式类标记)。
  const firstDesc = popup.locator('.dl-option-item').first().locator('.dl-option-item-desc')
  await expect(firstDesc).toHaveText('直接切换镜头，最常规的转场')

  // 选 CUT TO:弹窗关闭,转场块按 hollywood 渲染,kind 落在 data 属性上。
  await popup
    .locator('.dl-option-item')
    .filter({ has: page.locator('.dl-option-item-label', { hasText: /^CUT TO:$/ }) })
    .click()
  await expect(popup).toHaveCount(0)
  const transition = page.locator('[data-block-type="transition"]').last()
  await expect(transition).toHaveAttribute('data-kind', 'cut-to')
  await expect(transition.locator('.dl-heading-segment')).toHaveText('CUT TO:')

  // 切格式:同一 kind 渲染中文文案(格式是视图关注点,不动数据)。
  await page.getByRole('button', { name: '切换为亚洲格式' }).click()
  await expect(transition.locator('.dl-heading-segment')).toHaveText('切至')

  // 点击标签重开弹窗改选:asian 文案的选项列表。
  await transition.locator('.dl-heading-segment').click()
  await expect(popup).toBeVisible()
  await expect(popup.locator('.dl-option-item .dl-option-item-label').first()).toHaveText(
    '切至',
  )
  await popup
    .locator('.dl-option-item')
    .filter({ has: page.locator('.dl-option-item-label', { hasText: /^淡出$/ }) })
    .click()
  await expect(transition).toHaveAttribute('data-kind', 'fade-out')
  await expect(transition.locator('.dl-heading-segment')).toHaveText('淡出')
})
