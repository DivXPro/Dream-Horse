import { expect, test } from '@playwright/test'

test('structured scene-heading editing keeps the rendered position consistent', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')

  // The heading renders as three independently editable segments on load.
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText(
    '内. 旧货码头仓库 - 夜',
  )

  // Clicking only the I/O segment flips just it into a select; the other two
  // segments stay as read-only text.
  await page.locator('.dl-scene-heading .dl-heading-segment').first().click()
  const ioSelect = page.locator('.dl-scene-heading select').first()
  await expect(ioSelect).toBeVisible()
  await expect(ioSelect).toHaveValue('INT')
  // Only the first heading's I/O segment flipped into a select; its other two
  // segments stay as read-only text.
  await expect(
    page.locator('.dl-scene-heading').first().locator('.dl-heading-segment'),
  ).toHaveCount(2)

  // Change the I/O marker to 外 (EXT). Click the select first so it has focus
  // (blurring it later is what ends the segment's editing state).
  await ioSelect.click()
  await ioSelect.selectOption('外')

  // Focus a block outside the heading to leave editing mode.
  await page.locator('p[data-block-type="action"]').first().click()

  // Only the I/O marker changed; the raw location text is preserved.
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText(
    '外. 旧货码头仓库 - 夜',
  )
  await expect(page.locator('.dl-scene-heading-content').first()).toHaveText(
    '外. 旧货码头仓库 - 夜',
  )
})
