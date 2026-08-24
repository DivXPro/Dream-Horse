import { expect, test } from '@playwright/test'

test('renders scene numbers and keeps the semantic snapshot stable', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  // Scene numbers are hidden by default; the format panel opts back in.
  await expect(page.locator('.dl-scene-no').first()).toBeHidden()
  await page.getByLabel('显示场号').check()
  await expect(page.locator('.dl-scene-no')).toHaveText(['1.', '2.', '3.'])
  const before = await page.getByTestId('projection-json').textContent()

  await page.getByLabel('极简呈现').check()
  await expect(page.locator('.dl-scene-no').first()).toBeHidden()
  expect(await page.getByTestId('projection-json').textContent()).toBe(before)

  await page.getByLabel('编号模式').selectOption('asian')
  await page.getByLabel('极简呈现').uncheck()
  await expect(page.locator('.dl-scene-no')).toHaveText(['第1场', '第2场', '第3场'])

  await page.getByLabel('编号模式').selectOption('decimal')
  // The editor shows the reordered heading in the current format.
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText('内. 旧货码头 - 夜')
  await page.getByRole('button', { name: '切换为亚洲格式' }).click()
  await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText('旧货码头 夜 内')
})

test('shows OMITTED for an omitted scene and exports the formatted text', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  await page.getByLabel('显示场号').check()
  await page.getByRole('button', { name: '标记本场 OMITTED' }).click()
  await expect(page.locator('.dl-scene-no').nth(1)).toHaveText('OMITTED')

  await expect(page.getByTestId('export-preview')).toContainText('1. 内. 旧货码头 - 夜')
})
