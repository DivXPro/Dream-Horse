import { expect, test } from '@playwright/test'
import type { JSHandle, Locator, Page } from '@playwright/test'
import type { Editor } from '@tiptap/core'

/** Hover a block so the drag handle positions itself over it. */
async function revealHandle(page: Page, block: Locator): Promise<Locator> {
  await block.hover()
  const handle = page.getByTestId('dl-block-drag-handle')
  await expect(handle).toHaveAttribute('data-visible', 'true')
  return handle
}

/** Run an HTML5 drag from the handle to a point inside `target`. */
async function dragTo(
  page: Page,
  handle: Locator,
  target: Locator,
  where: 'top' | 'bottom',
) {
  const box = await target.boundingBox()
  if (!box) throw new Error('target block has no box')
  const clientX = box.x + box.width / 2
  const clientY = where === 'top' ? box.y + 2 : box.y + box.height - 2
  const dataTransfer: JSHandle<DataTransfer> = await page.evaluateHandle(
    () => new DataTransfer(),
  )
  await handle.dispatchEvent('dragstart', { dataTransfer })
  await target.dispatchEvent('dragover', { dataTransfer, clientX, clientY })
  await target.dispatchEvent('drop', { dataTransfer, clientX, clientY })
  await handle.dispatchEvent('dragend', { dataTransfer })
}

test('drag handle appears on block hover and drags a scene below the next one', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')

  const headings = page.locator('.dl-scene-heading')
  await expect(headings).toHaveCount(3)
  await expect(headings.nth(0).locator('.dl-scene-heading-formatted')).toHaveText(
    '内. 旧货码头 - 夜',
  )
  await expect(headings.nth(1).locator('.dl-scene-heading-formatted')).toHaveText(
    '外. 茶馆后门 - 日',
  )

  // Hovering the first scene reveals the handle in the left gutter.
  const handle = await revealHandle(page, headings.nth(0))
  const handleBox = await handle.boundingBox()
  const blockBox = await headings.nth(0).boundingBox()
  expect(handleBox).not.toBeNull()
  expect(blockBox).not.toBeNull()
  // The handle sits left of the block, aligned with its first line.
  expect(handleBox!.x + handleBox!.width).toBeLessThanOrEqual(blockBox!.x + 4)
  expect(Math.abs(handleBox!.y - blockBox!.y)).toBeLessThan(12)

  // Drag scene 1 below scene 2: during the drag the source dims and the
  // insertion line shows under scene 2.
  const box = await headings.nth(1).boundingBox()
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
  await handle.dispatchEvent('dragstart', { dataTransfer })
  // The source block is dimmed by a white veil positioned over it.
  const shade = page.getByTestId('dl-block-drag-shade')
  await expect(shade).toBeVisible()
  const shadeBox = await shade.boundingBox()
  const srcBox = await headings.nth(0).boundingBox()
  expect(Math.abs(shadeBox!.y - srcBox!.y)).toBeLessThan(4)
  // The source block is marked by a white veil with a gray border, not just
  // dimmed — the text underneath reads as faded gray.
  const shadeBg = await shade.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(shadeBg).toContain('255, 255, 255')
  const shadeBorder = await shade.evaluate((el) => getComputedStyle(el).borderTopColor)
  expect(shadeBorder).toBe('rgb(216, 221, 217)')
  await headings.nth(1).dispatchEvent('dragover', {
    dataTransfer,
    clientX: box!.x + box!.width / 2,
    clientY: box!.y + box!.height - 2,
  })
  await expect(page.getByTestId('dl-block-drop-line')).toBeVisible()
  await headings.nth(1).dispatchEvent('drop', {
    dataTransfer,
    clientX: box!.x + box!.width / 2,
    clientY: box!.y + box!.height - 2,
  })
  await handle.dispatchEvent('dragend', { dataTransfer })

  // Order swapped: 茶馆后门 is now scene 1, 旧货码头 scene 2 — and the outline
  // renumbers accordingly.
  await expect(headings.nth(0).locator('.dl-scene-heading-formatted')).toHaveText(
    '外. 茶馆后门 - 日',
  )
  await expect(headings.nth(1).locator('.dl-scene-heading-formatted')).toHaveText(
    '内. 旧货码头 - 夜',
  )
  await expect(headings).toHaveCount(3)
  // The drag payload must never leak into the document text (ProseMirror's
  // own drop listener would insert text/plain otherwise).
  await expect(headings.nth(0).locator('.dl-scene-heading-content')).toHaveText(
    '外景. 茶馆后门 - 日',
  )
})

test('dropping a block back onto itself does nothing', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  const headings = page.locator('.dl-scene-heading')
  await expect(headings).toHaveCount(3)
  const before = await headings
    .locator('.dl-scene-heading-formatted')
    .allTextContents()

  const handle = await revealHandle(page, headings.nth(0))
  // Drag over the source block's own bottom half, then drop: no-op.
  await dragTo(page, handle, headings.nth(0), 'bottom')

  await expect(headings.locator('.dl-scene-heading-formatted')).toHaveText(before)
})

