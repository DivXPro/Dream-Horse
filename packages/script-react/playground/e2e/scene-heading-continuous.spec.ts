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

test('keyboard-only entry chains all fields, then the last pick creates an action below', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const initialCount = await page.locator('.dl-scene-heading').count()
  await createBlankHeading(page)
  const current = page.locator('.dl-scene-heading').nth(initialCount)
  const popup = page.locator('.dl-option-popup').first()

  await expect(popup.getByRole('option', { name: '内', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  const setInput = popup.locator('.dl-entity-combobox-input')
  await expect(setInput).toBeFocused()
  await setInput.type('新码头')
  await page.keyboard.press('Enter')
  await expect(current.locator('[aria-label="时段"]')).toBeVisible()
  await expect(popup.getByRole('option', { name: '日', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')

  await expect(page.locator('.dl-scene-heading')).toHaveCount(initialCount + 1)
  await expect(current.locator('.dl-scene-heading-formatted')).toHaveText('内. 新码头 - 夜')
  await expect(popup).toHaveCount(0)
  const nextBlock = current.locator('xpath=../following-sibling::*[1]/*[@data-block-type="action"]')
  await expect(nextBlock).toHaveAttribute('data-block-type', 'action')
  await page.keyboard.type('新动作')
  await expect(nextBlock).toHaveText('新动作')
})

test('Tab saves navigated and typed values and continues into one action', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const initialCount = await page.locator('.dl-scene-heading').count()
  await createBlankHeading(page)
  const current = page.locator('.dl-scene-heading').nth(initialCount)
  const popup = page.locator('.dl-option-popup').first()

  await expect(popup.getByRole('option', { name: '内', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Tab')
  const setInput = popup.locator('.dl-entity-combobox-input')
  await expect(setInput).toBeFocused()
  await setInput.fill('旧货码头')
  await page.keyboard.press('Tab')
  await expect(current.locator('[aria-label="时段"]')).toBeVisible()

  const blocks = page.locator('[data-block-type]')
  const blockCount = await blocks.count()
  const actionCount = await page.locator('[data-block-type="action"]').count()
  const currentIndex = await current.evaluate((element) =>
    Array.from(document.querySelectorAll('[data-block-type]')).indexOf(element),
  )

  await expect(popup.getByRole('option', { name: '日', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-scene-heading')).toHaveCount(initialCount + 1)
  await expect(current.locator('.dl-scene-heading-formatted')).toHaveText('外. 旧货码头 - 夜')
  await expect(blocks.nth(currentIndex + 1)).toHaveAttribute('data-block-type', 'action')
  await expect(blocks).toHaveCount(blockCount + 1)
  await expect(page.locator('[data-block-type="action"]')).toHaveCount(actionCount + 1)
  await expect(popup).toHaveCount(0)
  await page.keyboard.insertText('继续写动作')
  await expect(blocks.nth(currentIndex + 1)).toHaveText('继续写动作')
})

test('manual last-field selection leaves the caret at the current heading end', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const heading = page.locator('.dl-scene-heading').first()
  await heading.locator('.dl-heading-segment').last().click()
  await page.locator('.dl-option-popup').first().getByRole('option', { name: '日', exact: true }).click()

  const positions = await page.evaluate(() => {
    const editor = (window as unknown as {
      __dlGetEditor: () => {
        state: {
          selection: { from: number }
          doc: {
            descendants: (callback: (node: {
              type: { name: string }
              nodeSize: number
            }, pos: number) => void) => void
          }
        }
      }
    }).__dlGetEditor()
    let headingEnd = -1
    editor.state.doc.descendants((node, pos) => {
      if (headingEnd === -1 && node.type.name === 'sceneHeading') {
        headingEnd = pos + node.nodeSize - 1
      }
    })
    return { from: editor.state.selection.from, headingEnd }
  })
  expect(positions.from).toBe(positions.headingEnd)

  await page.keyboard.press('Enter')
  const nextBlock = heading.locator('xpath=../following-sibling::*[1]/*[@data-block-type="action"]')
  await expect(nextBlock).toHaveAttribute('data-block-type', 'action')
  await expect(nextBlock).toHaveText('')
  await page.keyboard.type('手动后续动作')
  await expect(nextBlock).toHaveText('手动后续动作')
})
