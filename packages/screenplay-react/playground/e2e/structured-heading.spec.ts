import { expect, test } from '@playwright/test'

test('structured scene-heading editing keeps the rendered position consistent', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')

  // The formatted overlay reflects the raw heading text on load.
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText(
    '内. 旧货码头仓库 - 夜',
  )

  // Click into the heading to open the structured editor (I/O + time selects).
  await page.locator('.dl-scene-heading-area').first().click()
  const ioSelect = page.locator('.dl-scene-heading select').first()
  await expect(ioSelect).toBeVisible()
  await expect(ioSelect).toHaveValue('INT')

  // Change the I/O marker to 外 (EXT).
  await ioSelect.selectOption('外')

  // Focus a block outside the heading to leave editing mode.
  await page.locator('p[data-block-type="action"]').first().click()

  // The formatted heading and the underlying text both reflect the edit: the
  // heading is rebuilt from the structured fields, so the location resolves to
  // the dictionary's canonical name (旧货码头) rather than the raw text (旧货码头仓库).
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText(
    '外. 旧货码头 - 夜',
  )
  await expect(page.locator('.dl-scene-heading-content').first()).toHaveText(
    '外. 旧货码头 - 夜',
  )
})
