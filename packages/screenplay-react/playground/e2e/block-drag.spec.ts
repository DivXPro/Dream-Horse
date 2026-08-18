import { expect, test } from '@playwright/test'
import type { JSHandle, Locator, Page } from '@playwright/test'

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
  // The source block is marked by a tinted background, not just dimmed.
  const shadeBg = await shade.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(shadeBg).toContain('61, 139, 104')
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
