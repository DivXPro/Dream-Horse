import { expect, test } from '@playwright/test'

test('a blank cue renders a placeholder segment and picking a character applies it', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')

  // Insert an empty action, click into it (the toolbar click left the focus
  // on the button, and the Tab keymap needs editor focus), then Tab-cycle it
  // once into an empty character cue.
  await page.getByRole('button', { name: '插入动作' }).click()
  await page
    .locator('p[data-block-type="action"]')
    .filter({ hasText: /^\s*$/ })
    .first()
    .click()
  await page.keyboard.press('Tab')

  const cue = page.locator('.dl-character-cue').last()
  const segment = cue.locator('.dl-heading-segment')
  await expect(segment).toHaveText('角色')
  await expect(segment).toHaveClass(/dl-heading-segment-placeholder/)

  // Clicking the placeholder opens the picker popup; the trigger keeps its
  // placeholder and background while the popup is open.
  await segment.click()
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
  const trigger = cue.locator('.dl-option-select-trigger')
  await expect(trigger).toHaveText('角色')
  await expect(trigger).toHaveClass(/dl-heading-segment-placeholder/)
  await expect(trigger).toHaveAttribute('data-popup-open', '')

  // Picking a dictionary character applies it and swaps back to the segment.
  await page.locator('.dl-option-popup .dl-option-item').filter({ hasText: /^林萧$/ }).click()
  await expect(cue.locator('.dl-heading-segment')).toHaveText('林萧')
  await expect(cue.locator('.dl-heading-segment')).not.toHaveClass(
    /dl-heading-segment-placeholder/,
  )
})

test('cue overlay accepts a caret and Backspace deletes the whole block', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  const firstCue = page.locator('.dl-character-cue').first()
  await expect(firstCue.locator('.dl-heading-segment')).toHaveText('林萧')
  const cueCount = await page.locator('.dl-character-cue').count()

  // The rendered segment must sit exactly over the transparent raw text that
  // holds the caret (regression: an inline tail hit zone was centered
  // together with the segment, pushing the rendered name off the caret).
  const segmentBox = await firstCue.locator('.dl-heading-segment').boundingBox()
  const contentBox = await firstCue.locator('.dl-character-cue-content').boundingBox()
  const center = (box: { x: number; width: number }) => box.x + box.width / 2
  expect(Math.abs(center(segmentBox!) - center(contentBox!))).toBeLessThan(4)

  // Click an empty area of the overlay (right of the centered segment): the
  // caret lands at the end of the raw cue text and typing appends to it. The
  // raw text is transparent, so the caret color must be set explicitly.
  const formatted = firstCue.locator('.dl-cue-formatted')
  const box = await formatted.boundingBox()
  await formatted.click({ position: { x: box!.width - 8, y: box!.height / 2 } })
  const caretColor = await firstCue
    .locator('.dl-character-cue-content')
    .evaluate((el) => getComputedStyle(el).caretColor)
  expect(caretColor).not.toBe('rgba(0, 0, 0, 0)')
  await page.keyboard.type('X')
  await expect(firstCue.locator('.dl-character-cue-content')).toHaveText('林萧X')

  // Backspace with the caret inside the cue deletes the whole block in one go.
  await page.keyboard.press('Backspace')
  await expect(page.locator('.dl-character-cue')).toHaveCount(cueCount - 1)
})
