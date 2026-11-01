import { expect, test } from '@playwright/test'
import { insertBlock } from './test-hooks.js'

test('a blank cue renders a placeholder segment and picking a character applies it', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')

  // Insert an empty action, click into it (the programmatic insert does not
  // move DOM focus, and the Tab keymap needs editor focus), then Tab-cycle it
  // once into an empty character cue.
  await insertBlock(page, 'insertAction')
  await page
    .locator('p[data-block-type="action"]')
    .filter({ hasText: /^\s*$/ })
    .first()
    .click()
  await page.keyboard.press('Tab')

  // Tab-cycling into a cue auto-opens its picker (see auto-edit): no segment
  // click needed. The trigger keeps its placeholder while the popup is open.
  const cue = page.locator('.dl-character-cue').last()
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
  const trigger = cue.locator('.dl-option-select-trigger')
  await expect(trigger).toHaveText('角色')
  await expect(trigger).toHaveClass(/dl-heading-segment-placeholder/)
  await expect(trigger).toHaveAttribute('data-popup-open', '')

  // Picking a dictionary character applies it and swaps back to the segment.
  // (This cue follows 林萧's scene-3 dialogue, so it is correctly marked
  // CONT'D — the marker lives inside the segment, assert it separately.)
  await page.locator('.dl-option-popup .dl-option-item').filter({ hasText: /^林萧$/ }).click()
  await expect(cue.locator('.dl-heading-segment')).toContainText('林萧')
  await expect(cue.locator('.dl-cue-contd')).toHaveText("(CONT'D)")
  await expect(cue.locator('.dl-heading-segment')).not.toHaveClass(
    /dl-heading-segment-placeholder/,
  )
})

test("a consecutive cue by the same character shows (CONT'D) / （续）", async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  // Let the editor's initial selection/focus settle before positioning the
  // caret in a specific dialogue; otherwise the initial selection can win the
  // race and Enter appends at the end of the document instead.
  await page.locator('[data-block-type]').first().waitFor()
  await page.waitForTimeout(150)

  // Enter at the end of 林萧's dialogue appends a blank cue below it.
  const dialogue = page.locator('[data-block-type="dialogue"]').first()
  await dialogue.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')

  // The new cue is the first cue after the dialogue we appended below. Use
  // document order rather than a global nth index, which is sensitive to the
  // rest of the fixture.
  const newCue = dialogue.locator('xpath=following::*[@data-block-type="character-cue"][1]')
  // The fresh cue auto-opens its character picker (see auto-edit), with the
  // search input focused for immediate typing.
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
  await expect(page.locator('.dl-entity-combobox-input')).toBeFocused()
  await page.locator('.dl-option-popup .dl-option-item').filter({ hasText: /^林萧$/ }).click()

  // Same character as the cue above (only a dialogue in between): hollywood
  // marks it (CONT'D), asian marks it （续）. The raw cue text stays 林萧.
  await expect(newCue.locator('.dl-cue-contd')).toHaveText("(CONT'D)")
  await page.getByRole('button', { name: '切换为亚洲格式' }).click()
  await expect(newCue.locator('.dl-cue-contd')).toHaveText('（续）')

  // The first cue of the document is never marked.
  await expect(
    page.locator('.dl-character-cue').first().locator('.dl-cue-contd'),
  ).toHaveCount(0)
})
test('Tab cycles formats even while the picker popup is open', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  // Blank action → Tab → cue with its picker auto-opened (focus in popup).
  await insertBlock(page, 'insertAction')
  await page
    .locator('p[data-block-type="action"]')
    .filter({ hasText: /^\s*$/ })
    .first()
    .click()
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()

  // Tab from inside the popup still cycles the format: cue → action, and the
  // popup unmounts with the node view swap.
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-option-popup')).toHaveCount(0)
  await expect(page.locator('[data-block-type="action"]').last()).toHaveText('')

  // The cycle continues: action → transition → sceneHeading, whose fresh
  // picker auto-opens again.
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-scene-heading')).toHaveCount(4)
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
})

test('Tab inside a manually opened popup cycles the clicked block, not the caret block', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')

  // Put the caret in the first dialogue…
  await page.locator('[data-block-type="dialogue"]').first().click()
  // …then click open 林萧's cue picker with the mouse.
  const firstCue = page.locator('.dl-character-cue').first()
  await firstCue.locator('.dl-heading-segment').click()
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()

  // Tab cycles THE CUE (not the dialogue holding the caret): it becomes an
  // action carrying the name text, and the dialogue is untouched.
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-option-popup')).toHaveCount(0)
  const blocks = page.locator('[data-block-type]')
  await expect(blocks.nth(2)).toHaveAttribute('data-block-type', 'action')
  await expect(blocks.nth(2)).toHaveText('林萧')
  await expect(blocks.nth(3)).toHaveAttribute('data-block-type', 'dialogue')
  await expect(blocks.nth(3)).toHaveText('我被跟踪了。')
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

  // Click the empty side of the cue line (right of the centered segment): the
  // caret lands at the cue end and typing appends to the raw text. The raw
  // caret stays transparent; the visible caret is the formatted layer's own.
  const area = firstCue.locator('.dl-cue-area')
  const box = await area.boundingBox()
  await area.click({ position: { x: box!.width - 8, y: box!.height / 2 } })
  await expect(firstCue.locator('.dl-structured-caret')).toBeVisible()
  const caretColor = await firstCue
    .locator('.dl-character-cue-content')
    .evaluate((el) => getComputedStyle(el).caretColor)
  expect(caretColor).toBe('rgba(0, 0, 0, 0)')
  await page.keyboard.type('X')
  await expect(firstCue.locator('.dl-character-cue-content')).toHaveText('林萧X')

  // Backspace with the caret inside the cue deletes the whole block in one go.
  await page.keyboard.press('Backspace')
  await expect(page.locator('.dl-character-cue')).toHaveCount(cueCount - 1)
})
