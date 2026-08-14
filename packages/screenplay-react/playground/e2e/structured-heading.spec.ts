import { expect, test } from '@playwright/test'

test('structured scene-heading editing keeps the rendered position consistent', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')

  // The heading renders as three independently editable segments on load.
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText(
    '内. 旧货码头 - 夜',
  )

  // Clicking only the I/O segment opens its option popup below the segment;
  // the other two segments stay as read-only text.
  await page.locator('.dl-scene-heading .dl-heading-segment').first().click()
  const popup = page.locator('.dl-scene-heading .dl-option-popup').first()
  await expect(popup).toBeVisible()
  await expect(popup.locator('.dl-option-item')).toHaveText(['内', '外', '内外'])
  // Only the first heading's I/O segment opened a popup; its other two
  // segments stay as read-only text.
  await expect(
    page.locator('.dl-scene-heading').first().locator('.dl-heading-segment'),
  ).toHaveCount(2)

  // Pick 外 (EXT): applies immediately, closes the popup, and ends the
  // segment's editing state.
  await popup.locator('.dl-option-item').nth(1).click()
  await expect(popup).toBeHidden()

  // Only the I/O marker changed; the raw location text is preserved.
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText(
    '外. 旧货码头 - 夜',
  )
  await expect(page.locator('.dl-scene-heading-content').first()).toHaveText(
    '外. 旧货码头 - 夜',
  )
})

test('Esc closes the option popup without applying', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  await page.locator('.dl-scene-heading .dl-heading-segment').first().click()
  const popup = page.locator('.dl-scene-heading .dl-option-popup').first()
  await expect(popup).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(popup).toBeHidden()
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText(
    '内. 旧货码头 - 夜',
  )
})

test('location segment opens a searchable entity popup', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  // Click the location segment: the input keeps the current name and the
  // popup lists all dictionary entries.
  await page.locator('.dl-scene-heading .dl-heading-segment').nth(1).click()
  const popup = page.locator('.dl-scene-heading .dl-option-popup').first()
  await expect(popup).toBeVisible()
  await expect(popup.locator('.dl-option-item')).toHaveText(['旧货码头', '茶馆后门'])
  const input = page.locator('.dl-scene-heading input').first()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('旧货码头')

  // Typing filters the list; clicking an entry applies it.
  await input.fill('茶馆')
  await expect(popup.locator('.dl-option-item')).toHaveText(['创建「茶馆」', '茶馆后门'])
  await popup.locator('.dl-option-item', { hasText: '茶馆后门' }).click()
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText(
    '内. 茶馆后门 - 夜',
  )
})

test('location segment creates a fresh name with Enter', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  await page.locator('.dl-scene-heading .dl-heading-segment').nth(1).click()
  const input = page.locator('.dl-scene-heading input').first()
  await input.fill('新码头')
  // The create item is highlighted first, so Enter creates the entity.
  await page.keyboard.press('Enter')
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText(
    '内. 新码头 - 夜',
  )
})
