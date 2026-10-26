import { expect, test } from '@playwright/test'
import { insertBlock } from './test-hooks.js'

test('scene heading shows one native-style caret at the visible text end', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const heading = page.locator('[data-block-type="scene-heading"]').first()
  await heading.locator('.dl-heading-tail').click()

  const rawCaretColor = await heading
    .locator('.dl-scene-heading-content')
    .evaluate((el) => getComputedStyle(el).caretColor)
  expect(rawCaretColor).toBe('rgba(0, 0, 0, 0)')

  const caretStyle = await heading.locator('.dl-heading-tail').evaluate((el) => {
    const style = getComputedStyle(el, '::after')
    return {
      content: style.content,
      animationDuration: style.animationDuration,
      animationTimingFunction: style.animationTimingFunction,
    }
  })
  expect(caretStyle).toEqual({
    content: '""',
    animationDuration: '1s',
    animationTimingFunction: 'steps(1)',
  })
})

test('cue and transition use the same single-caret presentation', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const cases = [
    {
      command: 'insertCharacterCue',
      type: 'character-cue',
      content: '.dl-character-cue-content',
      formatted: '.dl-cue-formatted',
    },
    {
      command: 'insertTransition',
      type: 'transition',
      content: '.dl-transition-content',
      formatted: '.dl-transition-formatted',
    },
  ] as const

  for (const item of cases) {
    await insertBlock(page, item.command)
    const block = page.locator(`[data-block-type="${item.type}"]`).last()
    await block.locator(item.formatted).click({ position: { x: 8, y: 8 } })
    expect(
      await block.locator(item.content).evaluate((el) => getComputedStyle(el).caretColor),
    ).toBe('rgba(0, 0, 0, 0)')
    const caretStyle = await block.locator(item.formatted).evaluate((el) => {
      const style = getComputedStyle(el, '::after')
      return {
        content: style.content,
        animationDuration: style.animationDuration,
        animationTimingFunction: style.animationTimingFunction,
      }
    })
    expect(caretStyle).toEqual({
      content: '""',
      animationDuration: '1s',
      animationTimingFunction: 'steps(1)',
    })
  }
})
