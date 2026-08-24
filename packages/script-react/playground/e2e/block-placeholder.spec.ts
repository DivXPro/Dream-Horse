import { expect, test } from '@playwright/test'
import type { Locator } from '@playwright/test'

const placeholderContent = (block: Locator) =>
  block.evaluate((el) => getComputedStyle(el, '::before').content)

test('empty prose blocks render a placeholder that typing clears', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  // Toolbar-inserted blocks start empty and show their gray hint text.
  await page.getByRole('button', { name: '插入动作' }).click()
  const action = page.locator('[data-block-type="action"].dl-block-empty').last()
  await expect(action).toBeVisible()
  expect(await placeholderContent(action)).toBe('"动作"')

  await page.getByRole('button', { name: '插入字幕' }).click()
  const subtitle = page.locator('[data-block-type="subtitle"].dl-block-empty').last()
  await expect(subtitle).toBeVisible()
  expect(await placeholderContent(subtitle)).toBe('"字幕"')

  // Typing into the block drops the placeholder (the doc holds real text now).
  await subtitle.click()
  await page.keyboard.type('三年后。')
  await expect(page.locator('[data-block-type="subtitle"].dl-block-empty')).toHaveCount(0)
  await expect(page.locator('[data-block-type="subtitle"]').last()).toHaveText('三年后。')
})
