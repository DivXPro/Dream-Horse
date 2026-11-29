import { expect, test } from '@playwright/test'

test('Enter in a scene heading appends an action block instead of splitting', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')

  const headings = page.locator('.dl-scene-heading')
  await expect(headings).toHaveCount(3)

  // Caret at the end of the first heading's raw text, then Enter.
  await headings.first().locator('.dl-heading-tail').click()
  await page.keyboard.press('Enter')

  // No new heading appears (still 3 scenes in the outline)…
  await expect(headings).toHaveCount(3)
  // …and the block after the first heading is a fresh empty action.
  const blocks = page.locator('[data-block-type]')
  await expect(blocks.nth(1)).toHaveAttribute('data-block-type', 'action')
  await expect(blocks.nth(1)).toHaveText('')
  // The original heading text is untouched.
  await expect(headings.first().locator('.dl-scene-heading-formatted')).toHaveText(
    '内. 旧货码头 - 夜',
  )

  // Typing lands in the new action block.
  await page.keyboard.type('新动作')
  await expect(blocks.nth(1)).toHaveText('新动作')
})

test('Enter in a dialogue appends a blank character cue', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  const dialogue = page.locator('[data-block-type="dialogue"]').first()
  await dialogue.evaluate((element) => {
    const { editor } = element.closest('.tiptap') as HTMLElement & { editor: import('@tiptap/core').Editor }
    editor.view.focus()
    editor.commands.setTextSelection(editor.view.posAtDOM(element, 0))
  })
  await page.keyboard.press('Enter')

  const nextBlock = dialogue.locator('xpath=../following-sibling::*[1]/*')
  await expect(nextBlock).toHaveAttribute('data-block-type', 'character-cue')
  await expect(page.locator('.dl-entity-combobox-input')).toBeFocused()
})
