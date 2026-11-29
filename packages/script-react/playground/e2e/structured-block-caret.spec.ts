import { expect, test } from '@playwright/test'
import type { Editor } from '@tiptap/core'
import type { Locator, Page } from '@playwright/test'
import { insertBlock } from './test-hooks.js'

/**
 * Rect of the visually last text fragment inside `root`: the caret must sit on
 * that line, after that fragment, even when the raw (transparent) text wraps
 * differently from the formatted overlay.
 */
async function visibleTextEnd(root: Locator) {
  return root.evaluate((el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let best: DOMRect | null = null
    let node: Node | null
    while ((node = walker.nextNode())) {
      if (!node.textContent?.trim()) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const rect of range.getClientRects()) {
        if (
          !best ||
          rect.bottom > best.bottom + 0.5 ||
          (Math.abs(rect.bottom - best.bottom) <= 0.5 && rect.right > best.right)
        ) {
          best = rect
        }
      }
    }
    return best
      ? { top: best.top, bottom: best.bottom, left: best.left, right: best.right }
      : null
  })
}

/** The scene heading's end position inside the current editor document. */
async function firstSceneHeadingEnd(page: Page) {
  return page.evaluate(() => {
    const editor = (window as unknown as { __dlGetEditor: () => Editor }).__dlGetEditor()
    const { selection, doc } = editor.state
    let end = -1
    doc.descendants((node, pos) => {
      if (end !== -1) return false
      if (node.type.name === 'sceneHeading') {
        end = pos + node.nodeSize - 1
        return false
      }
      return true
    })
    return { empty: selection.empty, from: selection.from, end }
  })
}

test('scene heading caret sits at the visible text end, not on the wrapped raw line', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')
  const heading = page.locator('[data-block-type="scene-heading"]').first()
  await heading.locator('.dl-heading-tail').click()

  const rawCaretColor = await heading
    .locator('.dl-scene-heading-content')
    .evaluate((el) => getComputedStyle(el).caretColor)
  expect(rawCaretColor).toBe('rgba(0, 0, 0, 0)')

  const caret = heading.locator('.dl-structured-caret')
  await expect(caret).toBeVisible()
  await expect(page.locator('.prosemirror-virtual-cursor')).toBeHidden()

  const [caretBox, end] = await Promise.all([
    caret.boundingBox(),
    visibleTextEnd(heading.locator('.dl-scene-heading-formatted')),
  ])
  expect(caretBox).not.toBeNull()
  expect(end).not.toBeNull()
  // Horizontal: immediately after the rendered text.
  expect(Math.abs(caretBox!.x + caretBox!.width - end!.right)).toBeLessThanOrEqual(1)
  // Vertical: on the visible text line (the raw text's last wrapped line can
  // be one line lower).
  expect(Math.abs(caretBox!.y - end!.top)).toBeLessThanOrEqual(1)
})

test('a wrapped scene heading keeps the caret on the last rendered line', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  await page.evaluate(() => {
    const editor = (window as unknown as { __dlGetEditor: () => Editor }).__dlGetEditor()
    const { state } = editor
    let pos = -1
    state.doc.descendants((node, nodePos) => {
      if (pos !== -1) return false
      if (node.type.name === 'sceneHeading') {
        pos = nodePos
        return false
      }
      return true
    })
    const node = state.doc.nodeAt(pos)
    editor.view.dispatch(
      state.tr.insertText(
        '内景. 一个非常非常长的旧货码头仓库名称以及更多更多的地点描述文字还有继续加上去的更多更多内容用于测试换行效果 - 黄昏',
        pos + 1,
        pos + node.nodeSize - 1,
      ),
    )
  })
  await page.waitForTimeout(100)

  const heading = page.locator('[data-block-type="scene-heading"]').first()
  const formatted = heading.locator('.dl-scene-heading-formatted')
  const area = heading.locator('.dl-scene-heading-area')
  const [areaBox, formattedBox] = await Promise.all([
    area.boundingBox(),
    formatted.boundingBox(),
  ])
  expect(areaBox).not.toBeNull()
  expect(formattedBox).not.toBeNull()
  // The rendered heading must really wrap; otherwise this test proves nothing.
  expect(formattedBox!.height).toBeGreaterThan(40)
  // Click the empty right end of the LAST rendered line (the last line is
  // short, so this point is the area itself — not a segment button).
  await area.click({
    position: {
      x: areaBox!.width - 24,
      y: formattedBox!.y - areaBox!.y + formattedBox!.height - 12,
    },
  })

  const caret = heading.locator('.dl-structured-caret')
  await expect(caret).toBeVisible()
  const [caretBox, end] = await Promise.all([caret.boundingBox(), visibleTextEnd(formatted)])
  expect(caretBox).not.toBeNull()
  expect(end).not.toBeNull()
  // On the LAST line, not the first/middle wrapped line.
  expect(caretBox!.y).toBeGreaterThan(formattedBox!.y + formattedBox!.height / 2)
  expect(Math.abs(caretBox!.y - end!.top)).toBeLessThanOrEqual(1)
  expect(Math.abs(caretBox!.x + caretBox!.width - end!.right)).toBeLessThanOrEqual(1)
})

