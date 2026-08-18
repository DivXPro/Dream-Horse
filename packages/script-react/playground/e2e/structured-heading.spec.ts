import { expect, test } from '@playwright/test'

test('structured scene-heading editing keeps the rendered position consistent', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')

  // The heading renders as three independently editable segments on load.
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText(
    '内. 旧货码头 - 夜',
  )
  const heading = page.locator('.dl-scene-heading').first()
  const rectBefore = await heading.boundingBox()

  // Clicking only the I/O segment opens its option popup below the segment;
  // the other two segments stay as read-only text.
  await heading.locator('.dl-heading-segment').first().click()
  const popup = page.locator('.dl-option-popup').first()
  await expect(popup).toBeVisible()
  await expect(popup.locator('.dl-option-item')).toHaveText(['内', '外', '内外'])
  // Only the first heading's I/O segment opened a popup; its other two
  // segments stay as read-only text.
  await expect(heading.locator('.dl-heading-segment')).toHaveCount(2)

  // The popup DOM lives outside the rendered content (portaled to
  // document.body): opening it must not stretch the heading line.
  expect(await heading.boundingBox()).toEqual(rectBefore)
  expect(await heading.locator('.dl-option-popup').count()).toBe(0)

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
  const popup = page.locator('.dl-option-popup').first()
  await expect(popup).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(popup).toBeHidden()
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText(
    '内. 旧货码头 - 夜',
  )
})

test('location segment opens a searchable entity popup', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  const heading = page.locator('.dl-scene-heading').first()
  // `.last()` is the time segment both before (3 segments) and after (the
  // location segment becomes a trigger) opening the picker.
  const timeSegment = heading.locator('.dl-heading-segment').last()
  const timeXBefore = (await timeSegment.boundingBox())!.x

  // Click the location segment: the popup opens below it with an empty
  // search input (the current value stays on the trigger), listing all
  // dictionary entries. The heading itself only swaps the segment for a
  // plain-text trigger.
  await heading.locator('.dl-heading-segment').nth(1).click()
  const popup = page.locator('.dl-option-popup').first()
  await expect(popup).toBeVisible()
  const input = popup.locator('.dl-entity-combobox-input')
  await expect(input).toBeFocused()
  // The search input opens empty — the current value is not pre-filled.
  await expect(input).toHaveValue('')
  await expect(input).toHaveAttribute('placeholder', '地点')
  await expect(popup.locator('.dl-option-item')).toHaveText(['旧货码头', '茶馆后门'])

  // The trigger keeps the segment's plain-text look: the trailing time
  // segment must not be pushed aside when the picker opens.
  expect((await timeSegment.boundingBox())!.x).toBe(timeXBefore)

  // Typing filters the list; clicking an entry applies it.
  await input.fill('茶馆')
  await expect(popup.locator('.dl-option-item')).toHaveText(['创建「茶馆」', '茶馆后门'])
  await popup.locator('.dl-option-item', { hasText: '茶馆后门' }).click()
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText(
    '内. 茶馆后门 - 夜',
  )
})

test('later scenes: location segment opens the picker too', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  // Regression: the picker's popup used to make the editor's block DOM get
  // aria-hidden markers from the focus manager; ProseMirror reconciled those
  // attribute mutations and rebuilt the node views from the first mutated
  // block onward, resetting their editing state — so the picker on any scene
  // after the first vanished instantly.
  const heading = page.locator('.dl-scene-heading').nth(1)
  await heading.locator('.dl-heading-segment').nth(1).click()
  const popup = page.locator('.dl-option-popup').first()
  await expect(popup).toBeVisible()
  await expect(popup.locator('.dl-entity-combobox-input')).toHaveValue('')
  await popup.locator('.dl-option-item', { hasText: '旧货码头' }).click()
  await expect(page.locator('.dl-scene-heading-formatted').nth(1)).toHaveText(
    '外. 旧货码头 - 日',
  )
})

test('location segment creates a fresh name with Enter', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  await page.locator('.dl-scene-heading .dl-heading-segment').nth(1).click()
  const input = page.locator('.dl-option-popup .dl-entity-combobox-input').first()
  await input.fill('新码头')
  // The create item is highlighted first, so Enter creates the entity.
  await page.keyboard.press('Enter')
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText(
    '内. 新码头 - 夜',
  )
})
