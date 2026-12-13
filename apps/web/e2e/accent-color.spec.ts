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
    onAction: 'rgb(255, 255, 255)',
    tint: 'color(srgb 0.117647 0.25098 0.686275 / 0.14)',
    alternateAccent: '紫色',
    alternateColor: 'rgb(91, 33, 182)',
    rollFrame: 'rgb(168, 121, 8)',
    rollShadow: 'rgb(211, 208, 202)',
    muted: 'rgb(233, 232, 230)',
    neutral: 'rgb(33, 32, 28)',
    rollInk: 'rgb(33, 32, 28)',
    ring: 'rgb(99, 99, 94)',
    menuBackground: 'rgba(32, 16, 0, 0.063)',
    destructive: 'oklch(0.577 0.245 27.325)',
  },
  {
    appearance: '深色',
    mode: 'dark',
    accent: '紫色',
    color: 'rgb(196, 165, 255)',
    onAction: 'rgb(17, 17, 16)',
    tint: 'color(srgb 0.768627 0.647059 1 / 0.14)',
    alternateAccent: '蓝色',
    alternateColor: 'rgb(147, 181, 255)',
    rollFrame: 'rgb(250, 204, 21)',
    rollShadow: 'rgb(28, 33, 30)',
    muted: 'rgb(42, 42, 40)',
    neutral: 'rgb(238, 238, 236)',
    rollInk: 'rgb(231, 238, 233)',
    ring: 'rgb(181, 179, 173)',
    menuBackground: 'rgba(250, 250, 242, 0.137)',
    destructive: 'oklch(0.704 0.191 22.216)',
  },
]

