import { expect, test } from '@playwright/test'

type PropDto = { id: string; name: string }

/**
 * 道具引用真实浏览器验收：共享 dreamloom 中新建临时 episode，道具全部独立，
 * 不依赖或改写既有播种内容。所有正文/分镜变化均经 contenteditable、@
 * 弹层和抽屉完成；request 只读 server 作为落库门。最后通过 UI
 * 删除临时 episode 和本 spec 创建的道具。
 *
 * 中文 IME 需要操作系统输入法人工验收；本 spec 不用合成 composition 事件
 * 冒充真实输入法。亮/暗主题、reduced-motion、弹层翻转和 React Flow nodrag
 * 则在实际 Chromium 中检查。
 */
test('道具引用：剧本/制片分镜全生命周期与真实浏览器边界', async ({ page, request }, testInfo) => {
  test.setTimeout(240_000)
  const dramaId = 'dreamloom'
  const runId = Math.random().toString(36).slice(2, 8)
  const primaryName = `青铜钥匙${runId}`
  const renamedPrimary = `更名青铜钥匙${runId}`
  const secondaryName = `银色罗盘${runId}`
  const savedSecondaryName = `抽屉改名银色罗盘${runId}`
  const cancelledName = `取消道具${runId}`
  const longName = `一把名字特别特别长用于验证候选列表省略显示的古董黄铜手提灯${runId}`

  let episodeId = ''
  let episodeTitle = ''
  let episodeDeleted = false
  let cleanupDone = false
  const createdPropIds = new Set<string>()

  const serverProps = async (): Promise<PropDto[]> => {
    const res = await request.get(`/api/dramas/${dramaId}/props`)
    if (!res.ok()) throw new Error(`GET props failed: ${res.status}`)
    return ((await res.json()) as { props: PropDto[] }).props
  }
  const updateCount = async (): Promise<number> => {
    const res = await request.get(`/api/dramas/${dramaId}/updates/meta`)
    if (!res.ok()) return -1
    return ((await res.json()) as { count: number }).count
  }
  const waitForUpdateFlushAfter = async (baseline: number): Promise<void> => {
    expect(baseline).toBeGreaterThanOrEqual(0)
    let previous = -1
    await expect
      .poll(
        async () => {
          const current = await updateCount()
          const flushed = current > baseline && current === previous
          previous = current
          return flushed
        },
        { timeout: 10_000, intervals: [700] },
      )
      .toBe(true)
  }
  const collapsedCaretRect = async (): Promise<{ left: number; top: number; bottom: number } | null> =>
    page.evaluate(() => {
      const selection = window.getSelection()
      if (!selection || selection.rangeCount === 0) return null
      const range = selection.getRangeAt(0).cloneRange()
      range.collapse(true)
      const rect = range.getBoundingClientRect()
      return { left: rect.left, top: rect.top, bottom: rect.bottom }
    })
  const waitForOwnedNewProp = async (beforeIds: Set<string>, name: string): Promise<string> => {
    let createdId = ''
    await expect
      .poll(
        async () => {
          const created = (await serverProps()).find(
            (prop) => prop.name === name && !beforeIds.has(prop.id),
          )
          // 在 server 首次观察到持久化时立即认领；后续任何断言失败都可清理由本运行创建的 ID。
          if (created && !createdId) {
            createdId = created.id
            createdPropIds.add(created.id)
          }
          return createdId
        },
        { timeout: 10_000 },
      )
      .toBeTruthy()
    return createdId
  }
  const openScript = async () => {
    await page.getByRole('button', { name: '编剧', exact: true }).click()
    await expect(page.getByTestId('script-view')).toBeVisible()
    if (episodeId && !page.url().includes(`/episodes/${episodeId}`)) {
      await page.getByTestId(`episode-item-${episodeId}`).click()
    }
    if (episodeId) {
      await expect(page).toHaveURL(new RegExp(`/episodes/${episodeId}$`))
    }
  }
  const openProps = async () => {
    await page
      .getByRole('navigation', { name: '剧目模块导航' })
      .getByRole('button', { name: /^道具/ })
      .click()
    await expect(page.getByTestId('props-view')).toBeVisible()
    await page.getByRole('tab', { name: '总览' }).click()
  }
  const openProduction = async () => {
    await page.getByRole('button', { name: '制片', exact: true }).click()
    await expect(page.getByTestId('production-view')).toBeVisible()
    await page.getByRole('combobox', { name: '选择剧集' }).click()
    await page.getByRole('option', { name: episodeTitle, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/production/${episodeId}(?:/|$)`))
    await expect(
      page.getByRole('combobox', { name: '选择剧集' }).locator('span').first(),
    ).toHaveText(episodeTitle)
  }
  const createPropFromLibrary = async (name: string): Promise<PropDto> => {
    const beforeIds = new Set((await serverProps()).map((prop) => prop.id))
    await page.getByTestId('props-view').getByRole('button', { name: '新建道具' }).first().click()
    const drawer = page.getByTestId('entity-edit-drawer')
    await expect(drawer).toBeVisible()
    await page.getByLabel('道具名称').fill(name)
    await drawer.getByRole('button', { name: '保存' }).click()
    const id = await waitForOwnedNewProp(beforeIds, name)
    await expect(drawer).toBeHidden()
    return { id, name }
  }
  const editPropFromLibrary = async (id: string) => {
    const card = page.getByTestId(`entity-card-${id}`)
    await expect(card).toBeVisible()
    await card.getByRole('button', { name: '编辑' }).click()
    const drawer = page.getByTestId('entity-edit-drawer')
    await expect(drawer).toBeVisible()
    return drawer
  }
  const deletePropFromLibrary = async (id: string) => {
    const drawer = await editPropFromLibrary(id)
    await drawer.getByRole('button', { name: '删除' }).click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await expect(drawer).toBeHidden()
    await expect
      .poll(async () => (await serverProps()).some((prop) => prop.id === id), { timeout: 10_000 })
      .toBe(false)
    createdPropIds.delete(id)
  }
  const setTheme = async (name: '浅色' | '深色') => {
    await page.getByTestId('account-menu-trigger').click()
    await page.getByRole('menuitem', { name: '外观' }).hover()
    await page.getByRole('menuitemradio', { name }).click()
  }
  const deleteTemporaryEpisode = async () => {
    if (!episodeId || episodeDeleted) return
    await page.getByRole('button', { name: '编剧', exact: true }).click()
    await expect(page.getByTestId('script-view')).toBeVisible()
    const item = page.getByTestId(`episode-item-${episodeId}`)
    if ((await item.count()) === 0) {
      episodeDeleted = true
      return
    }
    await item.click()
    const baseline = await updateCount()
    expect(baseline).toBeGreaterThanOrEqual(0)
    const row = item.locator('xpath=..')
    await row.getByTestId('episode-menu').click()
    await page.getByRole('menuitem', { name: '删除本集' }).click()
    const dialog = page.getByTestId('episode-delete-dialog')
    await expect(dialog).toBeVisible()
    await page.getByTestId('episode-delete-confirm').click()
    await expect(page).toHaveURL(/#\/dramas\/dreamloom\/episodes\/episode_[A-Za-z0-9]+$/)
    const destinationId = page.url().match(/episodes\/(episode_[A-Za-z0-9]+)$/)?.[1] ?? ''
    expect(destinationId).not.toBe('')
    expect(destinationId).not.toBe(episodeId)
    await waitForUpdateFlushAfter(baseline)
    await page.reload()
    await expect(page.getByTestId(`episode-item-${destinationId}`)).toBeVisible()
    await expect(page.getByTestId(`episode-item-${episodeId}`)).toHaveCount(0)
    episodeDeleted = true
  }
  const dismissBlockingEntityOverlays = async () => {
    const confirmation = page.getByRole('alertdialog').last()
    const drawer = page.getByTestId('entity-edit-drawer')
    // 最多处理“确认框 + 抽屉”两层及一次重试；绝不点击确认删除来解除遮罩。
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (await confirmation.isVisible().catch(() => false)) {
        await page.keyboard.press('Escape').catch(() => {})
        await expect(confirmation).toBeHidden({ timeout: 1_000 }).catch(() => {})
        continue
      }
      if (await drawer.isVisible().catch(() => false)) {
        const close = drawer.getByRole('button', { name: 'Close' })
        if (await close.isVisible().catch(() => false)) {
          await close.click({ timeout: 1_000 }).catch(() => {})
        } else {
          await page.keyboard.press('Escape').catch(() => {})
        }
        await expect(drawer).toBeHidden({ timeout: 1_000 }).catch(() => {})
        continue
      }
      return
    }
  }
  const cleanup = async () => {
    if (page.isClosed()) return
    await dismissBlockingEntityOverlays()
    const remaining = (await serverProps()).filter((prop) => createdPropIds.has(prop.id))
    if (remaining.length > 0) {
      await page.getByRole('button', { name: '编剧', exact: true }).click()
      await expect(page.getByTestId('script-view')).toBeVisible()
      await openProps()
      for (const prop of remaining) await deletePropFromLibrary(prop.id)
    }
    await deleteTemporaryEpisode()
  }

  try {
    // ── 独立道具 + 独立临时 episode ───────────────────────────────────────
    await page.goto('/#/dramas/dreamloom/props')
    await expect(page.getByTestId('props-view')).toBeVisible()
    const primary = await createPropFromLibrary(primaryName)
    const longProp = await createPropFromLibrary(longName)
    expect(longProp.id).not.toBe(primary.id)

    await page.getByRole('button', { name: '编剧', exact: true }).click()
    await expect(page.getByTestId('script-view')).toBeVisible()
    await page.getByTestId('episode-create').click()
    episodeId = page.url().match(/episodes\/(episode_[A-Za-z0-9]+)/)?.[1] ?? ''
    expect(episodeId).not.toBe('')
    episodeTitle = (await page.getByTestId(`episode-item-${episodeId}`).innerText()).trim()
    expect(episodeTitle).not.toBe('')
    const action = page.locator('[data-block-type="action"]').first()
    await expect(action).toHaveCount(1)

    // ── 剧本 action：分类、搜索、键盘高亮/插入、持久化刷新 ────────────────
    const persistedUpdates = await updateCount()
    expect(persistedUpdates).toBeGreaterThanOrEqual(0)
    await action.click()
    await page.keyboard.press('End')
    await page.keyboard.type('剧本引用 ')
    await page.keyboard.type(`@${primaryName}`)
    const popup = page.locator('.dl-entity-popup:not([data-closed])')
    await expect(popup).toBeVisible()
    await expect
      .poll(async () => {
        const currentPopup = await popup.boundingBox()
        const caret = await collapsedCaretRect()
        return currentPopup !== null && caret !== null && currentPopup.y >= caret.bottom
      })
      .toBe(true)
    const belowPopupBox = await popup.boundingBox()
    expect(belowPopupBox).not.toBeNull()
    await expect(popup.getByLabel('当前搜索词')).toHaveText(`@${primaryName}`)
    await expect(popup.getByRole('tab', { name: '全部' })).toHaveAttribute('aria-selected', 'true')
    await expect(popup.locator('.dl-entity-group-label', { hasText: '道具' })).toBeVisible()
    await expect(popup.getByRole('option', { name: primaryName })).toHaveAttribute(
      'data-highlighted',
      '',
    )
    await page.keyboard.press('Tab')
    await expect(popup.getByRole('tab', { name: '角色' })).toHaveAttribute('aria-selected', 'true')
    await expect(popup.getByText('无匹配实体，回车按原文录入')).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(popup.getByRole('tab', { name: '道具' })).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
    const scriptPrimary = action.locator(`.dl-prop-mention[data-mention-prop-id="${primary.id}"]`)
    await expect(scriptPrimary).toHaveCount(1)
    await expect(scriptPrimary).toHaveText(primaryName)

    await waitForUpdateFlushAfter(persistedUpdates)
    await page.reload()
    await expect(page.getByTestId('script-view')).toBeVisible()
    await expect(action.locator(`.dl-prop-mention[data-mention-prop-id="${primary.id}"]`)).toHaveText(
      primaryName,
    )

    // 长名称与键盘高亮：真实布局里名称省略，弹层不横向撑破。
    await action.click()
    await page.keyboard.press('End')
    await page.keyboard.type('@')
    await expect(popup).toBeVisible()
    const longRow = popup.getByRole('option', { name: longName })
    await expect(longRow).toBeVisible()
    const propIcon = longRow.locator('.dl-entity-row-icon')
    const characterIcon = popup.locator('.dl-entity-row-icon[data-kind="character"]').first()
    await expect(characterIcon).toBeVisible()
    // The popup has a 160ms scale-in; measure after its transform settles.
    for (const icon of [propIcon, characterIcon]) {
      await expect.poll(async () => (await icon.boundingBox())?.width).toBe(28)
      await expect.poll(async () => (await icon.boundingBox())?.height).toBe(28)
    }
    const characterDot = await characterIcon.evaluate((el) => ({
      width: getComputedStyle(el, '::before').width,
      height: getComputedStyle(el, '::before').height,
    }))
    expect(characterDot).toEqual({ width: '8px', height: '8px' })
    const longNameMetrics = await longRow.locator('.dl-entity-row-name').evaluate((el) => ({
      clientWidth: el.clientWidth,
      scrollWidth: el.scrollWidth,
      textOverflow: getComputedStyle(el).textOverflow,
    }))
    expect(longNameMetrics.scrollWidth).toBeGreaterThan(longNameMetrics.clientWidth)
    expect(longNameMetrics.textOverflow).toBe('ellipsis')
    await page.keyboard.press('ArrowUp')
    await expect(longRow).toHaveAttribute('data-highlighted', '')
    const activeDescendant = await page
      .locator('.dl-script-editor .ProseMirror')
      .getAttribute('aria-activedescendant')
    expect(activeDescendant).toBe(await longRow.getAttribute('id'))
    await page.keyboard.press('Escape')

    // ── 全部/道具无结果：取消保留原文和焦点；保存后直接插入 ───────────────
    await action.click()
    await page.keyboard.press('End')
    await page.keyboard.type(`@${cancelledName}`)
    await expect(popup.getByText(`新建道具「${cancelledName}」`)).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    const drawer = page.getByTestId('entity-edit-drawer')
    await expect(drawer).toBeVisible()
    await expect(page.getByLabel('道具名称')).toHaveValue(cancelledName)
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
    await expect(action).toContainText(`@${cancelledName}`)
    await expect(page.locator('.dl-script-editor .ProseMirror')).toBeFocused()
    expect((await serverProps()).some((prop) => prop.name === cancelledName)).toBe(false)

    await action.click()
    await page.keyboard.press('End')
    await page.keyboard.type(` @${secondaryName}`)
    await expect(popup.getByText(`新建道具「${secondaryName}」`)).toBeVisible()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(popup.getByRole('tab', { name: '道具' })).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(drawer).toBeVisible()
    await expect(page.getByLabel('道具名称')).toHaveValue(secondaryName)
    await page.getByLabel('道具名称').fill(savedSecondaryName)
    const secondaryBeforeIds = new Set((await serverProps()).map((prop) => prop.id))
    await drawer.getByRole('button', { name: '保存' }).click()
    const secondaryId = await waitForOwnedNewProp(secondaryBeforeIds, savedSecondaryName)
    await expect(drawer).toBeHidden()
    const secondaryMention = action.locator(
      `.dl-prop-mention[data-mention-prop-id="${secondaryId}"]`,
    )
    await expect(secondaryMention).toHaveCount(1)
    await expect(secondaryMention).toHaveText(savedSecondaryName)
    await expect(page.locator('.dl-script-editor .ProseMirror')).toBeFocused()

    // 复制走浏览器 clipboard：纯文本含 @名称，不泄露内部 prop ID。
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await action.click({ position: { x: 10, y: 10 } })
    await page.keyboard.press('End')
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ControlOrMeta+c')
    const copied = await page.evaluate(() => navigator.clipboard.readText())
    expect(copied).toContain(`@${primaryName}`)
    expect(copied).toContain(`@${savedSecondaryName}`)
    expect(copied).not.toContain(primary.id)
    expect(copied).not.toContain(secondaryId)

    // 删除抽屉改名后的实体：失效标签必须回退到实际保存名，而非原始 @query。
    await openProps()
    await deletePropFromLibrary(secondaryId)
    await openScript()
    await expect(secondaryMention).toHaveText(savedSecondaryName)
    await expect(secondaryMention).toHaveAttribute('data-invalid', 'true')

    // 失效引用也可替换：固定道具选择器支持搜索与键盘确认；先确认替换已落库，再验收取消引用。
    const replacementUpdates = await updateCount()
    expect(replacementUpdates).toBeGreaterThanOrEqual(0)
    await secondaryMention.click()
    const actionCard = page.locator('.dl-prop-mention-card')
    await expect(actionCard).toBeVisible()
    await actionCard.getByRole('button', { name: '替换引用' }).click()
    const replacementSearch = actionCard.getByRole('textbox', { name: '搜索道具' })
    await replacementSearch.fill(primaryName)
    await expect(actionCard.getByRole('option', { name: primaryName })).toHaveCount(1)
    await page.keyboard.press('Enter')
    const replaced = action.locator(`.dl-prop-mention[data-mention-prop-id="${primary.id}"]`).last()
    await expect(action.locator(`.dl-prop-mention[data-mention-prop-id="${primary.id}"]`)).toHaveCount(2)
    await expect(replaced).toHaveText(primaryName)
    await waitForUpdateFlushAfter(replacementUpdates)
    await page.reload()
    await expect(action.locator(`.dl-prop-mention[data-mention-prop-id="${primary.id}"]`)).toHaveCount(2)
    await expect(replaced).toHaveText(primaryName)
    const unreferenceUpdates = await updateCount()
    expect(unreferenceUpdates).toBeGreaterThanOrEqual(0)
    await replaced.click()
    await actionCard.getByRole('button', { name: '取消引用' }).click()
    await expect(action.locator(`.dl-prop-mention[data-mention-prop-id="${primary.id}"]`)).toHaveCount(1)
    await expect(action).toContainText(primaryName)
    await waitForUpdateFlushAfter(unreferenceUpdates)
    await action.click({ position: { x: 10, y: 10 } })
    await page.keyboard.press('End')
    await expect(page.locator('.dl-script-editor .ProseMirror')).toBeFocused()
    await page.keyboard.press('ControlOrMeta+z')
    await expect(action.locator(`.dl-prop-mention[data-mention-prop-id="${primary.id}"]`)).toHaveCount(2)
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expect(action.locator(`.dl-prop-mention[data-mention-prop-id="${primary.id}"]`)).toHaveCount(1)
    await expect(action).toContainText(primaryName)

    // ── 视觉边界：8px 视口边距、上翻 action card 的首帧、减少动态效果 ──────
    // 通过真实编辑器追加 action，让最末光标处于视口下部且上方有足够空间。
    const visualUpdates = await updateCount()
    expect(visualUpdates).toBeGreaterThanOrEqual(0)
    await page.setViewportSize({ width: 790, height: 460 })
    await action.click()
    await page.keyboard.press('End')
    for (let index = 0; index < 8; index += 1) await page.keyboard.press('Enter')
    const visualAction = page.locator('[data-block-type="action"]').last()
    await visualAction.click()
    await page.keyboard.type(`@${primaryName}`)
    await expect(popup).toBeVisible()
    await page.keyboard.press('Enter')
    const visualPrimary = visualAction.locator(
      `.dl-prop-mention[data-mention-prop-id="${primary.id}"]`,
    )
    await expect(visualPrimary).toHaveText(primaryName)
    await page.keyboard.press('End')
    // 用真实键盘输入把 collapsed caret 推进到右半区，确保后续弹层必然触发水平 clamp。
    let arrangedCaretLeft = 0
    for (let index = 0; index < 40 && arrangedCaretLeft < 650; index += 1) {
      const caret = await collapsedCaretRect()
      if (!caret) throw new Error('视觉边界场景找不到 collapsed caret')
      arrangedCaretLeft = caret.left
      if (arrangedCaretLeft < 650) await page.keyboard.type('界')
    }
    expect(arrangedCaretLeft).toBeGreaterThanOrEqual(650)
    await page.keyboard.type('@青铜')
    await expect(popup).toBeVisible()
    await waitForUpdateFlushAfter(visualUpdates)
    await visualAction.evaluate((el) => {
      let scroller = el.parentElement
      while (scroller && scroller.scrollHeight <= scroller.clientHeight) {
        scroller = scroller.parentElement
      }
      if (!scroller) throw new Error('找不到剧本滚动容器')
      scroller.scrollTop += el.getBoundingClientRect().top - 280
    })
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await expect
      .poll(async () => {
        const currentPopup = await popup.boundingBox()
        const currentAction = await visualAction.boundingBox()
        return (
          currentPopup !== null &&
          currentAction !== null &&
          currentPopup.x >= 8 &&
          currentPopup.x + currentPopup.width <= 790 - 8 &&
          Math.abs(currentPopup.x + currentPopup.width - (790 - 8)) <= 1 &&
          currentPopup.y >= 8 &&
          currentPopup.y + currentPopup.height <= 460 - 8 &&
          currentPopup.y + currentPopup.height <= currentAction.y + 2
        )
      })
      .toBe(true)
    const abovePopupBox = await popup.boundingBox()
    const aboveActionBox = await visualAction.boundingBox()
    expect(abovePopupBox).not.toBeNull()
    expect(aboveActionBox).not.toBeNull()
    await page.keyboard.press('Escape')

    // 拉长动画只用于稳定抽查首帧；几何和生产关键帧保持一致。
    await page.addStyleTag({
      content: '.dl-prop-mention-card { animation-duration: 5000ms !important; }',
    })
    await visualPrimary.click()
    await expect(actionCard).toBeVisible()
    const animationFound = await actionCard.evaluate((el) => {
      const animation = el.getAnimations()[0]
      if (!animation) return false
      animation.pause()
      animation.currentTime = 0
      return true
    })
    expect(animationFound).toBe(true)
    const tagBox = await visualPrimary.boundingBox()
    const firstFrameBox = await actionCard.boundingBox()
    expect(tagBox).not.toBeNull()
    expect(firstFrameBox).not.toBeNull()
    // 回归：上翻卡片首帧也必须完全在标签上方，不能从标签下方滑上去。
    expect(firstFrameBox!.y + firstFrameBox!.height).toBeLessThanOrEqual(tagBox!.y + 1)
    await testInfo.attach('prop-card-upward-first-frame', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await actionCard.evaluate((el) => el.getAnimations().forEach((animation) => animation.cancel()))
    await page.keyboard.press('Escape')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await visualPrimary.click()
    await expect(actionCard).toBeVisible()
    expect(await actionCard.evaluate((el) => getComputedStyle(el).animationName)).toBe('none')
    await page.keyboard.press('Escape')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.setViewportSize({ width: 1280, height: 720 })

    // 亮/暗主题均由实际账户菜单切换，并保存浏览器截图供人工复核。
    await setTheme('浅色')
    await expect(page.locator('html')).not.toHaveClass(/dark/)
    await testInfo.attach('prop-mentions-light', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await setTheme('深色')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await visualPrimary.click()
    await expect(actionCard).toBeVisible()
    await testInfo.attach('prop-mentions-dark-card', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.keyboard.press('Escape')
    await setTheme('浅色')

    // ── 制片 ShotDescriptionEditor：同一 prop、nodrag、文本提交与刷新 ──────
    await openProduction()
    await page.getByTestId('production-add-roll').click()
    await page.getByTestId('flow-add-shot').getByRole('button', { name: '空白分镜' }).click()
    const shotEditor = page.locator('.flow-shot-editor .shot-description-editor')
    await expect(shotEditor).toBeVisible()
    const shotNode = page.locator('[data-testid^="flow-shot-pshot_"]')
    await expect(shotNode).toBeVisible()
    await page.getByRole('button', { name: 'Fit View' }).click()
    const shotUpdates = await updateCount()
    expect(shotUpdates).toBeGreaterThanOrEqual(0)
    await shotEditor.click()
    await page.keyboard.type(`镜头文本 @${primaryName}`)
    await expect(popup).toBeVisible()
    const nodeBeforePopup = await shotNode.boundingBox()
    expect(nodeBeforePopup).not.toBeNull()
    await popup.getByRole('tab', { name: '道具' }).click()
    const nodeAfterPopup = await shotNode.boundingBox()
    expect(nodeAfterPopup).not.toBeNull()
    expect(nodeAfterPopup).toEqual(nodeBeforePopup)
    await expect(shotNode).not.toHaveClass(/dragging/)
    await page.keyboard.press('Enter')
    const shotPrimary = shotEditor.locator(`.dl-prop-mention[data-mention-prop-id="${primary.id}"]`)
    await expect(shotPrimary).toHaveText(primaryName)
    await page.keyboard.press('Enter')
    await waitForUpdateFlushAfter(shotUpdates)
    await page.reload()
    await expect(page.getByTestId('production-view')).toBeVisible()
    await expect(shotEditor).toContainText('镜头文本')
    await expect(shotPrimary).toHaveText(primaryName)

    // ── 改名：两处都跟最新名 ─────────────────────────────────────────────
    await openProps()
    const renameDrawer = await editPropFromLibrary(primary.id)
    await expect(page.getByLabel('道具名称')).toHaveValue(primaryName)
    await page.getByLabel('道具名称').fill(renamedPrimary)
    await renameDrawer.getByRole('button', { name: '保存' }).click()
    await expect(renameDrawer).toBeHidden()
    await expect
      .poll(async () => (await serverProps()).find((prop) => prop.id === primary.id)?.name, {
        timeout: 10_000,
      })
      .toBe(renamedPrimary)
    await openScript()
    await expect(scriptPrimary).toHaveText(renamedPrimary)
    await openProduction()
    await expect(shotPrimary).toHaveText(renamedPrimary)

    // ── 删除：两处保留插入时名称快照、失效状态和原 prop ID ────────────────
    await openProps()
    await deletePropFromLibrary(primary.id)
    await openScript()
    await expect(scriptPrimary).toHaveText(primaryName)
    await expect(scriptPrimary).toHaveAttribute('data-invalid', 'true')
    await expect(scriptPrimary).toHaveAttribute('data-mention-prop-id', primary.id)
    await openProduction()
    await expect(shotPrimary).toHaveText(primaryName)
    await expect(shotPrimary).toHaveAttribute('data-invalid', 'true')
    await expect(shotPrimary).toHaveAttribute('data-mention-prop-id', primary.id)

    // 同名新建分配新 ID，绝不接管旧引用。
    await openProps()
    const sameName = await createPropFromLibrary(primaryName)
    expect(sameName.id).not.toBe(primary.id)
    await openScript()
    await expect(scriptPrimary).toHaveAttribute('data-mention-prop-id', primary.id)
    await expect(scriptPrimary).toHaveAttribute('data-invalid', 'true')
    await expect(action.locator(`.dl-prop-mention[data-mention-prop-id="${sameName.id}"]`)).toHaveCount(0)
    await openProduction()
    await expect(shotPrimary).toHaveAttribute('data-mention-prop-id', primary.id)
    await expect(shotPrimary).toHaveAttribute('data-invalid', 'true')

    // 显式清理前保留 owned 实体的确认框 + 抽屉，实际验证先解除双层遮罩再导航。
    await openProps()
    const cleanupDrawer = await editPropFromLibrary(sameName.id)
    await cleanupDrawer.getByRole('button', { name: '删除' }).click()
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await cleanup()
    cleanupDone = true
  } finally {
    if (!cleanupDone) {
      await cleanup().catch((error: unknown) => {
        console.warn('prop-mentions cleanup failed', error)
      })
    }
  }
})
