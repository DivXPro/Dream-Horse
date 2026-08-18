import { expect, test } from '@playwright/test'

test('creates a named location through the toolbar and reflects it in the projection', async ({
  page,
}) => {
  await page.goto('/?scenario=projection')

  await page.getByRole('button', { name: '新建地点' }).click()
  await page.getByLabel('地点名称').fill('旧货码头巷道')
  await page.getByRole('button', { name: '创建并关联' }).click()

  await expect(page.getByTestId('projection-json')).toContainText('旧货码头巷道')
})
