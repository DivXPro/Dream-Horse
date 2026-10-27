import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { insertBlock } from './test-hooks.js'

async function createBlankHeading(page: Page) {
  await insertBlock(page, 'insertAction')
  await page.locator('p[data-block-type="action"]').filter({ hasText: /^\s*$/ }).first().click()
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
  await page.keyboard.press('Escape')
  const cueOverlay = page.locator('.dl-character-cue .dl-cue-formatted').last()
  const cueBox = await cueOverlay.boundingBox()
  await cueOverlay.click({ position: { x: cueBox!.width - 8, y: cueBox!.height / 2 } })
  await page.keyboard.press('Tab')
  await page.locator('p[data-block-type="action"]').filter({ hasText: /^\s*$/ }).first().click()
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('p[data-block-type="transition"]').last().click()
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
}

test('keyboard-only entry chains all fields, then Escape closes the next picker without inserting', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const initialCount = await page.locator('.dl-scene-heading').count()
  await createBlankHeading(page)
  const current = page.locator('.dl-scene-heading').nth(initialCount)
  const popup = page.locator('.dl-option-popup').first()

  await expect(popup.getByRole('option', { name: '内', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  const locationInput = popup.locator('.dl-entity-combobox-input')
  await expect(locationInput).toBeFocused()
  await locationInput.type('新码头')
  await page.keyboard.press('Enter')
  await expect(current.locator('[aria-label="时段"]')).toBeVisible()
  await expect(popup.getByRole('option', { name: '日', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')

  await expect(page.locator('.dl-scene-heading')).toHaveCount(initialCount + 2)
  await expect(current.locator('.dl-scene-heading-formatted')).toHaveText('内. 新码头 - 夜')
  const next = page.locator('.dl-scene-heading').nth(initialCount + 1)
  await expect(next.locator('[aria-label="内景/外景"]')).toBeVisible()
  await expect(popup).toBeVisible()
  await expect(popup.getByRole('option', { name: '内', exact: true })).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(popup).toHaveCount(0)
  await expect(page.locator('.dl-scene-heading')).toHaveCount(initialCount + 2)
  await expect(next.locator('.dl-heading-segment')).toHaveText(['内/外', '地点', '时段'])
})

test('Tab skips unconfirmed values and the last Tab creates another scene', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const initialCount = await page.locator('.dl-scene-heading').count()
  await createBlankHeading(page)
  const current = page.locator('.dl-scene-heading').nth(initialCount)
  const popup = page.locator('.dl-option-popup').first()

  await popup.getByRole('option', { name: '外', exact: true }).focus()
  await page.keyboard.press('Tab')
  const locationInput = popup.locator('.dl-entity-combobox-input')
  await expect(locationInput).toBeFocused()
  await locationInput.fill('未保存地点')
  await page.keyboard.press('Tab')
  await expect(current.locator('[aria-label="时段"]')).toBeVisible()

  await popup.locator('.dl-option-item', { hasText: '夜' }).focus()
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-scene-heading')).toHaveCount(initialCount + 2)
  await expect(current.locator('.dl-heading-segment')).toHaveText(['内/外', '地点', '时段'])
  await expect(current).toHaveAttribute('data-block-type', 'scene-heading')
  const next = page.locator('.dl-scene-heading').nth(initialCount + 1)
  await expect(next.locator('[aria-label="内景/外景"]')).toBeVisible()
})
