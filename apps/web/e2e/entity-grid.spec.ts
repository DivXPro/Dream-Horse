import { expect, test } from '@playwright/test'

test('角色卡片满排布时首尾卡片与网格左右边缘对齐', async ({ page, request }) => {
  const created = await request.post('/api/dramas', {
    data: { name: '角色卡片网格测试', medium: 'film' },
  })
  expect(created.status()).toBe(201)
  const { id: dramaId } = await created.json() as { id: string }
  const dramaApi = `/api/dramas/${dramaId}`

  try {
    for (const index of [1, 2, 3, 4]) {
      const id = `character_${dramaId}_grid_${index}`
      const saved = await request.put(`${dramaApi}/characters/${id}`, {
        data: { id, name: `测试角色 ${index}`, color: 'amber', createdAt: index },
      })
      expect(saved.status()).toBe(204)
    }

    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto(`/#/dramas/${dramaId}/characters`)

    const grid = page.getByTestId('entity-grid')
    await expect(grid).toBeVisible()
    const cards = grid.locator(':scope > [data-testid^="entity-card-"]')
    await expect(cards).toHaveCount(4)
    await expect(cards.first()).toBeVisible()

    const gridBox = (await grid.boundingBox())!
    const firstCardBox = (await cards.first().boundingBox())!
    const rowBoxes = await cards.evaluateAll(
      (elements, firstRowY) =>
        elements
          .map((element) => {
            const rect = element.getBoundingClientRect()
            return { y: rect.y, right: rect.right }
          })
          .filter((rect) => Math.abs(rect.y - firstRowY) < 1),
      firstCardBox.y,
    )

    expect(rowBoxes).toHaveLength(4)
    expect(firstCardBox.x).toBeCloseTo(gridBox.x, 1)
    expect(Math.max(...rowBoxes.map((rect) => rect.right))).toBeCloseTo(
      gridBox.x + gridBox.width,
      1,
    )
  } finally {
    await page.goto('about:blank')
    await request.delete(dramaApi)
  }
})
