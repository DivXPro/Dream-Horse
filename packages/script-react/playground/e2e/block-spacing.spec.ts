import { expect, test } from '@playwright/test'

test('all block types share uniform vertical margins', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  const margins = await page.locator('[data-block-type]').evaluateAll((els) =>
    els.map((el) => {
      const style = getComputedStyle(el)
      return {
        type: el.getAttribute('data-block-type'),
        marginTop: style.marginTop,
        marginBottom: style.marginBottom,
      }
    }),
  )
  for (const { type, marginTop, marginBottom } of margins) {
    // The scene heading is the one intentional exception (section spacing).
    if (type === 'scene-heading') continue
    expect({ type, marginTop, marginBottom }).toEqual({
      type,
      marginTop: '0px',
      marginBottom: '0px',
    })
  }
})

test('an empty parenthetical renders （）on a single line and stays editable', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')

  const paren = page.locator('[data-block-type="parenthetical"]').first()
  await expect(paren).toHaveText('低声')

  // Clear the block: triple-click selects the paragraph text, Backspace
  // empties it (the block keeps its parenthetical type).
  await paren.click({ clickCount: 3 })
  await page.keyboard.press('Backspace')
  await expect(paren).toHaveText('')

  // One text line tall (line-height 1.8 × 16px), not two.
  const height = await paren.evaluate((el) => el.getBoundingClientRect().height)
  expect(height).toBeLessThan(40)

  // The brackets hug the gray hint text: （括注 merged into the opening
  // pseudo-element, closing bracket from the format rule.
  const pseudo = (p: string) => paren.evaluate((el, ps) => getComputedStyle(el, ps).content, p)
  expect(await pseudo('::before')).toBe('"(括注"')
  expect(await pseudo('::after')).toBe('")"')

  // Still editable: typing lands inside the brackets.
  await paren.click()
  await page.keyboard.type('耳语')
  await expect(paren).toHaveText('耳语')
})
