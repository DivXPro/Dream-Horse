import { expect, test } from '@playwright/test'

test('heading tail accepts a caret and Backspace deletes the whole block', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')

  const firstHeading = page.locator('.dl-scene-heading').first()
  await expect(firstHeading.locator('.dl-scene-heading-formatted')).toHaveText(
    '内. 旧货码头 - 夜',
  )

  // Click the tail zone: the caret lands at the end of the visible heading.
  // (The raw text keeps the seed's long I/O form and stays transparent; the
  // visible caret is drawn by the formatted layer.)
  await firstHeading.locator('.dl-heading-tail').click()
  await expect(firstHeading.locator('.dl-structured-caret')).toBeVisible()
  const caretColor = await firstHeading
    .locator('.dl-scene-heading-content')
    .evaluate((el) => getComputedStyle(el).caretColor)
  expect(caretColor).toBe('rgba(0, 0, 0, 0)')
  // Typing is swallowed: the raw heading text is a derived rendering of the
  // structured fields, not an editing surface — typed characters must NOT
  // leak into the 时段/地点 fields (regression test).
  await page.keyboard.type('X')
  await expect(firstHeading.locator('.dl-scene-heading-content')).toHaveText(
    '内景. 旧货码头 - 夜',
  )
  await expect(firstHeading.locator('.dl-scene-heading-formatted')).toHaveText(
    '内. 旧货码头 - 夜',
  )

  // Backspace with the caret inside the heading deletes the whole block in
  // one go (not char-by-char): the outline drops to two scenes and the old
  // second scene becomes the first. (Undo semantics are covered by the unit
  // tests; the editor has no Mod-z keybinding yet.)
  await page.keyboard.press('Backspace')
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText(
    '外. 茶馆后门 - 日',
  )
  await expect(page.locator('.dl-scene-heading')).toHaveCount(2)
})
