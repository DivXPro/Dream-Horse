import { expect, test } from '@playwright/test'
import { createLocation } from './test-hooks.js'

test('creates a named location through the domain command and reflects it in the projection', async ({
  page,
}) => {
  await page.goto('/?scenario=projection')

  await createLocation(page, '旧货码头巷道')

  await expect(page.getByTestId('projection-json')).toContainText('旧货码头巷道')
})
