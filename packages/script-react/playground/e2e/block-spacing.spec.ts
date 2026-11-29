import { expect, test } from '@playwright/test'

test('ordinary blocks share the vertical margins of the current layout', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  const blocks = page.locator('[data-block-type]:not([data-block-type="scene-heading"])')
  await expect(blocks.first()).toBeVisible()
  for (const [format, margin] of [['hollywood', '1px'], ['asian', '0px']] as const) {
    if (format === 'asian') {
      await page.getByRole('button', { name: '切换为亚洲格式' }).click()
      await expect(page.getByTestId('dl-script-editor')).toHaveClass(/dl-format-asian/)
    }
    const margins = await blocks.evaluateAll((elements) =>
      elements.map((element) => {
        const { marginTop, marginBottom } = getComputedStyle(element)
        return { type: element.getAttribute('data-block-type'), marginTop, marginBottom }
      }),
    )
    for (const { type, marginTop, marginBottom } of margins) {
      expect({ marginTop, marginBottom }, `${format} ${type}`).toEqual({
        marginTop: margin,
        marginBottom: margin,
      })
    }
  }
})

for (const [format, opening, closing] of [['hollywood', '(', ')'], ['asian', '（', '）']] as const) {
  test(`an empty ${format} parenthetical wraps its hint in a single pair of brackets`, async ({ page }) => {
    await page.goto('/?scenario=feature-film')
    if (format === 'asian') {
      await page.getByRole('button', { name: '切换为亚洲格式' }).click()
      await expect(page.getByTestId('dl-script-editor')).toHaveClass(/dl-format-asian/)
    }

    const paren = page.locator('[data-block-type="parenthetical"]').first()
    const wrapper = paren.locator('..')
    await expect(paren).toHaveText('低声')
    await paren.click({ clickCount: 3 })
    await page.keyboard.press('Backspace')
    await expect(paren).toHaveText('')
    await expect(wrapper).toHaveClass(/dl-block-empty/)
    expect(await wrapper.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThan(40)

    const hint = () => wrapper.evaluate((element) => {
      const style = getComputedStyle(element, '::before')
      return { content: style.content, visibility: style.visibility }
    })
    const brackets = () => paren.evaluate((element) => {
      const before = getComputedStyle(element, '::before')
      const after = getComputedStyle(element, '::after')
      return [before, after].map(({ content, visibility }) => ({ content, visibility }))
    })
    expect(await hint()).toEqual({
      content: `"${opening}补一句语气，按 Tab 可以切换格式${closing}"`,
      visibility: 'visible',
    })
    expect((await brackets()).map(({ visibility }) => visibility)).toEqual(['hidden', 'hidden'])

    await page.locator('h1').click()
    expect((await hint()).visibility).toBe('hidden')
    expect(await brackets()).toEqual([
      { content: `"${opening}"`, visibility: 'visible' },
      { content: `"${closing}"`, visibility: 'visible' },
    ])

    await paren.click()
    await page.keyboard.type('耳语')
    await expect(paren).toHaveText('耳语')
    await expect(wrapper).not.toHaveClass(/dl-block-empty/)
    expect((await brackets()).map(({ visibility }) => visibility)).toEqual(['visible', 'visible'])
  })
}
