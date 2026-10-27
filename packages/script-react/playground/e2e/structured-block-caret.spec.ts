import { expect, test } from '@playwright/test'
import { insertBlock } from './test-hooks.js'

test('scene heading aligns the virtual cursor with the visible text end', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const heading = page.locator('[data-block-type="scene-heading"]').first()
  await heading.locator('.dl-heading-tail').click()

  const rawCaretColor = await heading
    .locator('.dl-scene-heading-content')
    .evaluate((el) => getComputedStyle(el).caretColor)
  expect(rawCaretColor).toBe('rgba(0, 0, 0, 0)')

  const cursor = page.locator('.prosemirror-virtual-cursor')
  await expect(cursor).toHaveCount(1)
  const [cursorRight, formattedRight] = await Promise.all([
    cursor.evaluate((el) => el.getBoundingClientRect().right),
    heading.locator('.dl-scene-heading-formatted').evaluate((el) => el.getBoundingClientRect().right),
  ])
  expect(Math.abs(cursorRight - formattedRight)).toBeLessThanOrEqual(1)
})

test('cue and transition align the virtual cursor with visible content', async ({ page }) => {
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
    const cursor = page.locator('.prosemirror-virtual-cursor')
    await expect(cursor).toHaveCount(1)
    const [cursorRight, formattedRight] = await Promise.all([
      cursor.evaluate((el) => el.getBoundingClientRect().right),
      block.locator(item.formatted).evaluate((el) => el.getBoundingClientRect().right),
    ])
    expect(Math.abs(cursorRight - formattedRight)).toBeLessThanOrEqual(1)
  }
})

test('ordinary text uses the same custom caret style without a native caret', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const action = page.locator('[data-block-type="action"]').first()
  await action.click()

  expect(await page.locator('.ProseMirror').evaluate((el) => getComputedStyle(el).caretColor)).toBe(
    'rgba(0, 0, 0, 0)',
  )
  const caret = page.locator('.prosemirror-virtual-cursor')
  await expect(caret).toHaveCount(1)
  const style = await caret.evaluate((el) => {
    const computed = getComputedStyle(el)
    return {
      width: computed.width,
      height: computed.height,
      borderLeftWidth: computed.borderLeftWidth,
      animationDuration: computed.animationDuration,
      animationTimingFunction: computed.animationTimingFunction,
    }
  })
  expect(parseFloat(style.height)).toBeGreaterThan(0)
  expect(style.width).toBe('0px')
  expect(style.borderLeftWidth).toBe('1px')
  expect(style.animationDuration).toBe('1s')
  expect(style.animationTimingFunction).toBe('steps(1)')
})

test('custom caret does not change text layout', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const action = page.locator('[data-block-type="action"]').first()
  await action.click()
  const caret = page.locator('.prosemirror-virtual-cursor')
  await expect(caret).toHaveCount(1)

  const textRects = () =>
    action.evaluate((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      const rects: { left: number; width: number }[] = []
      let current = walker.nextNode()
      while (current) {
        const range = document.createRange()
        range.selectNodeContents(current)
        const rect = range.getBoundingClientRect()
        rects.push({ left: rect.left, width: rect.width })
        current = walker.nextNode()
      }
      return rects
    })

  const withCaret = await textRects()
  await caret.evaluate((el) => {
    el.style.display = 'none'
  })
  expect(await textRects()).toEqual(withCaret)
})

test('asian cue places the virtual cursor after the colon', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  await page.getByRole('button', { name: '切换为亚洲格式' }).click()
  const cue = page.locator('[data-block-type="character-cue"]').first()
  await expect(cue.locator('.dl-cue-colon')).toBeVisible()
  await cue.locator('.dl-cue-area').click({ position: { x: 80, y: 8 } })
  const cursor = page.locator('.prosemirror-virtual-cursor')
  await expect(cursor).toHaveCount(1)
  await expect.poll(async () => {
    const [cursorRight, formattedRight] = await Promise.all([
      cursor.evaluate((el) => el.getBoundingClientRect().right),
      cue.locator('.dl-cue-formatted').evaluate((el) => el.getBoundingClientRect().right),
    ])
    return Math.abs(cursorRight - formattedRight)
  }).toBeLessThanOrEqual(1)
})
