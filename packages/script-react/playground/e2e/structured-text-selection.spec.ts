import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { insertBlock } from './test-hooks.js'

/** Drag across an element from near its left edge to near its right edge. */
async function dragAcross(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded()
  const box = await target.boundingBox()
  expect(box).not.toBeNull()
  await page.mouse.move(box!.x + 3, box!.y + box!.height / 2)
  await page.mouse.down()
  await page.mouse.move(box!.x + box!.width - 3, box!.y + box!.height / 2, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(100)
}

async function selectionText(page: Page): Promise<string> {
  return page.evaluate(() => window.getSelection()?.toString() ?? '')
}

test('dragging the rendered scene heading selects the visible text, not the raw text', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')
  const heading = page.locator('[data-block-type="scene-heading"]').first()
  const formatted = heading.locator('.dl-scene-heading-formatted')
  const visible = (await formatted.innerText()).trim()
  expect(visible).not.toBe('')

  await dragAcross(page, formatted)

  // The rendered heading is 内. 旧货码头 - 夜; the transparent raw text starts
  // with 内景. A native browser drag used to pick the raw text (or collapse on
  // the caret), so assert the rendered text explicitly.
  expect(await selectionText(page)).toBe(visible)
  expect(visible).not.toContain('内景')
  const insideFormatted = await page.evaluate(() => {
    const selection = window.getSelection()
    const node = selection?.anchorNode
    return node instanceof Node && node.parentElement?.closest('.dl-scene-heading-formatted') !== null
  })
  expect(insideFormatted).toBe(true)
  await expect(heading).toHaveAttribute('data-text-selection', '')
  expect(
    await heading.locator('.dl-structured-caret').evaluate((el) => getComputedStyle(el).display),
  ).toBe('none')
})

test('copying a scene-heading selection copies the visible text', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?scenario=feature-film')
  const heading = page.locator('[data-block-type="scene-heading"]').first()
  const formatted = heading.locator('.dl-scene-heading-formatted')
  const visible = (await formatted.innerText()).trim()

  await dragAcross(page, formatted)
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+C' : 'Control+C')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(visible)
})

test('dragging a transition label selects the rendered label and still opens the picker on click', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')
  await insertBlock(page, 'insertTransition')
  const transition = page.locator('[data-block-type="transition"]').last()
  const formatted = transition.locator('.dl-transition-formatted')
  const visible = (await formatted.innerText()).trim()
  expect(visible).not.toBe('')

  await dragAcross(page, formatted)
  expect(await selectionText(page)).toBe(visible)
  await expect(transition).toHaveAttribute('data-text-selection', '')
  await expect(page.locator('.dl-option-popup')).toHaveCount(0)

  // A plain click is still a picker click: the selection ends and the picker
  // opens. (The press/click handlers distinguish a drag from a click.)
  await formatted.click()
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
  await expect(transition).toHaveAttribute('data-picker-open', '')
})

test('dragging a cue name selects it and a click still opens its picker', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const cue = page.locator('[data-block-type="character-cue"]').first()
  const formatted = cue.locator('.dl-cue-formatted')
  const visible = (await formatted.innerText()).trim()
  expect(visible).not.toBe('')

  await dragAcross(page, formatted)
  expect(await selectionText(page)).toBe(visible)
  await expect(cue).toHaveAttribute('data-text-selection', '')

  await formatted.click()
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
  await expect(cue).toHaveAttribute('data-picker-open', '')
})

test('dragging from a scene-heading tail selects characters back through the heading', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')
  const heading = page.locator('[data-block-type="scene-heading"]').first()
  const formatted = heading.locator('.dl-scene-heading-formatted')
  const tail = heading.locator('.dl-heading-tail')
  const visible = (await formatted.innerText()).trim()
  const tailBox = await tail.boundingBox()
  const formattedBox = await formatted.boundingBox()
  expect(tailBox).not.toBeNull()
  expect(formattedBox).not.toBeNull()

  // Start after the text (the tail) and drag left over the last character.
  await page.mouse.move(tailBox!.x + tailBox!.width - 2, tailBox!.y + tailBox!.height / 2)
  await page.mouse.down()
  await page.mouse.move(formattedBox!.x + formattedBox!.width - 12, formattedBox!.y + formattedBox!.height / 2, {
    steps: 10,
  })
  await page.mouse.up()
  expect(await selectionText(page)).toBe(visible.slice(-1))

  // The whole heading, from its tail back to its first character.
  await page.mouse.move(tailBox!.x + tailBox!.width - 2, tailBox!.y + tailBox!.height / 2)
  await page.mouse.down()
  await page.mouse.move(formattedBox!.x + 2, formattedBox!.y + formattedBox!.height / 2, { steps: 12 })
  await page.mouse.up()
  expect(await selectionText(page)).toBe(visible)
})

