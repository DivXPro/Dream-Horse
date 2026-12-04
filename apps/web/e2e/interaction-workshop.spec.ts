import { expect, test, type Page } from '@playwright/test'

async function previewCall(page: Page, version: '1.1.0' | '1.2.0') {
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  const root = `/api/interaction-plugins/plugins/incoming-call-3d/${version}`
  const modules: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.endsWith('.mjs')) modules.push(pathname)
  })
  await page.goto('/#/dramas')
  await page.getByRole('button', { name: '交互工坊', exact: true }).click()
  await page.getByRole('button', { name: /3D 来电/ }).filter({ hasText: version }).click()
  await expect(page).toHaveURL((url) => url.hash === `#/interaction-workshop/incoming-call-3d/${version}`)
  const name = page.getByRole('textbox', { name: '来电人' })
  await expect(name).toHaveValue('林遥')
  await name.fill('顾宁')
  expect(modules.filter((path) => path.includes('/incoming-call'))).toEqual([])

  const [source] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith(`${root}/plugin.mjs`)),
    page.getByRole('tab', { name: '代码', exact: true }).click(),
  ])
  expect(source.ok()).toBe(true)
  const code = page.getByRole('tabpanel', { name: '代码' })
  await expect(code.locator('pre code')).toContainText('export')
  await expect(code.getByRole('textbox')).toHaveCount(0)
  await expect(page.getByTestId('call-phone-3d')).toHaveCount(0)
  expect(modules.filter((path) => path.includes('/runtimes/three/'))).toEqual([])

  await page.getByRole('tab', { name: '参数' }).click()
  const installed = page.waitForResponse((response) => response.url().endsWith(`${root}/install`))
  const plugin = page.waitForResponse((response) => response.url().endsWith(`${root}/plugin.mjs`))
  await page.getByRole('button', { name: '开始预演' }).click()
  expect((await installed).status()).toBe(204)
  expect((await plugin).ok()).toBe(true)
  const phone = page.getByRole('group', { name: '顾宁的来电' })
  const video = page.getByTestId('visit-video')
  const report = page.getByRole('region', { name: '预演记录' })
  const audio = page.getByTestId('film-screen').locator('audio')
  await expect(phone.getByTestId('call-phone-3d')).toBeVisible()
  await phone.getByRole('button', { name: '接听', exact: true }).click()

  const call = page.getByRole('group', { name: '与顾宁通话中' })
  await expect(call).toBeVisible()
  await expect(audio).toHaveAttribute('src', /call-dialogue\.mp3$/)
  await expect(video).toHaveJSProperty('paused', true)
  await expect(report.getByText('否 → 是')).toHaveCount(1)
  if (version === '1.2.0') {
    await expect(report.getByText('接听', { exact: true })).toBeVisible()
    await expect(report.getByText('我去停车场 → 停车场')).toHaveCount(0)
  }
  const responseLabel = version === '1.2.0' ? '回应 A' : '我去停车场'
  const responseAudio = version === '1.2.0' ? /call-reply-a\.mp3$/ : /call-reply-parking\.mp3$/
  const responseRoute = version === '1.2.0' ? '回应 A → 回应 A 后' : '我去停车场 → 停车场'
  await call.getByRole('button', { name: responseLabel }).click()
  await expect(audio).toHaveAttribute('src', responseAudio)
  await expect(report.getByText('0 → 1')).toBeVisible()
  if (version === '1.2.0') await expect(report.getByText('回应 A', { exact: true })).toBeVisible()
  await expect(video).toHaveJSProperty('paused', true)
  await expect(report.getByText(responseRoute)).toBeVisible({ timeout: 12_000 })
  expect(modules).toContain('/api/interaction-plugins/runtimes/three/0.185.1/runtime.mjs')
  expect(modules.some((path) => path.includes('/runtimes/gsap/'))).toBe(false)

  await page.reload()
  await expect(name).toHaveValue('林遥')
}

test('previews independent component code with draft parameters and reports the result route', async ({ page }) => {
  test.slow()
  await previewCall(page, '1.1.0')
})

test('previews independent component code for the path-based 3D call release', async ({ page, request }) => {
  test.slow()
  const catalog = await request.get('/api/interaction-plugins/catalog.json')
  expect(catalog.ok()).toBe(true)
  const { plugins } = await catalog.json() as { plugins: { id: string; version: string }[] }
  test.skip(!plugins.some(({ id, version }) => id === 'incoming-call-3d' && version === '1.2.0'),
    'Requires incoming-call-3d 1.2.0 in the GitHub registry.')
  await previewCall(page, '1.2.0')
})
