import { expect, test } from '@playwright/test'

test('converges two projection panels after reverse/duplicate delivery', async ({ page }) => {
  await page.goto('/?scenario=sync-simulator')
  const paneA = page.getByTestId('pane-a')
  const paneB = page.getByTestId('pane-b')

  await paneA.getByRole('button', { name: '新建地点' }).click()
  await paneA.getByLabel('地点名称').fill('港口')
  await paneA.getByRole('button', { name: '创建并关联' }).click()
  await paneB.getByRole('button', { name: '新建地点' }).click()
  await paneB.getByLabel('地点名称').fill('茶馆后门')
  await paneB.getByRole('button', { name: '创建并关联' }).click()

  await page.getByRole('button', { name: 'Deliver reverse' }).click()

  // Both projections converge and are byte-for-byte equal.
  await expect
    .poll(async () => {
      const a = await paneA.getByTestId('projection-json').textContent()
      const b = await paneB.getByTestId('projection-json').textContent()
      return a && b && a === b
    })
    .toBe(true)
  await expect(paneA.getByTestId('projection-json')).toContainText('港口')
  await expect(paneB.getByTestId('projection-json')).toContainText('茶馆后门')
})

test('enforces the scene write lease across two users', async ({ page }) => {
  await page.goto('/?scenario=lock-simulator')
  const userA = page.getByTestId('user-a-editor')
  const userB = page.getByTestId('user-b-editor')

  await expect(userB.getByRole('textbox')).toHaveAttribute('contenteditable', 'true')

  await page.getByRole('button', { name: 'Acquire scene lease', exact: true }).click()
  await expect(userA.getByRole('textbox')).toHaveAttribute('contenteditable', 'true')
  await expect(userB.getByRole('textbox')).toHaveAttribute('contenteditable', 'false')

  await page.getByRole('button', { name: 'Expire lease' }).click()
  await expect(userB.getByRole('textbox')).toHaveAttribute('contenteditable', 'true')

  await page.getByRole('button', { name: 'Acquire scene lease (B)' }).click()
  await expect(userB.getByRole('textbox')).toHaveAttribute('contenteditable', 'true')
})
