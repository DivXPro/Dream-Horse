import { randomUUID } from 'node:crypto'
import { expect, test as base, type Page } from '@playwright/test'
import { attachPersistence, createDramaSession, createHttpDramaStore, seedFeatureFilm } from '@dreamloom/script-core'
import { zhCN } from '../src/i18n/locales/zh-CN.js'

const test = base.extend<{ drama: { id: string; name: string } }>({
  drama: async ({ request, baseURL }, use) => {
    const name = `重点色测试 ${randomUUID()}`
    const created = await request.post('/api/dramas', { data: { name, medium: 'film' } })
    expect(created.ok()).toBe(true)
    const { id } = await created.json() as { id: string }
    try {
      const session = createDramaSession({ ...seedFeatureFilm(), dramaId: id })
      const store = createHttpDramaStore(new URL('/api', baseURL).href, id, fetch)
      await attachPersistence(session, store).flush()
      await use({ id, name })
    } finally {
      await request.delete(`/api/dramas/${id}`)
    }
  },
})

async function choosePreference(page: Page, name: string, option: string) {
  await page.getByRole('combobox', { name }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

const palettes = [
  {
    appearance: '浅色',
    mode: 'light',
    accent: '蓝色',
    color: 'rgb(30, 64, 175)',
    alternateAccent: '紫色',
    alternateColor: 'rgb(91, 33, 182)',
    muted: 'rgb(233, 232, 230)',
    neutral: 'rgb(33, 32, 28)',
    destructive: 'oklch(0.577 0.245 27.325)',
  },
  {
    appearance: '深色',
    mode: 'dark',
    accent: '紫色',
    color: 'rgb(196, 165, 255)',
    alternateAccent: '蓝色',
    alternateColor: 'rgb(147, 181, 255)',
    muted: 'rgb(42, 42, 40)',
    neutral: 'rgb(238, 238, 236)',
    destructive: 'oklch(0.704 0.191 22.216)',
  },
]

for (const palette of palettes) {
  test(`${palette.appearance}下重点色覆盖主操作、导航和画布选中态`, async ({ page, drama }) => {
    await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
    const agentPath = `**/api/dramas/${drama.id}/agent`
    const sessions = ['剧情讨论', '镜头讨论'].map((title, index) => ({
      id: `accent-session-${index}`, dramaId: drama.id, title, provider: 'mock', model: 'mock',
      pinnedAt: null, archivedAt: null, createdAt: index + 1, updatedAt: index + 1,
    }))
    await page.route(`${agentPath}/providers`, (route) => route.fulfill({
      json: { providers: [{ id: 'mock', capabilities: { models: ['mock'], toolCalling: true } }], defaultProvider: 'mock' },
    }))
    await page.route(`${agentPath}/sessions`, (route) => route.fulfill({ json: { sessions } }))
    await page.route(`${agentPath}/sessions/*/messages`, (route) => route.fulfill({ json: { messages: [] } }))
    await page.goto('/#/settings')
    await choosePreference(page, '重点色', palette.accent)
    await choosePreference(page, '外观', palette.appearance)
    const accent = page.getByRole('combobox', { name: '重点色' })
    await expect(accent).toContainText(palette.accent)
    await page.reload()
    await expect(accent).toContainText(palette.accent)
    await expect(page.locator('html')).toHaveClass(palette.mode)

    const settingsNav = page.getByRole('navigation', { name: '设置' })
    const general = settingsNav.getByRole('button', { name: '通用' })
    const about = settingsNav.getByRole('button', { name: '关于' })
    await expect(general).toHaveAttribute('aria-current', 'page')
    await expect(general).toHaveCSS('color', palette.color)
    await choosePreference(page, '重点色', palette.alternateAccent)
    await expect(general).toHaveCSS('color', palette.alternateColor)
    await choosePreference(page, '重点色', palette.accent)
    await about.press('Enter')
    await expect(about).toHaveAttribute('aria-current', 'page')
    await expect(about).toHaveCSS('color', palette.color)
    await expect(general).not.toHaveAttribute('aria-current')
    await expect(general).not.toHaveCSS('color', palette.color)

    await page.goto('/#/dramas')
    const catalog = page.getByRole('button', { name: '剧目库', exact: true })
    await expect(catalog).toHaveAttribute('aria-current', 'page')
    await expect(catalog).toHaveCSS('color', palette.color)
    await page.getByRole('button', { name: '新建剧目' }).click()
    const dialog = page.getByRole('dialog', { name: '新建剧目' })
    const create = dialog.getByRole('button', { name: '创建并进入' })
    const name = dialog.getByRole('textbox', { name: '剧目名称' })
    await expect(create).toBeDisabled()
    await name.press('Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(name).toBeFocused()
    await expect(name).toHaveCSS('border-top-color', palette.color)
    await name.fill('重点色测试')
    await expect(create).toBeEnabled()
    await expect(create).toHaveCSS('background-color', palette.color)
    await dialog.getByRole('button', { name: '取消' }).click()

    await page.getByRole('button', { name: `剧目 ${drama.name} 操作` }).click()
    await page.getByTestId('script-delete-item').click()
    const deleteDialog = page.getByTestId('script-delete-dialog')
    await expect(deleteDialog.getByTestId('script-delete-confirm')).toBeDisabled()
    await expect(deleteDialog.getByTestId('script-delete-confirm')).toHaveCSS('color', palette.destructive)
    await deleteDialog.getByRole('button', { name: '取消' }).click()

    await page.getByRole('button', { name: `剧目 ${drama.name} 操作` }).click()
    await page.getByRole('menuitem', { name: '重命名' }).click()
    const rename = page.getByRole('dialog', { name: '重命名剧目' })
    const renameInput = rename.getByRole('textbox', { name: '剧目名称' })
    const save = rename.getByRole('button', { name: '保存' })
    await renameInput.press('Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(renameInput).toBeFocused()
    await expect(renameInput).toHaveCSS('border-top-color', palette.color)
    await renameInput.clear()
    await expect(save).toBeDisabled()
    await expect(save).toHaveCSS('background-color', palette.neutral)
    const renamed = `${drama.name} 已重命名`
    await renameInput.fill(renamed)
    await expect(save).toHaveCSS('background-color', palette.color)
    await renameInput.press('Enter')
    await expect(page.getByRole('button', { name: `打开剧目 ${renamed}` })).toBeVisible()

    await page.goto(`/#/dramas/${drama.id}/script`)
    const writing = page.getByRole('button', { name: '编剧', exact: true })
    await expect(writing).toHaveAttribute('aria-current', 'page')
    await expect.poll(() => writing.evaluate((node) => getComputedStyle(node, '::after').backgroundColor))
      .toBe(palette.color)

    const writingModes = page.getByTestId('script-subnav')
    const blueprint = writingModes.getByRole('tab', { name: '蓝图' })
    await blueprint.press('Enter')
    await expect(blueprint).toHaveAttribute('aria-selected', 'true')
    await expect(blueprint).toHaveCSS('color', palette.color)
    await expect(page.getByTestId('film-blueprint-view')).toBeVisible()
    await writingModes.getByRole('tab', { name: '分镜' }).click()
    const scene = page.getByTestId('dl-outline').getByRole('button').first()
    await scene.press('Enter')
    await expect(scene).toHaveAttribute('aria-current', 'true')
    await expect(scene).toHaveCSS('color', palette.color)
    const canvas = page.getByTestId('storyboard-page').getByRole('tab', { name: '画布' })
    await expect(canvas).toHaveAttribute('aria-selected', 'true')
    await expect(canvas).toHaveCSS('color', palette.color)
    await expect(page.getByRole('button', { name: zhCN.storyboard.canvas.addShot })).toHaveCSS('background-color', palette.color)
    await writingModes.getByRole('tab', { name: '剧本' }).click()

    await page.getByRole('button', { name: zhCN.agent.openChat, exact: true }).click()
    const send = page.getByRole('button', { name: '发送' })
    await expect(send).toBeDisabled()
    await expect(send).toHaveCSS('background-color', palette.muted)
    await page.getByTestId('pi-panel').getByRole('textbox').fill('重点色测试')
    await expect(send).toBeEnabled()
    await expect(send).toHaveCSS('background-color', palette.color)
    const releaseChat = Promise.withResolvers<void>()
    await page.route(`${agentPath}/chat`, async (route) => {
      await releaseChat.promise
      const chunks = [
        { type: 'start', messageId: 'accent-answer' }, { type: 'text-start', id: 'text' },
        { type: 'text-delta', id: 'text', delta: '已收到' }, { type: 'text-end', id: 'text' },
        { type: 'finish', finishReason: 'stop' },
      ]
      await route.fulfill({
        headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
        body: chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join(''),
      })
    })
    try {
      await send.click()
      await expect(page.getByRole('button', { name: '停止' })).toHaveCSS('background-color', palette.neutral)
    } finally {
      releaseChat.resolve()
    }
    await expect(send).toBeDisabled()

    const history = page.getByRole('button', { name: zhCN.agent.history.toggle })
    await history.click()
    const activeSession = page.getByTestId('pi-session-list').locator('[aria-current="true"]')
    await expect(activeSession).toHaveCSS('color', palette.color)
    const otherSession = page.getByTestId('pi-session-accent-session-1')
    await otherSession.getByRole('button', { name: '镜头讨论', exact: true }).click()
    await history.click()
    await expect(otherSession).toHaveAttribute('aria-current', 'true')
    await expect(otherSession).toHaveCSS('color', palette.color)
    await history.click()

    await page.goto(`/#/dramas/${drama.id}/characters`)
    const newCharacter = page.getByTestId('characters-view').getByRole('button', { name: '新建角色' }).first()
    await expect(newCharacter).toHaveCSS('background-color', palette.color)
    await newCharacter.click()
    const drawer = page.getByTestId('entity-edit-drawer')
    await drawer.getByRole('textbox', { name: '角色名称' }).fill('重点色角色')
    const saveCharacter = drawer.getByRole('button', { name: '保存' })
    await expect(saveCharacter).toHaveCSS('background-color', palette.color)
    await saveCharacter.click()
    await expect(page.getByTestId(/^entity-card-/).filter({ hasText: '重点色角色' })).toBeVisible()
    const characterTabs = page.getByTestId('characters-view')
    const relations = characterTabs.getByRole('tab', { name: zhCN.entity.views.tabs.relations })
    await relations.click()
    await expect(relations).toHaveAttribute('aria-selected', 'true')
    await expect(relations).toHaveCSS('color', palette.color)

    await page.goto('/#/media')
    const mediaFilter = page.getByRole('button', { name: zhCN.media.library.filters.single, exact: true })
    await mediaFilter.click()
    await expect(mediaFilter).toHaveAttribute('aria-pressed', 'true')
    await expect(mediaFilter).toHaveCSS('color', palette.color)

    await page.goto(`/#/dramas/${drama.id}/production`)
    await page.getByTestId('production-no-roll').getByRole('button').click()
    const productionScene = page.getByTestId('scene-rail').locator('[aria-current="true"]')
    await expect(productionScene).toHaveCSS('color', palette.color)
    const roll = page.getByTestId('roll-strip').locator('[aria-current="true"]')
    await expect.poll(() => roll.evaluate((frame) => getComputedStyle(frame).boxShadow))
      .toContain(palette.color + ' 0px 0px 0px 2px')
    const node = page.getByTestId('production-flow').locator('.react-flow__node').first()
    await node.press('Enter')
    await expect(node).toHaveClass(/\bselected\b/)
    await expect.poll(() => node.locator('.dl-flow-card').first().evaluate((card) => getComputedStyle(card).boxShadow))
      .toContain(palette.color + ' 0px 0px 0px 2px')

    await page.goto('/#/settings')
    await choosePreference(page, '重点色', '默认')
    await expect(general).toHaveCSS('color', palette.neutral)
    await page.goto('/#/dramas')
    await expect(catalog).toHaveCSS('color', palette.neutral)
    await page.getByRole('button', { name: `剧目 ${renamed} 操作` }).click()
    await page.getByRole('menuitem', { name: '重命名' }).click()
    await expect(save).toBeEnabled()
    await expect(save).toHaveCSS('background-color', palette.neutral)
    await rename.getByRole('button', { name: '取消' }).click()
  })
}

test('摄影棚同步另一页面设置的重点色并保持数值输入颜色', async ({ context, page, request, drama }) => {
  await context.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.emulateMedia({ colorScheme: 'dark' })
  const created = await request.post(`/api/dramas/${drama.id}/scenes3d`, { data: { name: '重点色摄影棚' } })
  expect(created.ok()).toBe(true)
  const { scene } = await created.json() as { scene: { id: string } }
  await page.goto(`/#/dramas/${drama.id}/stage/${scene.id}`)
  const editor = page.getByTestId('stage-editor')
  await expect(editor.getByRole('button', { name: '添加相机', exact: true })).toBeVisible()
  const getStudioColor = (name: string) => editor.evaluate(
    (node, property) => getComputedStyle(node).getPropertyValue(property).trim(), name,
  )
  await expect.poll(() => getStudioColor('--cs-theme-accent')).toBe('#eeeeec')
  const neutralNumericColor = await getStudioColor('--cs-theme-selected-border')

  const settings = await context.newPage()
  await settings.goto('/#/settings')
  await choosePreference(settings, '重点色', '蓝色')
  await expect.poll(() => getStudioColor('--cs-theme-accent')).toBe('#93b5ff')
  expect(await getStudioColor('--cs-theme-selected-border')).toBe(neutralNumericColor)
  await editor.getByRole('button', { name: '添加模型', exact: true }).click()
  await page.getByTestId('native-model-file-input').setInputFiles({
    name: 'accent-check.gltf', mimeType: 'model/gltf+json', buffer: Buffer.from('{"asset":{"version":"2.0"}}'),
  })
  const picker = page.getByRole('dialog', { name: zhCN.stage.modelPicker.title })
  await expect(picker.getByRole('button', { name: zhCN.stage.modelPicker.importModel })).toHaveCSS('background-color', 'rgb(147, 181, 255)')
  await page.keyboard.press('Escape')
  await editor.getByRole('button', { name: '添加相机', exact: true }).click()
  await expect(editor.getByRole('region', { name: '场景对象', exact: true }).getByRole('listitem').last()).toBeVisible()

  await page.reload()
  await expect(editor.getByRole('button', { name: '添加相机', exact: true })).toBeVisible()
  await expect.poll(() => getStudioColor('--cs-theme-accent')).toBe('#93b5ff')
  await choosePreference(settings, '重点色', '默认')
  await expect.poll(() => getStudioColor('--cs-theme-accent')).toBe('#eeeeec')
  await page.goto('/#/settings')
  await choosePreference(settings, '重点色', '紫色')
  await expect(page.getByRole('combobox', { name: '重点色' })).toContainText('紫色')
})
