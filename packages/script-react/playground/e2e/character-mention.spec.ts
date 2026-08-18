import { expect, test } from '@playwright/test'

test('@ mention filters characters and Enter commits the match', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  const action = page.locator('p[data-block-type="action"]').first()
  await action.click()
  await page.keyboard.press('End')
  await page.keyboard.type('@林')

  const popup = page.locator('.dl-mention-popup')
  await expect(popup).toBeVisible()
  await expect(popup.locator('.dl-option-item')).toHaveText(['林萧'])

  // The popup anchors to the caret (the @query decoration): typing triggers a
  // transient re-layout of the node views, so the popup tracks the caret per
  // frame and must converge below the decoration span.
  await expect
    .poll(async () => {
      const deco = await page.locator('[data-decoration-id]').boundingBox()
      const box = await popup.boundingBox()
      return deco && box ? Math.abs(box.y - (deco.y + deco.height) - 4) : Number.NaN
    })
    .toBeLessThan(2)

  await page.keyboard.press('Enter')
  await expect(popup).toBeHidden()

  // The @query text is replaced by an atom tag rendering the dictionary name.
  const tag = action.locator('.dl-character-mention')
  await expect(tag).toHaveText('林萧')
  await expect(tag).toHaveAttribute('data-mention-character-id', 'character_001')
  await expect(action).not.toContainText('@林')
})

test('@ mention tag survives persistence and a reload', async ({ page }) => {
  // The persisted scenario flushes Loro updates to IndexedDB on every change.
  await page.goto('/?scenario=offline-reload')

  const action = page.locator('p[data-block-type="action"]').first()
  await action.click()
  await page.keyboard.press('End')
  await page.keyboard.type('@林')
  await expect(page.locator('.dl-mention-popup')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(action.locator('.dl-character-mention')).toHaveText('林萧')

  // The document stores only the character id; a reload must restore the tag
  // (snapshot + updates round trip) and resolve the name from the
  // (re-seeded, unpersisted) dictionary again.
  await expect(page.getByTestId('pending-update-count')).not.toHaveText('0')
  await page.reload()
  const reloaded = page
    .locator('p[data-block-type="action"]')
    .first()
    .locator('.dl-character-mention')
  await expect(reloaded).toHaveText('林萧')
  await expect(reloaded).toHaveAttribute('data-mention-character-id', 'character_001')
})

test('@ mention stays plain text for email-like input and no-match Enter', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  // Email guard: a local-part char before @ never opens the popup.
  const action = page.locator('p[data-block-type="action"]').first()
  await action.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' someone@example')
  await expect(page.locator('.dl-mention-popup')).toHaveCount(0)
  await expect(action).toContainText('someone@example')

  // No match + Enter: the typed text stays plain, no tag is created.
  const secondAction = page.locator('p[data-block-type="action"]').nth(1)
  await secondAction.click()
  await page.keyboard.press('End')
  await page.keyboard.type('@没人')
  const popup = page.locator('.dl-mention-popup')
  await expect(popup).toBeVisible()
  await expect(popup).toContainText('无匹配人物')
  await page.keyboard.press('Enter')
  await expect(popup).toBeHidden()
  await expect(secondAction).toContainText('@没人')
  await expect(secondAction.locator('.dl-character-mention')).toHaveCount(0)
})

test('hovering a mention tag shows the registered character card', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  // Create a mention tag first (plain @ flow).
  const action = page.locator('p[data-block-type="action"]').first()
  await action.click()
  await page.keyboard.press('End')
  await page.keyboard.type('@林')
  await page.locator('.dl-mention-popup').waitFor()
  await page.keyboard.press('Enter')
  const tag = action.locator('.dl-character-mention')
  await expect(tag).toHaveText('林萧')

  // Hovering the tag opens the playground-registered card after the intent
  // delay; it shows the dictionary-resolved profile.
  const card = page.getByTestId('pg-character-card')
  await expect(card).toHaveCount(0)
  await tag.hover()
  await expect(card).toBeVisible()
  await expect(card).toContainText('林萧')
  await expect(card).toContainText('旧货码头的线人')
  await expect(card).toContainText('线人')

  // The card is a body portal positioned below the tag.
  const shell = page.getByTestId('dl-character-card-popover')
  const tagBox = await tag.boundingBox()
  const shellBox = await shell.boundingBox()
  expect(shellBox!.y).toBeGreaterThanOrEqual(tagBox!.y + tagBox!.height)

  // Moving the mouse away closes it.
  await page.locator('h1').hover()
  await expect(card).toHaveCount(0)
})