// Synthetic dispatchEvent drags bypass the browser's native drag session —
// and Chromium CANCELS a native drag when the source element becomes
// non-hit-testable mid-dragstart (a regression where hiding the handle
// flipped pointer-events to none). Only a real mouse drag covers that path.
test('a real mouse drag from the handle reorders blocks', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  const headings = page.locator('.dl-scene-heading')
  await expect(headings).toHaveCount(3)

  const handle = await revealHandle(page, headings.nth(0))
  const handleBox = await handle.boundingBox()
  const targetBox = await headings.nth(1).boundingBox()
  expect(handleBox).not.toBeNull()
  expect(targetBox).not.toBeNull()

  const startX = handleBox!.x + handleBox!.width / 2
  const startY = handleBox!.y + handleBox!.height / 2
  const endX = targetBox!.x + targetBox!.width / 2
  const endY = targetBox!.y + targetBox!.height + 20

  await page.mouse.move(startX, startY)
  await page.mouse.down()
  // Move in small steps: Chromium needs intermediate moves to sustain the
  // native drag session and fire dragover.
  for (let i = 1; i <= 15; i += 1) {
    await page.mouse.move(
      startX + ((endX - startX) * i) / 15,
      startY + ((endY - startY) * i) / 15,
    )
    await page.waitForTimeout(20)
  }
  await expect(page.getByTestId('dl-block-drop-line')).toBeVisible()
  await page.mouse.up()

  await expect(headings.nth(0).locator('.dl-scene-heading-formatted')).toHaveText(
    '外. 茶馆后门 - 日',
  )
  await expect(headings.nth(1).locator('.dl-scene-heading-formatted')).toHaveText(
    '内. 旧货码头 - 夜',
  )
  await expect(headings).toHaveCount(3)
})

test('hovering the gutter outside the text column reveals an operable handle', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')
  const heading = page.locator('.dl-scene-heading').first()
  await expect(heading.locator('.dl-scene-heading-formatted')).toHaveText(
    '内. 旧货码头 - 夜',
  )

  // A hidden handle must not be hit-testable (no phantom grab cursor).
  const handle = page.getByTestId('dl-block-drag-handle')
  await expect(handle).not.toHaveAttribute('data-visible', 'true')
  await expect(handle).toHaveCSS('pointer-events', 'none')

  // Move the mouse straight into the gutter left of the first scene, without
  // crossing the text: the handle appears at that block.
  const box = await heading.boundingBox()
  await page.mouse.move(box!.x - 12, box!.y + box!.height / 2)
  await expect(handle).toHaveAttribute('data-visible', 'true')
  const handleBox = await handle.boundingBox()
  expect(Math.abs(handleBox!.y - box!.y)).toBeLessThan(12)

  // And it is operable: drag scene 1 below scene 2 from here.
  const second = page.locator('.dl-scene-heading').nth(1)
  const secondBox = await second.boundingBox()
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
  await handle.dispatchEvent('dragstart', { dataTransfer })
  await second.dispatchEvent('dragover', {
    dataTransfer,
    clientX: secondBox!.x + secondBox!.width / 2,
    clientY: secondBox!.y + secondBox!.height - 2,
  })
  await second.dispatchEvent('drop', {
    dataTransfer,
    clientX: secondBox!.x + secondBox!.width / 2,
    clientY: secondBox!.y + secondBox!.height - 2,
  })
  await handle.dispatchEvent('dragend', { dataTransfer })

  const headings = page.locator('.dl-scene-heading')
  await expect(headings.nth(0).locator('.dl-scene-heading-formatted')).toHaveText(
    '外. 茶馆后门 - 日',
  )
  await expect(headings.nth(1).locator('.dl-scene-heading-formatted')).toHaveText(
    '内. 旧货码头 - 夜',
  )
})

test('dragging inside a multi-block selection moves the whole selection without ghost borders', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')
  const before = await page.evaluate(() => {
    const editor = (window as unknown as { __dlGetEditor: () => Editor }).__dlGetEditor()
    const ids = Array.from(
      { length: editor.state.doc.childCount },
      (_, index) => editor.state.doc.child(index).attrs.blockId as string,
    )
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.child(0).nodeSize + 1 })
    return ids
  })
  const blocks = page.locator('.ProseMirror > *')
  const handle = await revealHandle(page, blocks.nth(0))
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer())

  await handle.dispatchEvent('dragstart', { dataTransfer })

  await expect(page.getByTestId('dl-block-drag-shade')).toHaveCount(2)
  const ghost = page.locator('.dl-block-drag-ghost')
  await expect(ghost.locator(':scope > *')).toHaveCount(2)
  await expect(ghost).toHaveCSS('border-top-width', '0px')
  await expect(ghost.locator(':scope > *').first()).toHaveCSS('border-top-width', '0px')
  await dragTo(page, handle, blocks.nth(2), 'bottom')

  const after = await page.evaluate(() => {
    const editor = (window as unknown as { __dlGetEditor: () => Editor }).__dlGetEditor()
    return Array.from(
      { length: editor.state.doc.childCount },
      (_, index) => editor.state.doc.child(index).attrs.blockId as string,
    )
  })
  expect(after.slice(0, 3)).toEqual([before[2], before[0], before[1]])
})

test('dragging outside a multi-block selection moves only the handled block', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const before = await page.evaluate(() => {
    const editor = (window as unknown as { __dlGetEditor: () => Editor }).__dlGetEditor()
    const ids = Array.from(
      { length: editor.state.doc.childCount },
      (_, index) => editor.state.doc.child(index).attrs.blockId as string,
    )
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.child(0).nodeSize + 1 })
    return ids
  })
  const blocks = page.locator('.ProseMirror > *')
  const handle = await revealHandle(page, blocks.nth(2))

  await dragTo(page, handle, blocks.nth(3), 'bottom')

  const after = await page.evaluate(() => {
    const editor = (window as unknown as { __dlGetEditor: () => Editor }).__dlGetEditor()
    return Array.from(
      { length: editor.state.doc.childCount },
      (_, index) => editor.state.doc.child(index).attrs.blockId as string,
    )
  })
  expect(after.slice(0, 4)).toEqual([before[0], before[1], before[3], before[2]])
})
