import { expect, test } from '@playwright/test'

test('a blank heading renders its fields as placeholder segments', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  // Insert an empty action, click into it (the toolbar click left the focus
  // on the button, and the Tab keymap needs editor focus), then Tab-cycle it
  // into an empty scene heading (action -> characterCue -> action ->
  // transition -> sceneHeading).
  await page.getByRole('button', { name: '插入动作' }).click()
  await page
    .locator('p[data-block-type="action"]')
    .filter({ hasText: /^\s*$/ })
    .first()
    .click()
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab')
  }

  const heading = page.locator('.dl-scene-heading').last()
  const segments = heading.locator('.dl-heading-segment')
  await expect(segments).toHaveText(['内/外', '地点', '时段'])
  await expect(segments.first()).toHaveClass(/dl-heading-segment-placeholder/)

  // Clicking the I/O placeholder opens its option popup like any segment,
  // and the trigger keeps its placeholder (not the 'INT' attr default) and
  // background while the popup is open.
  await segments.first().click()
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
  const trigger = heading.locator('.dl-option-select-trigger')
  await expect(trigger).toHaveText('内/外')
  await expect(trigger).toHaveClass(/dl-heading-segment-placeholder/)
  await expect(trigger).toHaveAttribute('data-popup-open', '')

  // Picking 外 applies even before a location is chosen: the segment renders
  // the choice and the other fields keep their placeholders.
  await page.locator('.dl-option-popup .dl-option-item').filter({ hasText: /^外$/ }).click()
  await expect(heading.locator('.dl-heading-segment')).toHaveText(['外', '地点', '时段'])

  // Partially filled headings keep filled values and only placeholder the
  // untouched fields: filling in the location leaves time as the only
  // placeholder.
  await heading.locator('.dl-heading-segment').nth(1).click()
  const popup = page.locator('.dl-option-popup').first()
  await popup.locator('.dl-option-item', { hasText: '旧货码头' }).click()
  await expect(heading.locator('.dl-heading-segment')).toHaveText(['外', '旧货码头', '时段'])
})