for (const palette of palettes) {
  test(`${palette.appearance}下重点色用于关键操作、聊天和胶片播放指针`, async ({ page, drama }) => {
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
    await expect(general).toHaveCSS('color', palette.neutral)
    await expect(general).toHaveCSS('background-color', palette.menuBackground)
    await choosePreference(page, '重点色', palette.alternateAccent)
    await expect(general).toHaveCSS('color', palette.neutral)
    await expect(general).toHaveCSS('background-color', palette.menuBackground)
    await choosePreference(page, '重点色', palette.accent)
    await about.press('Enter')
    await expect(about).toHaveAttribute('aria-current', 'page')
    await expect(about).toHaveCSS('color', palette.neutral)
    await expect(general).not.toHaveAttribute('aria-current')

    await page.goto('/#/dramas')
    const catalog = page.getByRole('button', { name: '项目库', exact: true })
    await expect(catalog).toHaveAttribute('aria-current', 'page')
    await expect(catalog).toHaveCSS('color', palette.neutral)
    await expect(catalog).toHaveCSS('background-color', palette.menuBackground)
    await page.getByRole('button', { name: '新建项目' }).click()
    const dialog = page.getByRole('dialog', { name: '新建项目' })
    const next = dialog.getByRole('button', { name: '下一步' })
    const name = dialog.getByRole('textbox', { name: '项目名称' })
    await expect(next).toBeDisabled()
    await name.press('Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(name).toBeFocused()
    await expect(name).toHaveCSS('border-top-color', palette.ring)
    await name.fill('重点色测试')
    await expect(next).toBeEnabled()
    await expect(next).toHaveCSS('background-color', palette.color)
    await dialog.getByRole('button', { name: '取消' }).click()

    await page.getByRole('button', { name: `项目 ${drama.name} 操作` }).click()
    await page.getByTestId('script-delete-item').click()
    const deleteDialog = page.getByTestId('script-delete-dialog')
    await expect(deleteDialog.getByTestId('script-delete-confirm')).toBeDisabled()
    await expect(deleteDialog.getByTestId('script-delete-confirm')).toHaveCSS('color', palette.destructive)
    await deleteDialog.getByRole('button', { name: '取消' }).click()

    await page.getByRole('button', { name: `项目 ${drama.name} 操作` }).click()
    await page.getByRole('menuitem', { name: '重命名' }).click()
    const rename = page.getByRole('dialog', { name: '重命名项目' })
    const renameInput = rename.getByRole('textbox', { name: '项目名称' })
    const save = rename.getByRole('button', { name: '保存' })
    await renameInput.press('Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(renameInput).toBeFocused()
    await expect(renameInput).toHaveCSS('border-top-color', palette.ring)
    await renameInput.clear()
    await expect(save).toBeDisabled()
    await expect(save).toHaveCSS('background-color', palette.neutral)
    const renamed = `${drama.name} 已重命名`
    await renameInput.fill(renamed)
    await expect(save).toHaveCSS('background-color', palette.neutral)
    await renameInput.press('Enter')
    await expect(page.getByRole('button', { name: `打开项目 ${renamed}` })).toBeVisible()

    await page.goto(`/#/dramas/${drama.id}/script`)
    const writing = page.getByRole('button', { name: '故事', exact: true })
    await expect(writing).toHaveAttribute('aria-current', 'page')
    await expect.poll(() => writing.evaluate((node) => getComputedStyle(node, '::after').backgroundColor))
      .toBe(palette.neutral)

    const writingModes = page.getByTestId('script-subnav')
    const blueprint = writingModes.getByRole('tab', { name: '蓝图' })
    await blueprint.press('Enter')
    await expect(blueprint).toHaveAttribute('aria-selected', 'true')
    await expect(blueprint).toHaveCSS('color', palette.neutral)
    await expect(page.getByTestId('film-blueprint-view')).toBeVisible()
    await writingModes.getByRole('tab', { name: '分镜' }).click()
    await page.getByRole('tab', { name: zhCN.storyboard.tabs.board }).click()
    await expect(page.getByRole('button', { name: zhCN.storyboard.board.autoStoryboard }).first())
      .toHaveCSS('background-color', palette.color)
    const scene = page.getByTestId('dl-outline').getByRole('button').first()
    await scene.press('Enter')
    await expect(scene).toHaveAttribute('aria-current', 'true')
    await expect(scene).toHaveCSS('color', palette.neutral)
    const canvas = page.getByTestId('storyboard-page').getByRole('tab', { name: '画布' })
    await expect(canvas).toHaveAttribute('aria-selected', 'true')
    await expect(canvas).toHaveCSS('color', palette.neutral)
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
      const stop = page.getByRole('button', { name: '停止' })
      await expect(stop).toHaveCSS('background-color', palette.color)
      const stopIcon = stop.locator('svg')
      await expect(stopIcon).toHaveCSS('color', palette.onAction)
      await expect(stopIcon).toHaveCSS('opacity', '1')
      const bubble = page.getByTestId('dl-user-text').filter({ hasText: '重点色测试' })
      await expect(bubble).toHaveCSS('background-color', palette.tint)
      await expect(bubble).toHaveCSS('color', palette.neutral)
    } finally {
      releaseChat.resolve()
    }
    await expect(send).toBeDisabled()

    const history = page.getByRole('button', { name: zhCN.agent.history.toggle })
    await history.click()
    const activeSession = page.getByTestId('pi-session-list').locator('[aria-current="true"]')
    await expect(activeSession).toHaveCSS('color', palette.neutral)
    const otherSession = page.getByTestId('pi-session-accent-session-1')
    await otherSession.getByRole('button', { name: '镜头讨论', exact: true }).click()
    await history.click()
    await expect(otherSession).toHaveAttribute('aria-current', 'true')
    await expect(otherSession).toHaveCSS('color', palette.neutral)
    await history.click()

    await page.goto(`/#/dramas/${drama.id}/characters`)
    const newCharacter = page.getByTestId('characters-view').getByRole('button', { name: '新建角色' }).first()
    await expect(newCharacter).toHaveCSS('background-color', palette.color)
    await newCharacter.click()
    const drawer = page.getByTestId('entity-edit-drawer')
    await drawer.getByRole('textbox', { name: '角色名称' }).fill('重点色角色')
    const saveCharacter = drawer.getByRole('button', { name: '创建角色' })
    await expect(saveCharacter).toHaveCSS('background-color', palette.color)
    await saveCharacter.click()
    await expect(page.getByTestId(/^entity-card-/).filter({ hasText: '重点色角色' })).toBeVisible()
    const characterTabs = page.getByTestId('characters-view')
    const relations = characterTabs.getByRole('tab', { name: zhCN.entity.views.tabs.relations })
    await relations.click()
    await expect(relations).toHaveAttribute('aria-selected', 'true')
    await expect(relations).toHaveCSS('color', palette.neutral)

    await page.goto('/#/media')
    const mediaFilter = page.getByRole('button', { name: zhCN.media.library.filters.single, exact: true })
    await mediaFilter.click()
    await expect(mediaFilter).toHaveAttribute('aria-pressed', 'true')
    await expect(mediaFilter).toHaveCSS('color', palette.ring)

    await page.goto(`/#/dramas/${drama.id}/production`)
    const addFirstRoll = page.getByTestId('production-no-roll').getByRole('button')
    await expect(addFirstRoll).toHaveCSS('background-color', palette.color)
    await addFirstRoll.click()
    const shootStatus = page.getByTestId(/^flow-shoot-node-.*-title-row$/).getByTestId(/^flow-shoot-status-/)
    await expect(shootStatus).toHaveText(/缺 \d+ 项/)
    await shootStatus.hover()
    await expect(page.getByTestId(/^flow-shoot-missing-/)).toContainText(zhCN.production.prereq.needShotImage)
    const addRoll = page.getByTestId('production-add-roll')
    await page.getByTestId(/^flow-shot-list-/).hover()
    const addShot = page.getByRole('button', { name: zhCN.production.nodes.addShot, exact: true })
    const zoom = page.getByRole('slider', { name: zhCN.production.roll.zoom })
    await expect(addRoll).toHaveCSS('color', palette.rollInk)
    const neutralAddShotBackground = await addShot.evaluate((element) => getComputedStyle(element).backgroundColor)
    expect([palette.neutral, 'rgba(0, 0, 0, 0)']).toContain(neutralAddShotBackground)
    const [zoomTrack, rollForeground] = await zoom.evaluate((element) => {
      const style = getComputedStyle(element)
      return [style.getPropertyValue('--roll-zoom-track'), style.getPropertyValue('--roll-foreground')]
    })
    expect(zoomTrack).toContain(rollForeground)
    const productionScene = page.getByTestId('scene-rail').locator('[aria-current="true"]')
    await expect(productionScene).toHaveCSS('color', palette.neutral)
    const roll = page.getByTestId('roll-strip').locator('[aria-current="true"]')
    await expect(roll).toHaveCSS('border-top-color', palette.rollFrame)
    await expect(roll).toHaveCSS('border-top-width', '2px')
    for (const side of ['::before', '::after']) {
      await expect.poll(() => roll.evaluate((element, pseudo) => getComputedStyle(element, pseudo).backgroundColor, side))
        .toBe(palette.rollFrame)
    }
    const preview = roll.getByTestId(/^roll-select-/)
    const placeholderGradient = await preview.evaluate((element) => getComputedStyle(element).backgroundImage)
    expect(placeholderGradient).toMatch(/^radial-gradient\(/)
    expect(placeholderGradient).toContain(palette.rollShadow)
    const playhead = page.locator('.roll-timeline-playhead')
    const playheadHandle = page.getByTestId('roll-playhead-handle')
    const playheadHandleColor = () => playheadHandle.evaluate((element) => getComputedStyle(element, '::before').backgroundColor)
    await expect(playhead).toHaveCSS('background-color', palette.color)
    await expect.poll(playheadHandleColor).toBe(palette.color)
    const node = page.getByTestId('production-flow').locator('.react-flow__node').first()
    await node.press('Enter')
    await expect(node).toHaveClass(/\bselected\b/)
    await expect.poll(() => node.locator('.dl-flow-card').first().evaluate((card) => getComputedStyle(card).boxShadow))
      .toContain(palette.ring + ' 0px 0px 0px 2px')

    const settings = await page.context().newPage()
    try {
      await settings.goto('/#/settings')
      await choosePreference(settings, '重点色', palette.alternateAccent)
      await expect(playhead).toHaveCSS('background-color', palette.alternateColor)
      await expect.poll(playheadHandleColor).toBe(palette.alternateColor)
      await expect(addRoll).toHaveCSS('color', palette.rollInk)
      await expect(addShot).toHaveCSS('background-color', neutralAddShotBackground)
      await expect(zoom).toHaveCSS('--roll-zoom-track', zoomTrack)
      await expect(roll).toHaveCSS('border-top-color', palette.rollFrame)
      await expect(preview).toHaveCSS('background-image', placeholderGradient)
      await choosePreference(settings, '重点色', palette.accent)
      await expect(playhead).toHaveCSS('background-color', palette.color)
    } finally {
      await settings.close()
    }

    await page.goto(`/#/dramas/${drama.id}/stage`)
    const stageLabels = zhCN.stage.views.drama
    await page.getByRole('button', { name: stageLabels.newScene, exact: true }).first().click()
    const stageDialog = page.getByRole('dialog')
    await stageDialog.getByRole('textbox', { name: stageLabels.nameLabel }).fill('提醒测试')
    await stageDialog.getByRole('button', { name: stageLabels.createSubmit }).click()
    const notice = page.locator('[data-sonner-toast][data-type="success"]')
    await expect(notice).toHaveCSS('color', palette.neutral)
    await expect(notice.locator('[data-icon] svg')).toHaveCSS('color', palette.color)

    await page.goto('/#/settings')
    await choosePreference(page, '重点色', '默认')
    await page.goto('/#/dramas')
    await page.getByRole('button', { name: '新建项目' }).click()
    await name.fill('默认重点色')
    await expect(next).toBeEnabled()
    await expect(next).toHaveCSS('background-color', palette.neutral)
  })
}

test('摄影棚导入按钮和时间戳同步重点色，选中态保持中性色', async ({ context, page, request, drama }) => {
  await context.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.emulateMedia({ colorScheme: 'dark' })
  const created = await request.post(`/api/dramas/${drama.id}/scenes3d`, { data: { name: '重点色摄影棚' } })
  expect(created.ok()).toBe(true)
  const { scene } = await created.json() as { scene: { id: string } }
  await page.goto(`/#/dramas/${drama.id}/stage/${scene.id}`)
  const editor = page.getByTestId('stage-editor')
  await editor.getByRole('button', { name: '添加相机', exact: true }).click({ timeout: 20_000 })
  await editor.getByRole('region', { name: '场景对象', exact: true }).getByRole('listitem').last().click()
  const timeline = editor.locator('[data-panel-id="sequenceEditor"]')
  await expect(timeline).toBeVisible()
  const expandTimeline = editor.getByRole('button', { name: '展开时间轴' })
  if (await expandTimeline.isVisible()) await expandTimeline.click()
  const stamp = timeline.locator('.full-unit').first()
  const timeReadout = timeline.getByText(/^00:00:00\s*\/\s*00:10:00/)
  await expect(stamp).toHaveCSS('color', 'rgb(238, 238, 236)')
  await expect(timeReadout).toHaveCSS('color', 'rgb(238, 238, 236)')
  const getStudioColor = (name: string) => editor.evaluate(
    (node, property) => getComputedStyle(node).getPropertyValue(property).trim(), name,
  )
  await expect.poll(() => getStudioColor('--cs-theme-accent')).toBe('#eeeeec')
  const neutralNumericColor = await getStudioColor('--cs-theme-selected-border')
  const neutralSelectionBackground = await getStudioColor('--cs-theme-selected-background')

  const settings = await context.newPage()
  await settings.goto('/#/settings')
  await editor.getByRole('button', { name: '添加模型', exact: true }).click()
  await page.getByTestId('native-model-file-input').setInputFiles({
    name: 'accent-check.gltf', mimeType: 'model/gltf+json', buffer: Buffer.from('{"asset":{"version":"2.0"}}'),
  })
  const picker = page.getByRole('dialog', { name: zhCN.stage.modelPicker.title })
  const importModel = picker.getByRole('button', {
    name: zhCN.stage.modelPicker.importModel,
    exact: true,
  })
  await expect(importModel).toHaveCSS('background-color', 'rgb(238, 238, 236)')
  await choosePreference(settings, '重点色', '蓝色')
  await expect(importModel).toHaveCSS('background-color', 'rgb(147, 181, 255)')
  await expect(stamp).toHaveCSS('color', 'rgb(147, 181, 255)')
  await expect(timeReadout).toHaveCSS('color', 'rgb(147, 181, 255)')
  await expect.poll(() => getStudioColor('--cs-theme-accent')).toBe('#eeeeec')
  expect(await getStudioColor('--cs-theme-selected-border')).toBe(neutralNumericColor)
  expect(await getStudioColor('--cs-theme-selected-background')).toBe(neutralSelectionBackground)
  await choosePreference(settings, '重点色', '默认')
  await expect(importModel).toHaveCSS('background-color', 'rgb(238, 238, 236)')
  await expect(stamp).toHaveCSS('color', 'rgb(238, 238, 236)')
  await expect(timeReadout).toHaveCSS('color', 'rgb(238, 238, 236)')
  await page.keyboard.press('Escape')

  await page.goto('/#/settings')
  await choosePreference(settings, '重点色', '紫色')
  await expect(page.getByRole('combobox', { name: '重点色' })).toContainText('紫色')
})