test('clicking the empty heading line after the text places the caret at the tail', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')
  const heading = page.locator('[data-block-type="scene-heading"]').first()
  const area = heading.locator('.dl-scene-heading-area')
  const box = await area.boundingBox()
  expect(box).not.toBeNull()
  // Far right of the line — well past both the rendered text and the 3rem
  // tail hit zone.
  await area.click({ position: { x: box!.width - 24, y: box!.height / 2 } })

  await expect(heading.locator('.dl-structured-caret')).toBeVisible()
  const selection = await firstSceneHeadingEnd(page)
  expect(selection.empty).toBe(true)
  expect(selection.from).toBe(selection.end)
})

test('cue and transition place their caret at the visible content end', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const cases = [
    {
      command: 'insertCharacterCue',
      type: 'character-cue',
      content: '.dl-character-cue-content',
      formatted: '.dl-cue-formatted',
      area: '.dl-cue-area',
    },
    {
      command: 'insertTransition',
      type: 'transition',
      content: '.dl-transition-content',
      formatted: '.dl-transition-formatted',
      area: '.dl-transition-area',
    },
  ] as const

  for (const item of cases) {
    await insertBlock(page, item.command)
    const block = page.locator(`[data-block-type="${item.type}"]`).last()
    const area = block.locator(item.area)
    const box = await area.boundingBox()
    expect(box).not.toBeNull()
    // Click the empty side of the line, not the segment (which opens a picker).
    await area.click({ position: { x: 8, y: box!.height / 2 } })

    expect(
      await block.locator(item.content).evaluate((el) => getComputedStyle(el).caretColor),
    ).toBe('rgba(0, 0, 0, 0)')

    const caret = block.locator('.dl-structured-caret')
    await expect(caret).toBeVisible()
    await expect(page.locator('.prosemirror-virtual-cursor')).toBeHidden()

    const [caretBox, formattedBox, end] = await Promise.all([
      caret.boundingBox(),
      block.locator(item.formatted).boundingBox(),
      visibleTextEnd(block.locator(item.formatted)),
    ])
    expect(caretBox).not.toBeNull()
    expect(formattedBox).not.toBeNull()
    expect(end).not.toBeNull()
    // Horizontal: immediately after the last rendered inline box, including a
    // placeholder chip's padding (the visible end of the line).
    expect(Math.abs(caretBox!.x + caretBox!.width - (formattedBox!.x + formattedBox!.width)))
      .toBeLessThanOrEqual(1)
    expect(Math.abs(caretBox!.y - end!.top)).toBeLessThanOrEqual(1)
  }
})

test('clicking after a right-aligned transition label places the caret at its tail', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')
  await insertBlock(page, 'insertTransition')
  const transition = page.locator('[data-block-type="transition"]').last()
  const formatted = transition.locator('.dl-transition-formatted')
  await expect(formatted).toBeVisible()
  await transition.locator('.dl-transition-tail').scrollIntoViewIfNeeded()
  const box = await formatted.boundingBox()
  expect(box).not.toBeNull()
  // The label is right-aligned, so the caret tail lives past the text in the
  // page margin. Click just after the label, not on its button.
  await page.mouse.click(box!.x + box!.width + 10, box!.y + box!.height / 2)

  await expect(transition.locator('.dl-structured-caret')).toBeVisible()
  await expect(page.locator('.dl-option-popup')).toHaveCount(0)
  const selection = await page.evaluate(() => {
    const editor = (window as unknown as { __dlGetEditor: () => Editor }).__dlGetEditor()
    const { selection, doc } = editor.state
    let end = -1
    doc.descendants((node, pos) => {
      if (end !== -1) return false
      if (node.type.name === 'transition') {
        end = pos + node.nodeSize - 1
        return false
      }
      return true
    })
    return { empty: selection.empty, from: selection.from, end }
  })
  expect(selection.empty).toBe(true)
  expect(selection.from).toBe(selection.end)
})

test('ordinary text uses the same custom caret style without a native caret', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const action = page.locator('[data-block-type="action"]').first()
  await action.click()

  expect(await page.locator('.ProseMirror').evaluate((el) => getComputedStyle(el).caretColor)).toBe(
    'rgba(0, 0, 0, 0)',
  )
  const caret = page.locator('.prosemirror-virtual-cursor')
  await expect(caret).toBeVisible()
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
  await expect(caret).toBeVisible()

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

test('asian cue places the structured caret after the colon', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  await page.getByRole('button', { name: '切换为亚洲格式' }).click()
  const cue = page.locator('[data-block-type="character-cue"]').first()
  await expect(cue.locator('.dl-cue-colon')).toBeVisible()
  await cue.locator('.dl-cue-area').click({ position: { x: 80, y: 8 } })

  const caret = cue.locator('.dl-structured-caret')
  await expect(caret).toBeVisible()
  await expect(page.locator('.prosemirror-virtual-cursor')).toBeHidden()
  await expect.poll(async () => {
    const [caretBox, formattedBox] = await Promise.all([
      caret.boundingBox(),
      cue.locator('.dl-cue-formatted').boundingBox(),
    ])
    if (!caretBox || !formattedBox) return Number.POSITIVE_INFINITY
    return Math.abs(caretBox.x + caretBox.width - (formattedBox.x + formattedBox.width))
  }).toBeLessThanOrEqual(1)
})
