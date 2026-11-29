import { expect, test } from '@playwright/test'
import type { Locator } from '@playwright/test'
import { insertBlock } from './test-hooks.js'

const blockStyle = (locator: Locator) =>
  locator.first().evaluate((el) => {
    const style = getComputedStyle(el)
    return {
      paddingLeft: style.paddingLeft,
      paddingRight: style.paddingRight,
      textAlign: style.textAlign,
      fontWeight: style.fontWeight,
    }
  })

// The column widths follow the laper.ai measurements recorded in
// docs/superpowers/specs/2026-08-07-script-format-styles-design.md.
test('hollywood format narrows the speech group into centered columns', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  const action = await blockStyle(page.locator('[data-block-type="action"]'))
  expect(action.paddingLeft).toBe('0px')

  const cue = await blockStyle(page.locator('[data-block-type="character-cue"]'))
  expect(cue).toMatchObject({
    paddingLeft: '174px',
    paddingRight: '164px',
    textAlign: 'center',
  })

  const parenthetical = await blockStyle(page.locator('[data-block-type="parenthetical"]'))
  expect(parenthetical).toMatchObject({
    paddingLeft: '90px',
    paddingRight: '90px',
    textAlign: 'center',
  })
  // Hollywood wraps the parenthetical text in half-width brackets
  // (decorative pseudo-elements; the document stores the bare text).
  const parenOf = (pseudo: string) =>
    page
      .locator('[data-block-type="parenthetical"]')
      .first()
      .evaluate((el, p) => getComputedStyle(el, p).content, pseudo)
  expect(await parenOf('::before')).toBe('"("')
  expect(await parenOf('::after')).toBe('")"')

  const dialogue = await blockStyle(page.locator('[data-block-type="dialogue"]'))
  expect(dialogue).toMatchObject({
    paddingLeft: '90px',
    paddingRight: '90px',
    textAlign: 'center',
  })

  // No line-start markers in hollywood.
  const before = await page
    .locator('[data-block-type="action"]')
    .first()
    .evaluate((el) => getComputedStyle(el, '::before').content)
  expect(before).toBe('none')
})

test('asian format indents action/dialogue by 2em and bolds the left-aligned cue', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')
  await page.getByRole('button', { name: '切换为亚洲格式' }).click()

  // 2em at the 16px editor font size.
  const action = await blockStyle(page.locator('[data-block-type="action"]'))
  expect(action.paddingLeft).toBe('32px')
  const dialogue = await blockStyle(page.locator('[data-block-type="dialogue"]'))
  expect(dialogue.paddingLeft).toBe('32px')

  const cue = await blockStyle(page.locator('[data-block-type="character-cue"]'))
  expect(cue).toMatchObject({ paddingLeft: '0px', textAlign: 'left', fontWeight: '700' })
  // The asian colon is code-appended and visible in this format.
  await expect(page.locator('.dl-cue-colon').first()).toBeVisible()

  const parenthetical = await blockStyle(page.locator('[data-block-type="parenthetical"]'))
  expect(parenthetical).toMatchObject({ paddingLeft: '0px', textAlign: 'left' })
  // Asian wraps the parenthetical text in full-width brackets.
  const parenOf = (pseudo: string) =>
    page
      .locator('[data-block-type="parenthetical"]')
      .first()
      .evaluate((el, p) => getComputedStyle(el, p).content, pseudo)
  expect(await parenOf('::before')).toBe('"（"')
  expect(await parenOf('::after')).toBe('"）"')

  // Asian line-start markers (laper.ai): a hollow triangle on action blocks,
  // an elbow line on dialogue blocks, both in the 2em indent gutter.
  const markerOf = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => {
        const before = getComputedStyle(el, '::before')
        return {
          backgroundImage: before.backgroundImage,
          left: before.left,
          width: before.width,
        }
      })
  const actionMarker = await markerOf('[data-block-type="action"]')
  expect(actionMarker.backgroundImage).toContain('data:image/svg')
  expect(actionMarker).toMatchObject({ left: '12px', width: '12px' })
  const dialogueMarker = await markerOf('[data-block-type="dialogue"]')
  expect(dialogueMarker.backgroundImage).toContain('data:image/svg')
  expect(dialogueMarker).toMatchObject({ left: '15.5px', width: '10px' })
})

test('subtitle blocks are bold and centered (laper.ai typography)', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  await insertBlock(page, 'insertSubtitle')
  const subtitle = page.locator('[data-block-type="subtitle"]').last()
  await subtitle.click()
  await page.keyboard.type('三年后')

  const style = await subtitle.evaluate((el) => {
    const s = getComputedStyle(el)
    return { fontWeight: s.fontWeight, textAlign: s.textAlign }
  })
  expect(style).toEqual({ fontWeight: '700', textAlign: 'center' })

  // Asian format keeps the same subtitle typography.
  await page.getByRole('button', { name: '切换为亚洲格式' }).click()
  const asianStyle = await subtitle.evaluate((el) => {
    const s = getComputedStyle(el)
    return { fontWeight: s.fontWeight, textAlign: s.textAlign }
  })
  expect(asianStyle).toEqual({ fontWeight: '700', textAlign: 'center' })
})

test('notes render in a 60%-alpha body color (laper.ai typography)', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const action = page.locator('[data-block-type="action"]').first()
  const text = await action.innerText()
  await action.hover()
  const grip = page.getByTestId('dl-block-drag-handle')
  await expect(grip).toHaveAttribute('data-visible', 'true')
  await grip.click()
  const panel = page.getByTestId('dl-format-panel')
  await panel.getByRole('menuitemradio', { name: '旁注' }).click()

  const note = page.locator('[data-block-type="note"]').first()
  await expect(note).toBeVisible()
  await expect(note).toHaveText(text)
  await expect(note).toHaveCSS('color', 'rgba(23, 26, 25, 0.6)')
})
