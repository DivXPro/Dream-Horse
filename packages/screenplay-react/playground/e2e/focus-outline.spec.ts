import { expect, test } from '@playwright/test'

test('the editor surface shows no focus outline ring when clicked', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  // A real click focuses the contenteditable and triggers the browser's
  // default :focus-visible outline — the shared stylesheet must suppress it.
  await page.locator('p[data-block-type="action"]').first().click()
  const pm = page.locator('.dl-editor-pane .ProseMirror').first()
  await expect(pm).toHaveClass(/ProseMirror-focused/)

  const outlineStyle = await pm.evaluate((el) => getComputedStyle(el).outlineStyle)
  expect(outlineStyle).toBe('none')
})
