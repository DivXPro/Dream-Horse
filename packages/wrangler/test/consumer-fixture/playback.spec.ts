import { expect, test, type Page } from '@playwright/test'

const trailEntries = (page: Page) => page.getByRole('list', { name: '播放路径' }).getByRole('listitem')

async function leaveWithoutKey(page: Page) {
  const leave = page.getByRole('button', { name: '离开', exact: true })
  await expect(leave).toBeEnabled()
  await expect(page.getByTestId('current-node')).toHaveText('hall')
  await expect(page.getByTestId('visit-video')).toHaveJSProperty('ended', true)
  await expect(page.getByRole('button', { name: '打开储物柜' })).toHaveCount(0)
  await leave.click()
  await expect(page.getByTestId('ending')).toHaveText('离开')
}

test('a choice during the intro unlocks the locker after both videos end', async ({ page }) => {
  await page.goto('/?station=corridor')
  await page.getByRole('button', { name: '开始播放' }).click()
  const screen = page.getByTestId('film-screen')
  const takeKey = screen.getByRole('button', { name: '拿钥匙' })
  await expect(takeKey).toBeVisible()
  await takeKey.press('Enter')
  await expect(page.getByRole('status')).toHaveText('已选择 · 拿钥匙')
  await expect(page.getByTestId('current-node')).toHaveText('intro')
  await expect(page.getByTestId('visit-video')).toHaveJSProperty('ended', false)
  await expect(page.getByTestId('has-key')).toHaveText('false')
  await expect(page.getByTestId('current-node')).toHaveText('hall')
  await expect(trailEntries(page)).toHaveText(['lobby:intro', 'lobby:took-key', 'building:hall'])
  await expect(page.getByTestId('has-key')).toHaveText('true')

  const locker = screen.getByRole('button', { name: '打开储物柜' })
  await expect(locker).toBeEnabled()
  await expect(page.getByTestId('visit-video')).toHaveJSProperty('ended', true)
  await locker.click()
  await expect(page.getByTestId('ending')).toHaveText('打开储物柜')
})

test('shows choices over the video and pauses from below the screen', async ({ page }) => {
  await page.goto('/?station=corridor')
  await page.getByRole('button', { name: '开始播放' }).click()
  const video = page.getByTestId('visit-video')
  await expect(video).toHaveJSProperty('controls', false)

  const screen = page.getByTestId('film-screen')
  const choice = screen.getByRole('button', { name: '拿钥匙' })
  const pause = page.getByRole('button', { name: '暂停', exact: true })
  await expect(choice).toBeVisible()
  await expect(pause).toBeVisible()
  const [screenBounds, choiceBounds, controlsBounds] = await Promise.all([
    screen.boundingBox(),
    choice.boundingBox(),
    page.getByRole('group', { name: '视频控制' }).boundingBox(),
  ])
  expect(choiceBounds!.y).toBeGreaterThanOrEqual(screenBounds!.y)
  expect(choiceBounds!.y + choiceBounds!.height).toBeLessThanOrEqual(screenBounds!.y + screenBounds!.height)
  expect(controlsBounds!.y).toBeGreaterThanOrEqual(screenBounds!.y + screenBounds!.height)

  await pause.click()
  await expect(video).toHaveJSProperty('paused', true)
  const pausedAt = await video.evaluate((element: HTMLVideoElement) => element.currentTime)
  await expect(choice).toBeVisible()
  await page.getByRole('button', { name: '继续播放' }).click()
  await expect(video).toHaveJSProperty('paused', false)
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThan(pausedAt)
})

test('an unattended intro takes the default path to the hall', async ({ page }) => {
  await page.goto('/?station=corridor')
  await page.getByRole('button', { name: '开始播放' }).click()
  await expect(page.getByRole('button', { name: '拿钥匙' })).toBeVisible()
  await expect(trailEntries(page)).toHaveText(['lobby:intro', 'lobby:walked', 'building:hall'])
  await leaveWithoutKey(page)
})

for (const { action, ending, node } of [
  { action: '接听', ending: '喂，别上楼。', node: 'answered' },
  { action: '拒接', ending: '你挂断了电话。', node: 'declined' },
  { action: '', ending: '一通未接来电。', node: 'missed' },
]) {
  test(`incoming call takes the ${node} route at the end of the clip`, async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: '开始播放' }).click()

    const screen = page.getByTestId('film-screen')
    const callOptions = screen.getByRole('group', { name: '来电选项' })
    await expect(callOptions).toBeVisible()
    await expect(screen.getByRole('heading', { name: '林遥' })).toBeVisible()
    await expect(page.getByTestId('visit-video')).toHaveJSProperty('controls', false)

    if (action) {
      await callOptions.getByRole('button', { name: action }).click()
      await expect(screen.getByRole('status')).toHaveText(`已选择${action}`)
      await expect(callOptions).toBeHidden()
      await expect(page.getByTestId('visit-video')).toHaveJSProperty('ended', false)
      await expect(trailEntries(page)).toHaveText(['call:incoming'])
    }

    await expect(screen.getByTestId('ending')).toHaveText(ending)
    await expect(trailEntries(page)).toHaveText(['call:incoming', `call:${node}`])
  })
}

