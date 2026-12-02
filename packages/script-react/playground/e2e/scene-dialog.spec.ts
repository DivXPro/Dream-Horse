import { expect, test } from '@playwright/test'

test('edits the fixed heading through the scene dialog’s pickers', async ({ page }) => {
  await page.goto('/?scenario=scene-dialog')
  const firstScene = page.getByTestId('first-scene')
  const before = await firstScene.innerText()
  await page.getByRole('button', { name: '编辑第二场' }).click()
  const dialog = page.getByRole('dialog', { name: '第二场' })
  const heading = dialog.locator('[data-block-type="scene-heading"]')
  await expect(heading).toHaveCount(1)
  await expect(heading).toHaveAttribute('data-block-id', 'block_005')

  await heading.getByRole('button', { name: '外', exact: true }).click()
  await page.getByRole('option', { name: '内', exact: true }).click({ timeout: 3000 })
  await heading.getByRole('button', { name: '茶馆后门' }).click()
  await page.getByRole('combobox', { name: '搜索布景' }).fill('渡轮机舱')
  await page.getByRole('option', { name: '创建「渡轮机舱」' }).click()
  await heading.getByRole('button', { name: '日', exact: true }).click()
  await page.getByRole('option', { name: '夜', exact: true }).click()

  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(page.getByTestId('second-scene')).toContainText('内. 渡轮机舱 - 夜')
  await expect(firstScene).toHaveText(before)
})

test('inserts a linked character from the mention popup inside the scene dialog', async ({ page }) => {
  await page.goto('/?scenario=scene-dialog')
  await page.getByRole('button', { name: '编辑第二场' }).click()
  const dialog = page.getByRole('dialog', { name: '第二场' })
  const action = dialog.locator('[data-block-type="action"]')
  await action.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' @林')
  await page.getByRole('option', { name: '林萧' }).click({ timeout: 3000 })
  await expect(action.locator('.dl-character-mention')).toHaveAttribute(
    'data-mention-character-id',
    'character_001',
  )

  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(page.getByTestId('second-scene')).toContainText('花猫从门缝里探出头来。 林萧')
  await expect(page.getByTestId('first-scene')).not.toContainText('花猫')
})
