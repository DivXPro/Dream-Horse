import { expect, test } from '@playwright/test'

test('restores a local edit after a page reload', async ({ page }) => {
  await page.goto('/?scenario=offline-reload')
  // Real keystrokes so ProseMirror produces a Loro transaction.
  await page.getByRole('textbox').pressSequentially('EXT. 码头 - 夜')
  await expect(page.getByTestId('pending-update-count')).not.toHaveText('0')
  await page.reload()
  await expect(page.getByRole('textbox')).toContainText('EXT. 码头 - 夜')
})