test('draws the incoming call on canvas while keeping accessible HTML actions', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '开始播放' }).click()

  const screen = page.getByTestId('film-screen')
  const callOptions = screen.getByRole('group', { name: '来电选项' })
  const canvas = screen.getByTestId('call-canvas')
  await expect(canvas).toBeVisible()
  await expect(screen.getByRole('heading', { name: '林遥' })).toBeVisible()
  await expect(screen.locator('.canvas-call-actions')).toBeVisible()

  await expect.poll(async () => canvas.evaluate((element) => {
    const target = element as HTMLCanvasElement
    const context = target.getContext('2d')
    if (!context) return 0
    return context.getImageData(Math.floor(target.width / 2), Math.floor(target.height / 2), 1, 1).data[3]
  })).toBeGreaterThan(200)

  const answer = callOptions.getByRole('button', { name: '接听' })
  await answer.focus()
  const video = page.getByTestId('visit-video')
  const focusedAt = await video.evaluate((element: HTMLVideoElement) => element.currentTime)
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(focusedAt + 0.35)
  await expect(answer).toBeFocused()
  await answer.press('Enter')
  await expect(screen.getByRole('status')).toHaveText('已选择接听')
  await expect(screen.getByTestId('ending')).toHaveText('喂，别上楼。')
})

test('can switch the incoming call back to the HTML renderer', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '开始播放' }).click()
  await expect(page.getByTestId('call-canvas')).toBeVisible()

  await page.getByRole('navigation', { name: '来电卡渲染方式' }).getByRole('link', { name: 'HTML' }).click()
  await expect(page).toHaveURL(/callRenderer=html/)
  await page.getByRole('button', { name: '开始播放' }).click()

  const screen = page.getByTestId('film-screen')
  await expect(screen.getByTestId('call-canvas')).toHaveCount(0)
  await expect(screen.getByRole('group', { name: '来电选项' }).locator('.incoming-call-card')).toBeVisible()
  await expect(screen.getByRole('heading', { name: '林遥' })).toBeVisible()
})

test('an in-video action updates a variable before the clip ends', async ({ page }) => {
  await page.goto('/?station=corridor')
  await page.getByLabel('起播节点').selectOption({ label: '大厅 / 拾取钥匙' })
  await page.getByRole('button', { name: '从此处试播' }).click()

  const screen = page.getByTestId('film-screen')
  const pickKey = screen.getByRole('button', { name: '捡起钥匙' })
  await expect(pickKey).toBeVisible()
  await expect(page.getByTestId('has-key')).toHaveText('false')
  await pickKey.click()

  await expect(page.getByTestId('has-key')).toHaveText('true')
  await expect(page.getByTestId('current-node')).toHaveText('pickup')
  await expect(page.getByTestId('visit-video')).toHaveJSProperty('ended', false)
  await expect(trailEntries(page)).toHaveText(['lobby:pickup'])

  await expect(page.getByTestId('current-node')).toHaveText('hall')
  await expect(screen.getByRole('button', { name: '打开储物柜' })).toBeEnabled()
})

test('starting at the hall uses the initial global value', async ({ page }) => {
  await page.goto('/?station=corridor')
  await page.getByLabel('起播节点').selectOption({ label: '楼内 / 走廊' })
  await page.getByRole('button', { name: '从此处试播' }).click()
  await expect(trailEntries(page)).toHaveText(['building:hall'])
  await expect(page.getByTestId('has-key')).toHaveText('false')
  await leaveWithoutKey(page)
})

test('retry resolves the video again without advancing or restarting the visit', async ({ page }) => {
  await page.goto('/?station=corridor')
  const simulateFailure = page.getByRole('checkbox', { name: '模拟一次视频加载失败' })
  await simulateFailure.check()
  await page.getByRole('button', { name: '开始播放' }).click()
  await expect(page.getByRole('alert')).toHaveText('视频加载失败')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(simulateFailure).not.toBeChecked()
  await expect(page.getByTestId('current-node')).toHaveText('intro')
  await expect(trailEntries(page)).toHaveText(['lobby:intro'])
  await expect(page.getByTestId('ending')).toBeEmpty()

  const video = page.getByTestId('visit-video')
  const failedVideo = await video.elementHandle()
  expect(await failedVideo.getAttribute('src')).toBeNull()
  await page.getByRole('button', { name: '重试视频' }).click()
  await expect(video).toHaveAttribute('src', /\/media\/intro\.webm$/)
  expect(await failedVideo.evaluate((element) => element.isConnected)).toBe(false)
  await expect(page.getByRole('alert')).toBeHidden()
  await expect(page.getByRole('button', { name: '拿钥匙' })).toBeVisible()
  await expect(trailEntries(page)).toHaveText(['lobby:intro'])
  await expect(trailEntries(page)).toHaveText(['lobby:intro', 'lobby:walked', 'building:hall'])
  await leaveWithoutKey(page)
})
