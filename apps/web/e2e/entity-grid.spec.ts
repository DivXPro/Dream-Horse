import { expect, test } from '@playwright/test'

test('人物卡片满排布时首尾卡片与网格左右边缘对齐', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/#/dramas/dreamloom/characters')

  const grid = page.getByTestId('entity-grid')
  await expect(grid).toBeVisible()
  const cards = grid.locator(':scope > [data-testid^="entity-card-"]')
  await expect(cards.first()).toBeVisible()
  expect(await cards.count()).toBeGreaterThanOrEqual(2)

  const gridBox = (await grid.boundingBox())!
  const firstCardBox = (await cards.first().boundingBox())!
  const rowBoxes = await cards.evaluateAll(
    (elements, firstRowY) =>
      elements
        .map((element) => {
          const rect = element.getBoundingClientRect()
          return { x: rect.x, y: rect.y, right: rect.right }
        })
        .filter((rect) => Math.abs(rect.y - firstRowY) < 1),
    firstCardBox.y,
  )

  expect(rowBoxes.length).toBeGreaterThanOrEqual(2)
  expect(firstCardBox.x).toBeCloseTo(gridBox.x, 1)
  expect(Math.max(...rowBoxes.map((rect) => rect.right))).toBeCloseTo(
    gridBox.x + gridBox.width,
    1,
  )
})
