import { expect, test } from '@playwright/test'
import { insertBlock } from './test-hooks.js'

test('a blank heading renders its fields as placeholder segments', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  // Insert an empty action and click into it (the programmatic insert does
  // not move DOM focus, and the Tab keymap needs editor focus).
  await insertBlock(page, 'insertAction')
  await page
    .locator('p[data-block-type="action"]')
    .filter({ hasText: /^\s*$/ })
    .first()
    .click()

  // Tab-cycle toward a scene heading (action → cue → action → transition →
  // heading). The cue conversion auto-opens its picker (see auto-edit), so
  // dismiss it and refocus the block before each further Tab.
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
  await page.keyboard.press('Escape')
  const cueOverlay = page.locator('.dl-character-cue .dl-cue-formatted').last()
  const cueBox = await cueOverlay.boundingBox()
  await cueOverlay.click({ position: { x: cueBox!.width - 8, y: cueBox!.height / 2 } })
  await page.keyboard.press('Tab') // → action（wn 记忆）
  await page
    .locator('p[data-block-type="action"]')
    .filter({ hasText: /^\s*$/ })
    .first()
    .click()
  await page.keyboard.press('Tab') // → transition（类型弹窗自动打开,同 cue 处理）
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('p[data-block-type="transition"]').last().click()
  await page.keyboard.press('Tab') // → sceneHeading

  const heading = page.locator('.dl-scene-heading').last()
  // The fresh heading auto-opens its first field (I/O in hollywood): the
  // trigger keeps the 内/外 placeholder while the popup is open.
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
  const trigger = heading.locator('.dl-option-select-trigger')
  await expect(trigger).toHaveText('内/外')
  await expect(trigger).toHaveClass(/dl-heading-segment-placeholder/)
  await expect(trigger).toHaveAttribute('data-popup-open', '')

  // The I/O select has no search input, so the first option is focused on
  // open for immediate keyboard use: ArrowDown + Enter picks 外 without a
  // mouse, applies it, and auto-advances to the location combobox.
  await expect(page.locator('.dl-option-popup .dl-option-item').first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  const popup = page.locator('.dl-option-popup').first()
  await expect(popup).toBeVisible()
  await expect(heading.locator('.dl-option-select-trigger')).toHaveText('地点')

  // Picking the location applies and auto-advances to the time-of-day select.
  await popup.locator('.dl-option-item', { hasText: '旧货码头' }).click()
  await expect(heading.locator('.dl-option-select-trigger')).toHaveText('时段')

  // Dismissing the last field ends the sequence; the applied values render
  // as segments and the untouched field keeps its placeholder.
  await page.keyboard.press('Escape')
  await expect(heading.locator('.dl-heading-segment')).toHaveText(['外', '旧货码头', '时段'])
  await expect(heading.locator('.dl-heading-segment').nth(2)).toHaveClass(
    /dl-heading-segment-placeholder/,
  )
})
