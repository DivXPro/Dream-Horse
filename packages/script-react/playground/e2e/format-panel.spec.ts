import { expect, test } from '@playwright/test'

test('the drag handle menu shows the current block format', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  const firstAction = page.locator('p[data-block-type="action"]').first()
  await firstAction.hover()
  const handle = page.getByTestId('dl-block-drag-handle')
  await expect(handle).toHaveAttribute('data-visible', 'true')
  await handle.click()

  const panel = page.getByTestId('dl-format-panel')
  await expect(panel).toBeVisible()
  await expect(panel.getByRole('menuitemradio', { checked: true })).toHaveText('动作')
})
