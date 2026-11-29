import { expect, test } from '@playwright/test'

test('renders scene numbers and keeps the semantic snapshot stable', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  // Scene numbers are hidden by default; the format panel opts back in.
  await expect(page.locator('.dl-scene-no').first()).toBeHidden()
  await page.getByLabel('显示场号').check()
  await expect(page.locator('.dl-scene-no')).toHaveText(['1.', '2.', '3.'])
  const projection = page.getByTestId('projection-json')
  const before = await projection.textContent()

  await page.getByLabel('极简呈现').check()
  await expect(page.locator('.dl-scene-no').first()).toBeHidden()
  expect(await projection.textContent()).toBe(before)

  await page.getByLabel('编号模式').selectOption('asian')
  await page.getByLabel('极简呈现').uncheck()
  await expect(page.locator('.dl-scene-no')).toHaveText(['第1场', '第2场', '第3场'])

  await page.getByLabel('编号模式').selectOption('decimal')
  const heading = page.locator('.dl-scene-heading-formatted').first()
  await expect(heading).toHaveText('1.内. 旧货码头 - 夜')
  await page.getByRole('button', { name: '切换为亚洲格式' }).click()
  await expect(heading).toHaveText('1.旧货码头 夜 内')
  expect(await projection.textContent()).toBe(before)
})

test('shows OMITTED for an omitted scene and exports the formatted text', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  await page.getByLabel('显示场号').check()
  await page.getByRole('button', { name: '标记本场 OMITTED' }).click()
  await expect(page.locator('.dl-scene-no').nth(1)).toHaveText('OMITTED')

  const exported = page.getByTestId('export-preview')
  await expect(exported).toContainText('1. 内. 旧货码头 - 夜')
  await expect(exported).toContainText('OMITTED')
})

test('format controls remain clickable beside a horizontally scrolled editor', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 })
  await page.goto('/?scenario=feature-film')

  const editor = page.getByTestId('dl-script-editor')
  const numbers = editor.locator('.dl-scene-no')
  const checkbox = page.getByRole('checkbox', { name: '显示场号' })
  await expect(numbers).toHaveCount(3)
  await checkbox.check()
  await expect(numbers.first()).toHaveText('1.')

  await editor.getByTestId('dl-paper').hover({ position: { x: 100, y: 100 } })
  await page.mouse.wheel(300, 0)
  await expect.poll(() => editor.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)

  await checkbox.uncheck()
  await expect(numbers.first()).toBeHidden()
})
