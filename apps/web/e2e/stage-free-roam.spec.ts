import { expect, test } from '@playwright/test'

test.use({ locale: 'zh-CN', viewport: { width: 1600, height: 900 } })

test('导演自由漫游从视口工具栏进入并用 Esc 退出，不写入场景', async ({ page, request }) => {
  test.setTimeout(120_000)
  const drama = await request.post('/api/dramas', { data: { name: `Free Roam ${Date.now()}` } })
  expect(drama.ok()).toBe(true)
  const { id: dramaId } = await drama.json()
  const root = `/api/dramas/${dramaId}/scenes3d`
  const created = await request.post(root, { data: { name: 'Free Roam' } })
  expect(created.ok()).toBe(true)
  const { scene } = await created.json()
  const before = await (await request.get(`${root}/${scene.id}`)).json() as {
    scene: { revision: number; state: unknown }
  }

  await page.goto(`/#/dramas/${dramaId}/stage/${scene.id}`)
  const editor = page.locator('.cs-editor')
  await expect(editor).toBeVisible({ timeout: 30_000 })
  const toggle = page.locator('.cs-free-roam-toggle')
  const display = page.locator('.cs-toolbar-bar [data-tool-menu=display]')
  await expect(display).toBeVisible({ timeout: 30_000 })
  await expect(toggle).toBeHidden()
  await expect(editor).not.toHaveAttribute('data-free-roam')

  await display.click()
  await page.getByRole('menuitem', { name: '自由漫游导演视角', exact: true }).click()
  await expect(toggle).toHaveAccessibleName('退出漫游')
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(editor).toHaveAttribute('data-free-roam', 'true')
  const hud = page.getByRole('region', { name: '自由漫游', exact: true })
  await expect(hud).toBeVisible()
  await expect(hud).toContainText(/W\s*A\s*S\s*D\s*移动/)
  await expect(hud).toContainText('退出漫游')

  await page.keyboard.press('Escape')
  await expect(toggle).toBeHidden()
  await expect(display).toBeVisible()
  await expect(editor).not.toHaveAttribute('data-free-roam')
  await expect(hud).toBeHidden()

  const after = await (await request.get(`${root}/${scene.id}`)).json() as {
    scene: { revision: number; state: unknown }
  }
  expect(after.scene.revision).toBe(before.scene.revision)
  expect(after.scene.state).toEqual(before.scene.state)
})
