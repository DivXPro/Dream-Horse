import { expect, test } from '@playwright/test'

test('人物、布景和道具卡片可引用到 AI 输入框', async ({ page, request }) => {
  const propUrl = '/api/dramas/dreamloom/props/prop_ai_reference'
  const response = await request.put(propUrl, {
    data: { id: 'prop_ai_reference', name: '引用测试怀表', createdAt: 0 },
  })
  expect(response.ok()).toBe(true)

  try {
    for (const [view, kind, name] of [
      ['characters', 'character', '林萧'],
      ['sets', 'set', '旧货码头'],
      ['props', 'prop', '引用测试怀表'],
    ]) {
      await page.goto(`/#/dramas/dreamloom/${view}`)
      const card = page.getByTestId(/^entity-card-/).filter({ hasText: name })
      const id = (await card.getAttribute('data-testid'))!.slice('entity-card-'.length)
      const reference = page.evaluate(() => new Promise((resolve) => {
        window.addEventListener('dreamloom:agent-open', (event) => resolve((event as CustomEvent).detail), { once: true })
      }))
      await card.getByRole('button', { name: '操作' }).click()
      await page.getByRole('menuitem', { name: '引用到AI' }).click()
      expect(await reference).toMatchObject({
        type: 'data-resource-ref',
        data: { role: 'context', ref: { kind, id, dramaId: 'dreamloom', snapshot: { label: name } } },
      })
      const composer = page.getByTestId('pi-composer')
      await expect(composer.getByRole('button', { name, exact: true })).toBeVisible()
      await expect(composer.getByRole('textbox')).toBeFocused()
      await composer.getByRole('button', { name: `移除 ${name}` }).click()
      await expect(composer.getByRole('button', { name, exact: true })).toHaveCount(0)
    }
  } finally {
    await request.delete(propUrl)
  }
})
