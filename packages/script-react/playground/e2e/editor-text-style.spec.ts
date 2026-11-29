import { expect, test } from '@playwright/test'
import { insertBlock } from './test-hooks.js'

// The `editorStyle` prop lands as --dl-* variables on the editor root (unit
// covered); here the stylesheet's var() consumption is verified end-to-end by
// setting the same variables on an ancestor, the other supported entry point.
test('block text style follows the --dl-* variables', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const action = page.locator('[data-block-type="action"]').first()
  await action.waitFor()

  const before = await action.evaluate((el) => {
    const style = getComputedStyle(el)
    return { fontSize: style.fontSize, color: style.color }
  })
  expect(before.fontSize).toBe('16px')

  await page.addStyleTag({
    content:
      '.dl-script-editor { --dl-font-size: 22px; --dl-text-color: rgb(1, 2, 3); ' +
      '--dl-placeholder-color: rgb(4, 5, 6); }',
  })

  const after = await action.evaluate((el) => {
    const style = getComputedStyle(el)
    return { fontSize: style.fontSize, color: style.color }
  })
  expect(after.fontSize).toBe('22px')
  expect(after.color).toBe('rgb(1, 2, 3)')

  // The placeholder color variable reaches the empty-block hint pseudo-element.
  await insertBlock(page, 'insertAction')
  const empty = page.locator('[data-block-type="action"]').last().locator('..')
  await expect(empty).toHaveClass(/dl-block-empty/)
  const hintColor = await empty.evaluate(
    (el) => getComputedStyle(el, '::before').color,
  )
  expect(hintColor).toBe('rgb(4, 5, 6)')
})
