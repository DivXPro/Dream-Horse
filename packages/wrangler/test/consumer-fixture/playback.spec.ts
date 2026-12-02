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
  await page.goto('/')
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
  await page.goto('/')
  await page.getByRole('button', { name: '开始播放' }).click()
  const video = page.getByTestId('visit-video')
  await expect(video).toHaveJSProperty('controls', false)

  const screen = page.getByTestId('film-screen')
  const choice = screen.getByRole('button', { name: '拿钥匙' })
  const pause = page.getByRole('button', { name: '暂停', exact: true })
  await expect(choice).toBeVisible()
  await screen.hover()
  await expect(pause).toBeVisible()
  const [screenBounds, choiceBounds, controlsBounds] = await Promise.all([
    screen.boundingBox(),
    choice.boundingBox(),
    page.getByRole('toolbar', { name: '视频控制' }).boundingBox(),
  ])
  expect(choiceBounds!.y).toBeGreaterThanOrEqual(screenBounds!.y)
  expect(choiceBounds!.y + choiceBounds!.height).toBeLessThanOrEqual(screenBounds!.y + screenBounds!.height)
  expect(controlsBounds!.y).toBeGreaterThanOrEqual(screenBounds!.y)
  expect(controlsBounds!.y).toBeLessThan(screenBounds!.y + screenBounds!.height)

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
  await page.goto('/')
  await page.getByRole('button', { name: '开始播放' }).click()
  await expect(page.getByRole('button', { name: '拿钥匙' })).toBeVisible()
  await expect(trailEntries(page)).toHaveText(['lobby:intro', 'lobby:walked', 'building:hall'])
  await leaveWithoutKey(page)
})

test('starting at the hall uses the initial global value', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('起播节点').selectOption({ label: '楼内 / 走廊' })
  await page.getByRole('button', { name: '从此处试播' }).click()
  await expect(trailEntries(page)).toHaveText(['building:hall'])
  await expect(page.getByTestId('has-key')).toHaveText('false')
  await leaveWithoutKey(page)
})

test('retry resolves the video again without advancing or restarting the visit', async ({ page }) => {
  await page.goto('/')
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
