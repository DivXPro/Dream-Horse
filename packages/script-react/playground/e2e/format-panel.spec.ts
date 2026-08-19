import { expect, test } from '@playwright/test'

test('selecting text across blocks shows the format panel and converts', async ({
  page,
}) => {
  await page.goto('/?scenario=feature-film')

  const firstAction = page.locator('p[data-block-type="action"]').first()
  await expect(firstAction).toHaveText('雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。')

  // Drag-select from the first action block through the character cue into
  // the dialogue below it.
  const actionBox = await firstAction.boundingBox()
  const dialogueBox = await page
    .locator('[data-block-type="dialogue"]')
    .first()
    .boundingBox()
  await page.mouse.move(actionBox!.x + 20, actionBox!.y + actionBox!.height / 2)
  await page.mouse.down()
  await page.mouse.move(
    dialogueBox!.x + dialogueBox!.width / 2,
    dialogueBox!.y + dialogueBox!.height / 2,
    { steps: 16 },
  )
  // The panel stays hidden while the mouse is down (mid-selection).
  await expect(page.getByTestId('dl-format-panel')).toHaveCount(0)
  await page.mouse.up()

  const panel = page.getByTestId('dl-format-panel')
  await expect(panel).toBeVisible()
  // Three blocks are covered (action + cue + dialogue) with mixed formats:
  // the count shows and no format button is highlighted.
  await expect(panel).toContainText('3 块')
  await expect(panel.getByRole('button', { name: '台词' })).not.toHaveAttribute(
    'data-selected',
  )

  // Convert all covered blocks to dialogue.
  await panel.getByRole('button', { name: '台词' }).click()

  // The former action and cue texts survive as dialogue blocks (2 converted
  // + the 2 dialogues the fixture already had).
  const dialogues = page.locator('[data-block-type="dialogue"]')
  await expect(dialogues).toHaveCount(4)
  await expect(dialogues.nth(0)).toHaveText('雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。')
  await expect(dialogues.nth(1)).toContainText('林萧')
  await expect(dialogues.nth(2)).toHaveText('我被跟踪了。')
  await expect(dialogues.nth(3)).toHaveText('再会。')
  // The panel closes after applying (selection collapsed by the conversion).
  await expect(panel).toHaveCount(0)
})

test('selecting within one block shows its current format', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  const firstAction = page.locator('p[data-block-type="action"]').first()
  const box = await firstAction.boundingBox()
  await page.mouse.move(box!.x + 10, box!.y + box!.height / 2)
  await page.mouse.down()
  await page.mouse.move(box!.x + 120, box!.y + box!.height / 2, { steps: 6 })
  await page.mouse.up()

  const panel = page.getByTestId('dl-format-panel')
  // Single-format selection: the 动作 button is highlighted, count shows 1.
  await expect(panel.getByRole('button', { name: '动作' })).toHaveAttribute(
    'data-selected',
    '',
  )
  await expect(panel).toContainText('1 块')
})
