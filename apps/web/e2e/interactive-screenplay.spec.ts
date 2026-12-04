import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import {
  createHttpDramaStore,
  createInitialDramaSession,
  indexChoiceGroups,
  restoreDrama,
  snapshotRowFromSession,
} from '@dreamloom/script-core'

async function focusWithArrows(page: Page, item: Locator, items: Locator) {
  const count = await items.count()
  for (let attempt = 0; attempt < count; attempt += 1) {
    if (await item.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('ArrowDown')
  }
  await expect(item).toBeFocused()
}

test('writes 末班渡轮 from a blank interactive screenplay by keyboard', async ({ page, request, baseURL }) => {
  const title = '末班渡轮 · 旧版剧本'
  const response = await request.post('/api/dramas', {
    data: { name: title, medium: 'interactive', primaryLanguage: 'zh-CN' },
  })
  expect(response.ok()).toBe(true)
  const { id: dramaId } = await response.json() as { id: string }
  const store = createHttpDramaStore(new URL('/api', baseURL).href, dramaId)
  const legacy = createInitialDramaSession({ dramaId, medium: 'interactive', title, interactiveMode: 'legacy' })
  expect(legacy.getInteractiveProject()).toBeUndefined()
  await store.writeSnapshot(snapshotRowFromSession(legacy))

  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto(`/#/dramas/${encodeURIComponent(dramaId)}/script`)
  const { keyboard } = page

  const editor = page.locator('.ProseMirror[contenteditable="true"]')
  const headings = editor.locator('[data-block-type="scene-heading"]')
  await expect(headings).toHaveCount(1)
  await expect(page.getByTestId('episode-switcher')).toHaveCount(0)
  await expect(page.getByTestId('script-subnav')).toHaveCount(0)
  await page.getByRole('button', { name: '1.', exact: true }).press('Enter')
  await expect(editor).toBeFocused()

  const chooseAction = async (name: string) => {
    await keyboard.press('ControlOrMeta+k')
    const menu = page.getByRole('menu', { name: '交互命令' })
    const item = menu.getByRole('menuitem', { name, exact: true })
    await expect(item).toBeVisible()
    await focusWithArrows(page, item, menu.getByRole('menuitem'))
    await keyboard.press('Enter')
  }
  const fillScene = async (name: string) => {
    const popup = page.locator('.dl-option-popup').last()
    const io = popup.getByRole('option', { name: '外', exact: true })
    await expect(io).toBeVisible()
    await focusWithArrows(page, io, popup.getByRole('option'))
    await keyboard.press('Tab')
    const search = popup.locator('.dl-entity-combobox-input')
    await expect(search).toBeFocused()
    await keyboard.insertText(name)
    await keyboard.press('Tab')
    const night = popup.getByRole('option', { name: '夜', exact: true })
    await expect(night).toBeVisible()
    await focusWithArrows(page, night, popup.getByRole('option'))
    await keyboard.press('Tab')
    await expect(headings.last()).toContainText(name)
    await expect(editor).toBeFocused()
  }
  const line = async (text: string) => {
    await keyboard.insertText(text)
    await keyboard.press('Enter')
  }
  const cycleFromAction = async (format: 'choice-group' | 'choice-option', tabs = 3) => {
    for (let step = 0; step < tabs; step += 1) await keyboard.press('Tab')
    await expect(editor).toBeFocused()
    const activeFormat = await editor.evaluate((element) => {
      const anchor = element.ownerDocument.getSelection()?.anchorNode
      const caret = anchor instanceof HTMLElement ? anchor : anchor?.parentElement
      return caret?.closest('[data-block-type]')?.getAttribute('data-block-type')
    })
    expect(activeFormat).toBe(format)
  }
  const jumpTo = async (name: string) => {
    await line('/跳转')
    await expect(page.getByRole('combobox', { name: '跳转目标' })).toBeFocused()
    await keyboard.insertText(name)
    await expect(page.getByRole('option', { name: new RegExp(name) })).toBeVisible()
    await keyboard.press('ArrowDown')
    await keyboard.press('Enter')
    await expect(editor).toBeFocused()
  }

  await chooseAction('编辑场次')
  await fillScene('码头闸门')
  await line('闸灯闪了两下。')
  await cycleFromAction('choice-group')
  await expect(editor.getByText('选择', { exact: true })).toBeVisible()
  await expect(editor.getByText('汇合', { exact: true })).toBeHidden()
  await expect(editor.locator('[data-block-type="choice-option"]')).toHaveCount(0)
  await line('怎么过闸？')
  await line('先问保安')
  await line('保安把烟按进烟灰缸。')
  await cycleFromAction('choice-group', 4)
  await expect(editor.locator('.node-choiceGroup').last()).toHaveClass(/dl-branch-indented/)
  await line('问保安什么？')
  await line('问旧航线')
  await line('他抽出一张旧航线图。')
  await cycleFromAction('choice-option')
  await line('请他开闸')
  await line('他朝她点头。')
  await line('/汇合')
  await line('保安抬起闸杆。')
  await cycleFromAction('choice-option')
  await line('翻过围栏')
  await line('她踩着铁栏翻到另一侧。')
  await cycleFromAction('choice-option')
  await line('转身离开')
  await line('/结局')
  await line('错过渡轮')
  await line('/汇合')
  await line('林萧沿栈桥走向渡轮。')

  for (let step = 0; step < 5; step += 1) await keyboard.press('Tab')
  await expect(headings).toHaveCount(2)
  await fillScene('旧仓库')
  await line('仓库的门留着一道缝。')
  await cycleFromAction('choice-group')
  await line('在仓库做什么？')
  await line('看监控')
  await line('录像拍到了船长。')
  await jumpTo('选择组 · 在仓库做什么')
  await expect(editor.getByRole('button', { name: /前往跳转目标.*在仓库做什么/ })).toBeVisible()
  await keyboard.press('Enter')
  await cycleFromAction('choice-option')
  await line('再去问保安')
  await jumpTo('码头闸门')
  await chooseAction('前往跳转目标')
  await expect(headings.first()).toHaveClass(/dl-locate-flash/)
  await expect(editor).toBeFocused()
  await chooseAction('返回跳转处')
  await expect(editor.locator('[data-block-type="jump"]').last()).toHaveClass(/dl-locate-flash/)
  await expect(editor).toBeFocused()
  await keyboard.press('Enter')
  await cycleFromAction('choice-option')
  await line('去找船长')
  await line('林萧拿起桌上的钥匙。')
  await line('/汇合')
  await line('船长把缆绳递给林萧。')
  await line('/结局')
  await keyboard.insertText('抵达对岸')

  const saved = async () => (await restoreDrama(store, dramaId)).exportSnapshot()
  const endings = ['错过渡轮', '抵达对岸']
  await expect.poll(async () =>
    (await saved()).episodes.script?.blocks.filter(({ type }) => type === 'interactiveEnd').map(({ text }) => text),
  ).toEqual(endings)
  const snapshot = await saved()
  expect(Object.keys(snapshot.episodes)).toEqual(['script'])
  const { blocks } = snapshot.episodes.script!
  const { groups, options, invalid, depth } = indexChoiceGroups(blocks)
  const [gate, warehouse] = blocks.filter((block) => block.type === 'sceneHeading')
  const [outer, inner, loop] = blocks.filter((block) => block.type === 'choiceGroup')
  const firstOption = groups.get(outer!.blockId)!.options[0]!
  expect(inner?.parentOptionId).toBe(firstOption.blockId)
  expect(options.get(firstOption.blockId)?.end).toBeGreaterThan(groups.get(inner!.blockId)!.join)
  expect(invalid.size).toBe(0)
  expect(depth[blocks.findIndex(({ text }) => text === '保安抬起闸杆。')]).toBe(2)
  expect(depth[blocks.findIndex(({ text }) => text === '林萧沿栈桥走向渡轮。')]).toBe(0)
  expect(depth[blocks.findIndex(({ text }) => text === '船长把缆绳递给林萧。')]).toBe(0)
  expect(warehouse?.setId).toBeTruthy()
  expect(blocks.filter((block) => block.type === 'jump').map(({ target }) => target)).toEqual([
    { kind: 'block', id: loop!.blockId },
    { kind: 'scene', id: gate!.sceneId },
  ])

  await page.reload()
  await expect(editor.locator('[data-block-type="interactive-end"] .dl-interaction-label')).toHaveText(endings)
  await expect(editor.locator('[data-block-type="choice-option"] button')).toHaveCount(0)

  const removable = editor.locator('[data-block-type="choice-option"]').filter({ hasText: '转身离开' })
  const removableId = await removable.getAttribute('data-block-id')
  await removable.hover()
  await expect(page.locator('.dl-block-drag-handle[data-visible="true"]')).toBeVisible()
  await removable.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除选项', exact: true }).click()
  await expect(editor.locator(`[data-block-id="${removableId}"]`)).toHaveCount(0)
  await keyboard.press('ControlOrMeta+z')
  await expect(editor.locator(`[data-block-id="${removableId}"]`)).toHaveCount(1)

  const optionOrder = () => editor.locator('[data-block-type="choice-option"]')
    .evaluateAll((rows) => rows.map((row) => row.textContent))
  const beforeDrag = await optionOrder()
  await removable.hover()
  const handle = page.locator('.dl-block-drag-handle[data-visible="true"]')
  const target = editor.locator('[data-block-type="choice-option"]').filter({ hasText: '翻过围栏' })
  const handleBox = await handle.boundingBox()
  const targetBox = await target.boundingBox()
  expect(handleBox).not.toBeNull()
  expect(targetBox).not.toBeNull()
  await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2)
  await page.mouse.down()
  await page.mouse.move(targetBox!.x + 12, targetBox!.y + 2, { steps: 12 })
  await page.mouse.up()
  await expect.poll(optionOrder).not.toEqual(beforeDrag)
  await keyboard.press('ControlOrMeta+z')
  await expect.poll(optionOrder).toEqual(beforeDrag)
})