test('dragging from the empty side of a cue selects its rendered name', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const cue = page.locator('[data-block-type="character-cue"]').first()
  const formatted = cue.locator('.dl-cue-formatted')
  const area = cue.locator('.dl-cue-area')
  const visible = (await formatted.innerText()).trim()
  const areaBox = await area.boundingBox()
  const formattedBox = await formatted.boundingBox()
  expect(areaBox).not.toBeNull()
  expect(formattedBox).not.toBeNull()

  await page.mouse.move(areaBox!.x + areaBox!.width - 10, formattedBox!.y + formattedBox!.height / 2)
  await page.mouse.down()
  await page.mouse.move(formattedBox!.x + 2, formattedBox!.y + formattedBox!.height / 2, { steps: 12 })
  await page.mouse.up()
  expect(await selectionText(page)).toBe(visible)
})

test('dragging from a transition tail selects the previous block and the transition label', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?scenario=feature-film')
  // Put the caret at the end, then append a transition: the previous block is
  // the last dialogue, so the drag crosses a structured/ordinary boundary.
  await page.evaluate(() => {
    const editor = (window as unknown as { __dlGetEditor: () => Editor }).__dlGetEditor()
    editor.commands.focus('end')
  })
  await insertBlock(page, 'insertTransition')
  const transition = page.locator('[data-block-type="transition"]').last()
  const tail = transition.locator('.dl-transition-tail')
  await tail.scrollIntoViewIfNeeded()
  const formatted = transition.locator('.dl-transition-formatted')
  const label = (await formatted.innerText()).trim()
  const tailBox = await tail.boundingBox()
  const previous = await page.evaluate(() => {
    const blocks = Array.from(document.querySelectorAll<HTMLElement>('[data-block-type]'))
    const tr = Array.from(document.querySelectorAll<HTMLElement>('[data-block-type="transition"]')).at(-1)
    const prev = blocks[blocks.indexOf(tr as HTMLElement) - 1]
    const rect = prev.getBoundingClientRect()
    // Start the drag on the first visible character, not the block's box
    // edge: dialogue is centered, so the box edge is far from its text.
    const walker = document.createTreeWalker(prev, NodeFilter.SHOW_TEXT)
    let firstText: Text | null = null
    while (walker.nextNode()) {
      const node = walker.currentNode
      if (node instanceof Text && node.data.trim()) {
        firstText = node
        break
      }
    }
    let x = rect.x
    let y = rect.y + rect.height / 2
    if (firstText) {
      const range = document.createRange()
      range.setStart(firstText, 0)
      range.setEnd(firstText, 1)
      const charRect = range.getBoundingClientRect()
      x = charRect.left
      y = charRect.top + charRect.height / 2
    }
    return { text: prev.innerText.trim(), x, y }
  })
  expect(tailBox).not.toBeNull()
  expect(previous.text).not.toBe('')
  expect(label).not.toBe('')

  // End the drag at the previous block's first character.
  await page.mouse.move(tailBox!.x + tailBox!.width - 2, tailBox!.y + tailBox!.height / 2)
  await page.mouse.down()
  await page.mouse.move(previous.x + 1, previous.y, { steps: 15 })
  await page.mouse.up()

  // The DOM selection covers the editable previous block; the formatted
  // transition run is marked and highlighted separately because a Selection
  // cannot include it alongside editable content.
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString() ?? ''))
    .toContain(previous.text)
  await expect(formatted).toHaveAttribute('data-text-selected', '')
  expect(
    await formatted.evaluate((el) => getComputedStyle(el).backgroundColor),
  ).not.toBe('rgba(0, 0, 0, 0)')

  // Copying uses the visible text of the whole cross-block selection (the
  // native serialization would drop the formatted label and add raw breaks).
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+C' : 'Control+C')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    `${previous.text}\n${label}`,
  )
})
