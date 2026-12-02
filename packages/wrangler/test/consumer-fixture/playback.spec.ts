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
  const takeKey = page.getByRole('button', { name: '拿钥匙' })
  await expect(takeKey).toBeVisible()
  await takeKey.press('Enter')
  await expect(page.getByRole('status')).toHaveText('已选择 · 拿钥匙')
  await expect(page.getByTestId('current-node')).toHaveText('intro')
  await expect(page.getByTestId('visit-video')).toHaveJSProperty('ended', false)
  await expect(page.getByTestId('current-node')).toHaveText('hall')
  await expect(trailEntries(page)).toHaveText(['lobby:intro', 'lobby:took-key', 'building:hall'])

  const locker = page.getByRole('button', { name: '打开储物柜' })
  await expect(locker).toBeEnabled()
  await expect(page.getByTestId('visit-video')).toHaveJSProperty('ended', true)
  await locker.click()
  await expect(page.getByTestId('ending')).toHaveText('打开储物柜')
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
  await page.getByRole('button', { name: '从走廊开始' }).click()
  await expect(trailEntries(page)).toHaveText(['building:hall'])
  await leaveWithoutKey(page)
})

test('retry resolves the video again without advancing or restarting the visit', async ({ page }) => {
  await page.goto('/?failMediaOnce=1')
  await page.getByRole('button', { name: '开始播放' }).click()
  await expect(page.getByRole('alert')).toHaveText('视频加载失败')
  await expect(page.getByRole('alert')).toBeVisible()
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
