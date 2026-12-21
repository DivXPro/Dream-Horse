import { expect, test } from '@playwright/test'
import type { Locator } from '@playwright/test'
import { insertBlock } from './test-hooks.js'

const placeholderContent = (block: Locator) =>
  block.evaluate((el) => getComputedStyle(el, '::before').content)

test('empty prose blocks render a placeholder that typing clears', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  // Command-inserted blocks start empty and show their gray hint text.
  await insertBlock(page, 'insertAction')
  const action = page.locator('[data-block-type="action"]').last()
  const actionWrapper = action.locator('..')
  await expect(actionWrapper).toHaveClass(/dl-block-empty/)
  expect(await placeholderContent(actionWrapper)).toBe('"写点画面，按 Tab 可以切换格式"')

  await insertBlock(page, 'insertSubtitle')
  const subtitle = page.locator('[data-block-type="subtitle"]').last()
  const subtitleWrapper = subtitle.locator('..')
  await expect(subtitleWrapper).toHaveClass(/dl-block-empty/)
  expect(await placeholderContent(subtitleWrapper)).toBe('"写下屏幕上的字，按 Tab 可以切换格式"')

  // Typing into the block drops the placeholder (the doc holds real text now).
  await subtitle.click()
  await page.keyboard.type('三年后。')
  await expect(subtitleWrapper).not.toHaveClass(/dl-block-empty/)
  await expect(subtitle).toHaveText('三年后。')
})

test('placeholder follows focus and stays close to the paper color in both themes', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')
  await insertBlock(page, 'insertAction')
  await insertBlock(page, 'insertSubtitle')

  const action = page.locator('[data-block-type="action"]').last()
  const subtitle = page.locator('[data-block-type="subtitle"]').last()
  const subtitleWrapper = subtitle.locator('..')
  await expect(action.locator('..')).not.toHaveClass(/dl-block-empty/)
  await expect(subtitleWrapper).toHaveClass(/dl-block-empty/)

  const placeholderStyle = () =>
    subtitleWrapper.evaluate((el) => {
      const style = getComputedStyle(el, '::before')
      return { visibility: style.visibility, color: style.color }
    })
  await subtitle.click()
  expect(await placeholderStyle()).toEqual({
    visibility: 'visible',
    color: 'color(srgb 0.721569 0.725098 0.718431)',
  })

  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
  expect((await placeholderStyle()).visibility).toBe('hidden')

  await subtitle.click()
  expect((await placeholderStyle()).visibility).toBe('visible')

  await page.evaluate(() => document.documentElement.classList.add('dark'))
  expect((await placeholderStyle()).color).toBe('color(srgb 0.374902 0.374902 0.372549)')
})

test('asian action/dialogue placeholders start after their line-start markers', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')
  await page.getByRole('button', { name: '切换为亚洲格式' }).click()
  await insertBlock(page, 'insertAction')

  for (const type of ['action', 'dialogue'] as const) {
    // Inserting into the focused empty block converts it in place (the
    // screenplay Tab-cycle behaviour), so this covers both marker types on
    // one block without leaving a second empty block behind.
    if (type === 'dialogue') await insertBlock(page, 'insertDialogue')
    const block = page.locator(`[data-block-type="${type}"]`).last()
    await block.click()
    // The placeholder decoration lands on the flow-root wrapper, not the
    // inner block element.
    await expect(block.locator('..')).toHaveClass(/dl-block-empty/)

    const layout = await block.evaluate((el) => {
      const wrapper = el.parentElement
      if (!wrapper) throw new Error('missing block wrapper')
      const marker = getComputedStyle(el, '::before')
      const placeholder = getComputedStyle(wrapper, '::before')
      const blockRect = el.getBoundingClientRect()
      const wrapperRect = wrapper.getBoundingClientRect()
      const markerRight = parseFloat(marker.left) + parseFloat(marker.width)
      const placeholderLeft =
        wrapperRect.left - blockRect.left + parseFloat(placeholder.marginLeft)
      return {
        // The hint must start where the block's real text starts…
        paddingLeft: parseFloat(getComputedStyle(el).paddingLeft),
        // …and must not cover the decorative marker in the gutter.
        markerRight,
        placeholderLeft,
      }
    })

    expect(layout.placeholderLeft).toBeCloseTo(layout.paddingLeft, 0)
    expect(layout.placeholderLeft).toBeGreaterThan(layout.markerRight)
  }
})
