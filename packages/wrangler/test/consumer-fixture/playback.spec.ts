import { expect, test, type Locator, type Page } from '@playwright/test'
import type { FilmManifestV1 } from '@dreamloom/wrangler'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const pluginSuffix = '/incoming-call/1.0.0/plugin.mjs'
const phonePath = '/incoming-call-3d/1.0.0/phone.mjs'
const workshopPhonePath = '/incoming-call-3d/1.1.0/phone.mjs'
const workshopPhoneSource = '/api/interaction-plugins/incoming-call-3d/1.1.0/source'
const pathPhoneModule = '/incoming-call-3d/1.2.0/phone.mjs'
const pathPhoneSource = '/api/interaction-plugins/incoming-call-3d/1.2.0/source'
const pathSampleExists = existsSync(new URL('./public/wrangler-plugins/samples/phone-paths.json', import.meta.url))
const workshopFilm = '/?station=call-3d&manifest=wrangler-plugins/samples/phone.json'
const workshopSampleExists = existsSync(new URL('./public/wrangler-plugins/samples/phone.json', import.meta.url))
const sourcePath = '/api/interaction-plugins/incoming-call-blob/1.0.0/source'
const runtimeSuffix = '/gsap/3.15.1/gsap.mjs'
const threeRuntimeSuffix = '/runtimes/three/0.185.1/three.mjs'
const trailEntries = (page: Page) => page.getByRole('list', { name: '播放路径' }).getByRole('listitem')
const start = (page: Page) => page.getByRole('button', { name: '开始播放' })
const fallback = (page: Page) => page.locator('[data-wrangler-default-interaction]')
const baseManifest: FilmManifestV1 = JSON.parse(readFileSync(new URL('./public/manifest.json', import.meta.url), 'utf8'))

function incomingCall(manifest: FilmManifestV1) {
  const flow = manifest.flows.find(({ id }) => id === 'call')
  const node = flow?.nodes.find(({ id }) => id === 'incoming')
  if (!node?.interactionPlugin) throw new Error('The fixture manifest has no incoming-call plugin.')
  return { node, plugin: node.interactionPlugin }
}

function moduleRequests(page: Page) {
  const urls: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.endsWith('/plugin.mjs') || pathname.endsWith('/gsap.mjs')
      || pathname.endsWith(phonePath) || pathname.endsWith(threeRuntimeSuffix)
      || pathname.endsWith(workshopPhonePath) || pathname === workshopPhoneSource
      || pathname.endsWith(pathPhoneModule) || pathname === pathPhoneSource) {
      urls.push(request.url())
    }
  })
  return urls
}

function animationTime(canvas: Locator) {
  return canvas.evaluate((element: HTMLCanvasElement) => Number(element.dataset.animationTime))
}

function drawnFrame(canvas: Locator) {
  return canvas.evaluate((element: HTMLCanvasElement) => {
    const video = element.closest('[data-testid="film-screen"]')!.querySelector('video')!
    const { data } = element.getContext('2d')!.getImageData(0, 0, element.width, element.height)
    let pixelHash = 2166136261
    for (const channel of data) pixelHash = Math.imul(pixelHash ^ channel, 16777619)
    let coarsePixelHash = 2166136261
    for (const channel of data) coarsePixelHash = Math.imul(coarsePixelHash ^ Math.round(channel / 16), 16777619)
    return {
      mediaTime: video.currentTime,
      animationTime: Number(element.dataset.animationTime),
      pixelHash,
      coarsePixelHash,
      width: element.width,
      height: element.height,
    }
  })
}

function waitForFrames(page: Page) {
  return page.evaluate(() => new Promise<void>((resolve) => {
    let frames = 0
    function tick() {
      frames++
      if (frames < 20) requestAnimationFrame(tick)
      else resolve()
    }
    requestAnimationFrame(tick)
  }))
}

async function waitForStableCanvas(canvas: Locator) {
  let previous = await drawnFrame(canvas)
  let stable = 0
  for (let attempt = 0; attempt < 20; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    const current = await drawnFrame(canvas)
    if (current.coarsePixelHash === previous.coarsePixelHash
      && current.width === previous.width && current.height === previous.height) {
      stable++
      if (stable >= 5) return current
    } else {
      stable = 0
    }
    previous = current
  }
  throw new Error('The reduced-motion Canvas never settled.')
}

async function leaveWithoutKey(page: Page) {
  const leave = page.getByRole('button', { name: '离开', exact: true })
  await expect(leave).toBeEnabled()
  await expect(page.getByTestId('current-node')).toHaveText('hall')
  await expect(page.getByTestId('visit-video')).toHaveJSProperty('ended', true)
  await expect(page.getByRole('button', { name: '打开储物柜' })).toHaveCount(0)
  await leave.click()
  await expect(page.getByTestId('ending')).toHaveText('离开')
}

test('restores a PIN attempt and a resolved draw without resuming or rerolling', async ({ page }) => {
  const requestedModules = moduleRequests(page)
  await page.goto('/?station=challenges')
  await start(page).click()
  const clip = page.getByTestId('visit-video')
  const open = page.getByRole('button', { name: '打开交互' })
  const close = page.getByRole('button', { name: '返回影片' })
  const save = page.getByRole('button', { name: '保存进度' })
  const restore = page.getByRole('button', { name: '恢复进度' })
  const pin = page.getByRole('textbox', { name: '密码' })
  const submit = page.getByRole('button', { name: '提交密码' })
  await open.click()
  await expect(clip).toHaveJSProperty('paused', true)
  await pin.fill('0000')
  await submit.click()
  await expect(page.getByText('密码错误 剩余 2 次')).toBeVisible()
  await save.click()
  await page.reload()
  await restore.click()
  await expect(page.getByText('密码错误 剩余 2 次')).toBeVisible()
  await expect(clip).toHaveJSProperty('paused', true)
  await expect.poll(() => clip.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0)
  await pin.fill('0420')
  await submit.click()
  await expect(page.getByText('已解锁')).toBeVisible()
  await expect(page.getByTestId('current-node')).toHaveText('safe')
  await close.click()
  await expect(clip).toHaveJSProperty('paused', false)
  await expect(page.getByTestId('current-node')).toHaveText('cards')
  await open.click()
  const draw = page.getByRole('button', { name: '抽卡', exact: true })
  await draw.click()
  const result = page.getByText(/^抽到(钥匙|便签)$/)
  await expect(result).toBeVisible()
  const outcome = await result.textContent()
  await expect(clip).toHaveJSProperty('paused', true)
  await save.click()
  await page.reload()
  await restore.click()
  await expect(result).toHaveText(outcome!)
  await expect(draw).toHaveCount(0)
  await expect(clip).toHaveJSProperty('paused', true)
  await close.click()
  await expect(page.getByTestId('ending')).toHaveText(outcome === '抽到钥匙' ? '找到钥匙' : '空手离开')
  expect(requestedModules).toEqual([])
})

test('a choice during the intro unlocks the locker after both videos end', async ({ page }) => {
  const requestedModules = moduleRequests(page)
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
  expect(requestedModules).toEqual([])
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
  await page.getByRole('region', { name: '样片播放' }).press('Space')
  await expect(video).toHaveJSProperty('paused', false)
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThan(pausedAt)
})

test('an unattended intro waits at the end until the viewer chooses a route', async ({ page }) => {
  await page.goto('/?station=corridor')
  await page.getByRole('button', { name: '开始播放' }).click()
  await expect(page.getByTestId('visit-video')).toHaveJSProperty('ended', true)
  await expect(trailEntries(page)).toHaveText(['lobby:intro'])
  await expect(page.getByRole('button', { name: '拿钥匙' })).toBeVisible()
  await page.getByRole('button', { name: '走开', exact: true }).click()
  await expect(trailEntries(page)).toHaveText(['lobby:intro', 'lobby:walked', 'building:hall'])
  await leaveWithoutKey(page)
})

for (const { action, ending, node } of [
  { action: '接听', ending: '喂，别上楼。', node: 'answered' },
  { action: '拒接', ending: '你挂断了电话。', node: 'declined' },
]) {
  test(`incoming call takes the ${node} route at the end of the clip`, async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: '开始播放' }).click()

    const screen = page.getByTestId('film-screen')
    const callOptions = screen.getByRole('group', { name: '来电选项' })
    await expect(callOptions).toBeVisible()
    await expect(screen.getByRole('heading', { name: '林遥' })).toBeVisible()
    await expect(page.getByTestId('visit-video')).toHaveJSProperty('controls', false)

    await callOptions.getByRole('button', { name: action }).click()
    await expect(screen.getByRole('status')).toHaveText(`已选择${action}`)
    await expect(callOptions).toBeHidden()
    await expect(page.getByTestId('visit-video')).toHaveJSProperty('ended', false)
    await expect(trailEntries(page)).toHaveText(['call:incoming'])

    await expect(screen.getByTestId('ending')).toHaveText(ending)
    await expect(trailEntries(page)).toHaveText(['call:incoming', `call:${node}`])
  })
}

test('loads the independent call and GSAP modules and keeps keyboard focus on the Canvas actions', async ({ page, baseURL }) => {
  const requestedModules = moduleRequests(page)
  const origin = process.env.WRANGLER_PLUGIN_ORIGIN || baseURL
  await page.goto('/')
  await expect(start(page)).toBeEnabled()
  expect(requestedModules).toEqual([])
  const pluginResponse = page.waitForResponse((response) => response.url().endsWith(pluginSuffix))
  const runtimeResponse = page.waitForResponse((response) => response.url().endsWith(runtimeSuffix))
  await start(page).click()

  const screen = page.getByTestId('film-screen')
  const callOptions = screen.getByRole('group', { name: '来电选项' })
  const canvas = screen.getByTestId('call-canvas')
  await expect(canvas).toBeVisible()
  expect((await pluginResponse).status()).toBe(200)
  expect((await runtimeResponse).status()).toBe(200)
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

  await page.getByRole('button', { name: '从此处试播' }).click()
  await expect(canvas).toBeVisible()
  expect(requestedModules).toHaveLength(2)
  expect(new Set(requestedModules).size).toBe(2)
  expect(requestedModules.every((url) => new URL(url).origin === new URL(origin!).origin)).toBe(true)
  expect(requestedModules.some((url) => url.endsWith(pluginSuffix))).toBe(true)
  expect(requestedModules.some((url) => url.endsWith(runtimeSuffix))).toBe(true)
})

test('loads the Blob call from the source API once and reuses it on replay', async ({ page, baseURL }) => {
  const requestUrls = moduleRequests(page)
  const sourceUrl = new URL(sourcePath, process.env.WRANGLER_PLUGIN_ORIGIN || baseURL).href
  await page.route(sourceUrl, (route) => route.continue())
  page.on('request', (request) => {
    if (request.url() === sourceUrl) requestUrls.push(sourceUrl)
  })
  await page.goto('/')
  await page.getByRole('link', { name: '来电 · Blob' }).click()
  await expect(start(page)).toBeEnabled()
  expect(requestUrls).toEqual([])

  const sourceResponse = page.waitForResponse(sourceUrl)
  await start(page).click()
  const canvas = page.getByTestId('call-canvas')
  await expect(canvas).toBeVisible()
  const response = await sourceResponse
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('text/plain')
  expect(response.request().resourceType()).toBe('fetch')
  await page.getByRole('button', { name: '接听' }).click()
  await expect(page.getByTestId('ending')).toHaveText('喂，别上楼。')

  await page.getByRole('button', { name: '从此处试播' }).click()
  await expect(canvas).toBeVisible()
  expect(requestUrls.filter((url) => url === sourceUrl)).toHaveLength(1)
  expect(requestUrls.filter((url) => url.endsWith(runtimeSuffix))).toHaveLength(1)
  expect(requestUrls.some((url) => url.endsWith('/plugin.mjs'))).toBe(false)
})

test('falls back to playable choices when the Blob source API fails', async ({ page }) => {
  await page.route((url) => url.pathname === sourcePath, (route) => route.fulfill({ status: 404 }))
  await page.goto('/?station=call-blob')
  await start(page).click()
  await fallback(page).getByRole('button', { name: '接听' }).click()
  await expect(page.getByTestId('ending')).toHaveText('喂，别上楼。')
})

function recordHandsetExit(choice: Locator) {
  return choice.evaluateHandle((button) => {
    const stage = button.closest('[data-testid="film-screen"]')!
    const video = stage.querySelector('video')!
    const canvas = stage.querySelector<HTMLCanvasElement>('[data-testid="call-phone-3d"]')!
    const listeners = new AbortController()
    const played: string[] = []
    const ended: string[] = []
    const audioName = (audio: HTMLAudioElement) => new URL(audio.currentSrc).pathname.split('/').at(-1)!
    stage.addEventListener('playing', (event) => {
      if (event.target instanceof HTMLAudioElement) played.push(audioName(event.target))
    }, { capture: true, signal: listeners.signal })
    stage.addEventListener('ended', (event) => {
      if (event.target instanceof HTMLAudioElement) ended.push(audioName(event.target))
    }, { capture: true, signal: listeners.signal })
    const finished = new Promise<{
      time: number
      heldFrame: boolean
      played: string[]
      endedBeforeLowering: string[] | undefined
    }>((resolve) => {
      button.addEventListener('click', () => {
        const time = video.currentTime
        let heldFrame = video.paused
        let endedBeforeLowering: string[] | undefined
        function sample() {
          if (!canvas.isConnected || canvas.closest('[hidden]')) {
            listeners.abort()
            resolve({ time, heldFrame, played, endedBeforeLowering })
            return
          }
          heldFrame &&= video.paused && video.currentTime === time
          if (Number(canvas.style.opacity || 1) < 1) endedBeforeLowering ??= [...ended]
          requestAnimationFrame(sample)
        }
        sample()
      }, { once: true })
    })
    return { finished }
  })
}

test('answers the 3D phone and holds the film through both lines of dialogue and lowering', async ({ page }) => {
  const modules = moduleRequests(page)
  await page.goto('/?station=call-3d')
  const scene = page.getByRole('link', { name: '来电 · 3D 手机' })
  await expect(scene).toHaveAttribute('aria-current', 'page', { timeout: 3000 })
  expect(modules).toEqual([])

  const moduleResponse = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(phonePath))
  await start(page).click()
  const phone = page.getByRole('group', { name: '林遥的来电' })
  const canvas = page.getByTestId('call-phone-3d')
  const video = page.getByTestId('visit-video')
  await expect(canvas).toBeVisible()
  expect((await moduleResponse).status()).toBe(200)
  await expect.poll(() => animationTime(canvas)).toBeGreaterThan(0.2)
  await expect(phone.getByRole('button', { name: '拒接' })).toBeVisible()

  await page.getByRole('button', { name: '暂停', exact: true }).click()
  await expect(video).toHaveJSProperty('paused', true)
  await waitForFrames(page)
  const answer = phone.getByRole('button', { name: '接听' })
  const pausedAt = await animationTime(canvas)
  const buttonAtPause = await answer.boundingBox()
  await waitForFrames(page)
  expect(await animationTime(canvas)).toBe(pausedAt)
  expect(await answer.boundingBox()).toEqual(buttonAtPause)

  await page.getByRole('button', { name: '继续播放' }).click()
  await expect.poll(() => animationTime(canvas)).toBeGreaterThan(pausedAt + 0.1)
  const exit = await recordHandsetExit(answer)
  const dialogue = page.getByTestId('film-screen').locator('audio')
  await answer.click()
  const connected = page.getByRole('group', { name: '与林遥通话中' })
  await expect(connected).toBeVisible()
  await expect(connected.getByRole('button')).toHaveCount(0)
  await expect(dialogue).toHaveJSProperty('muted', false)
  await expect.poll(() => dialogue.evaluate((element: HTMLAudioElement) => element.currentTime)).toBeGreaterThan(0.15)
  await expect(video).toHaveJSProperty('paused', true)
  await expect(page.getByRole('status')).toHaveText('已选择接听')
  await expect(trailEntries(page)).toHaveText(['call:incoming'])

  const response = connected.getByRole('button', { name: '我去停车场' })
  await expect(response).toBeVisible()
  await expect(connected.getByRole('button', { name: '你先说怎么了' })).toBeVisible()
  await expect(video).toHaveJSProperty('paused', true)
  await response.click()
  await expect(dialogue).toHaveAttribute('src', /call-reply-parking\.mp3$/)
  await expect(page.getByTestId('call-reply')).toHaveText('我去停车场')
  await expect(canvas).toHaveCount(0)
  const result = await exit.evaluate(({ finished }) => finished)
  await exit.dispose()
  expect(result).toMatchObject({
    heldFrame: true,
    played: ['call-dialogue.mp3', 'call-reply-parking.mp3'],
    endedBeforeLowering: ['call-dialogue.mp3', 'call-reply-parking.mp3'],
  })
  await expect(dialogue).toHaveCount(0)
  await expect(video).toHaveJSProperty('paused', false)
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(result.time + 0.1)
  await expect(page.getByTestId('ending')).toHaveText('喂，别上楼。')
  const paths = modules.map((url) => new URL(url).pathname.replace(/^\/wrangler-plugins\//, '/'))
  expect(paths.sort()).toEqual([phonePath, threeRuntimeSuffix])
})

test('declines the 3D phone and holds the film only while lowering the handset', async ({ page }) => {
  await page.goto('/?station=call-3d')
  await start(page).click()
  const canvas = page.getByTestId('call-phone-3d')
  const video = page.getByTestId('visit-video')
  const decline = page.getByRole('group', { name: '林遥的来电' }).getByRole('button', { name: '拒接' })
  await expect(canvas).toBeVisible()
  await expect.poll(() => animationTime(canvas)).toBeGreaterThan(0.2)
  const exit = await recordHandsetExit(decline)
  await decline.click()
  await expect(canvas).toHaveCount(0)
  const result = await exit.evaluate(({ finished }) => finished)
  await exit.dispose()
  expect(result).toMatchObject({ heldFrame: true, played: [], endedBeforeLowering: [] })
  await expect(video).toHaveJSProperty('paused', false)
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(result.time + 0.1)
  await expect(page.getByTestId('ending')).toHaveText('你挂断了电话。')
})

test('declines the 3D call with the keyboard on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/?station=call-3d&pluginCatalog=default')
  await start(page).click()
  const phone = page.getByRole('group', { name: '林遥的来电' })
  const decline = phone.getByRole('button', { name: '拒接' })
  await expect(decline).toBeVisible()
  const [screen, button] = await Promise.all([page.getByTestId('film-screen').boundingBox(), decline.boundingBox()])
  expect(button!.x).toBeGreaterThan(screen!.x)
  expect(button!.y + button!.height).toBeLessThan(screen!.y + screen!.height)
  expect(await animationTime(phone.getByTestId('call-phone-3d'))).toBe(0)
  await decline.press('Enter')
  await expect(page.getByTestId('ending')).toHaveText('你挂断了电话。')
})

test('keeps the 3D call playable when WebGL is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...parameters: Parameters<typeof getContext>) {
      if (String(parameters[0]) === 'webgl2') return null
      return Reflect.apply(getContext, this, parameters)
    } as typeof getContext
  })
  await page.goto('/?station=call-3d')
  await start(page).click()
  await fallback(page).getByRole('button', { name: '接听' }).click()
  await fallback(page).getByRole('button', { name: '我去停车场' }).click()
  await expect(page.getByTestId('call-reply')).toHaveText('我去停车场')
  await expect(page.getByTestId('ending')).toHaveText('喂，别上楼。')
})

test('keeps the default renderer waiting past the legacy response timeout', async ({ page }) => {
  const modules = moduleRequests(page)
  await page.goto('/?station=call-3d&callRenderer=default')
  await start(page).click()
  await fallback(page).getByRole('button', { name: '接听' }).click()
  const response = fallback(page).getByRole('button', { name: '你先说怎么了' })
  const video = page.getByTestId('visit-video')
  await expect(response).toBeVisible({ timeout: 8000 })
  await expect(video).toHaveJSProperty('paused', true)
  await page.waitForTimeout(6500)
  await expect(response).toBeVisible()
  await expect(page.getByTestId('ending')).toBeEmpty()
  await response.click()
  await expect(page.getByTestId('call-reply')).toHaveText('你先说怎么了')
  await expect(page.getByTestId('film-screen').locator('audio')).toHaveAttribute('src', /call-reply-wait\.mp3$/)
  await expect(video).toHaveJSProperty('paused', true)
  await expect(page.getByTestId('ending')).toHaveText('喂，别上楼。')
  expect(modules).toEqual([])
})

for (const mode of ['url', 'blob'] as const) {
  test(`loads the workshop 3D component via ${mode} and follows the V2 response route`, async ({ page }) => {
    test.skip(!workshopSampleExists, 'The tarball harness supplies the shared workshop sample.')
    if (mode === 'blob') {
      await page.route('**/catalog.json', async (route) => {
        const response = await route.fetch()
        const catalog = await response.json()
        const handset = catalog.plugins.find((entry: { id: string; version: string }) =>
          entry.id === 'incoming-call-3d' && entry.version === '1.1.0')
        delete handset.moduleUrl
        handset.sourceUrl = workshopPhoneSource
        await route.fulfill({ response, json: catalog })
      })
    }
    const urls = moduleRequests(page)
    await page.goto(workshopFilm)
    expect(urls).toEqual([])
    const plugin = page.waitForResponse((response) =>
      new URL(response.url()).pathname.endsWith(mode === 'url' ? workshopPhonePath : workshopPhoneSource))
    await start(page).click()
    expect((await plugin).ok()).toBe(true)
    const video = page.getByTestId('visit-video')
    const audio = page.getByTestId('film-screen').locator('audio')
    const phone = page.getByRole('group', { name: '林遥的来电' })
    const answer = phone.getByRole('button', { name: '接听' })
    await expect(phone.getByTestId('call-phone-3d')).toBeVisible()
    const exit = await recordHandsetExit(answer)
    await answer.click()
    await expect(audio).toHaveAttribute('src', /call-dialogue\.mp3$/)
    await expect(page.getByTestId('answered-call')).toHaveText('true')
    await expect(video).toHaveJSProperty('paused', true)
    const connected = page.getByRole('group', { name: '与林遥通话中' })
    await connected.getByRole('button', { name: '我去停车场' }).click()
    await expect(page.getByTestId('trust')).toHaveText('1')
    await expect(page.getByTestId('agrees')).toHaveText('true')
    await expect(page.getByTestId('current-node')).toHaveText('incoming')
    await expect(video).toHaveJSProperty('paused', true)
    await expect(connected).toHaveCount(0)
    expect(await exit.evaluate(({ finished }) => finished)).toMatchObject({
      heldFrame: true,
      endedBeforeLowering: ['call-dialogue.mp3', 'call-reply-parking.mp3'],
    })
    await exit.dispose()
    await expect(page.getByTestId('ending')).toHaveText('到达停车场')
    await expect(trailEntries(page)).toHaveText(['call:incoming', 'call:parking'])
    const paths = urls.map((url) => new URL(url).pathname.replace(/^\/wrangler-plugins\//, '/'))
    expect(paths.sort()).toEqual([mode === 'url' ? workshopPhonePath : workshopPhoneSource, threeRuntimeSuffix].sort())
  })
}

for (const mode of ['url', 'blob'] as const) {
  test(`loads the 3D path component via ${mode} and commits a flat leaf at the clip end`, async ({ page }) => {
    test.skip(!pathSampleExists, 'The playground or tarball harness supplies the path sample.')
    test.skip(mode === 'blob' && !process.env.WRANGLER_CONSUMER_PRODUCTION, 'The tarball harness supplies the source endpoint.')
    if (mode === 'blob') {
      await page.route('**/catalog.json', async (route) => {
        const response = await route.fetch()
        const catalog = await response.json()
        const handset = catalog.plugins.find((entry: { id: string; version: string }) =>
          entry.id === 'incoming-call-3d' && entry.version === '1.2.0')
        delete handset.moduleUrl
        handset.sourceUrl = pathPhoneSource
        await route.fulfill({ response, json: catalog })
      })
    }
    const urls = moduleRequests(page)
    await page.goto('/?station=call-paths')
    expect(urls).toEqual([])
    const modulePath = mode === 'url' ? pathPhoneModule : pathPhoneSource
    const plugin = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(modulePath))
    await start(page).click()
    expect((await plugin).ok()).toBe(true)
    const video = page.getByTestId('visit-video')
    const audio = page.getByTestId('film-screen').locator('audio')
    const answer = page.getByRole('group', { name: '林遥的来电' }).getByRole('button', { name: '接听', exact: true })
    const exit = await recordHandsetExit(answer)
    await answer.click()
    await expect(audio).toHaveAttribute('src', /call-dialogue\.mp3$/)
    await expect(page.getByTestId('answered-call')).toHaveText('true')
    await expect(page.getByTestId('call-status')).toHaveText('通话中')
    await expect(video).toHaveJSProperty('paused', true)
    const connected = page.getByRole('group', { name: '与林遥通话中' })
    await connected.getByRole('button', { name: '回应 A', exact: true }).click()
    await expect(audio).toHaveAttribute('src', /call-reply-parking\.mp3$/)
    await expect(page.getByTestId('trust')).toHaveText('1')
    await expect(page.getByTestId('current-node')).toHaveText('incoming')
    await expect(connected).toHaveCount(0)
    expect(await exit.evaluate(({ finished }) => finished)).toMatchObject({
      heldFrame: true,
      endedBeforeLowering: ['call-dialogue.mp3', 'call-reply-parking.mp3'],
    })
    await exit.dispose()
    await expect(page.getByTestId('ending')).toHaveText('你选择了回应 A。')
    await expect(trailEntries(page)).toHaveText(['call:incoming', 'call:after-a'])
    expect(urls.map((url) => new URL(url).pathname.replace(/^\/wrangler-plugins\//, '/')).sort())
      .toEqual([modulePath, threeRuntimeSuffix].sort())
  })
}

test('keeps the nested paths usable with the default renderer when the 3D module fails', async ({ page }) => {
  test.skip(!pathSampleExists, 'The playground or tarball harness supplies the path sample.')
  await page.route(`**${pathPhoneModule}`, (route) => route.fulfill({ status: 404 }))
  await page.goto('/?station=call-paths')
  await start(page).click()
  await fallback(page).getByRole('button', { name: '接听', exact: true }).click()
  await expect(page.getByTestId('answered-call')).toHaveText('true')
  await expect(page.getByTestId('visit-video')).toHaveJSProperty('paused', true)
  await fallback(page).getByRole('button', { name: '回应 B', exact: true }).click()
  await expect(page.getByTestId('trust')).toHaveText('-1')
  await expect(page.getByTestId('ending')).toHaveText('你选择了回应 B。')
})

test('offers a manual reply after a stalled workshop intro', async ({ page }) => {
  test.skip(!workshopSampleExists, 'The tarball harness supplies the shared workshop sample.')
  await page.addInitScript(() => {
    const setTimeout = window.setTimeout.bind(window)
    const shortenIntroTimeout: Window['setTimeout'] = (callback, delay, ...args) =>
      setTimeout(callback, delay === 60_000 ? 150 : delay, ...args)
    Object.defineProperty(window, 'setTimeout', { value: shortenIntroTimeout })
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      if (this instanceof HTMLAudioElement && this.src.endsWith('/call-dialogue.mp3')) return new Promise(() => {})
      return play.call(this)
    }
  })
  await page.goto(workshopFilm)
  await start(page).click()
  await page.getByRole('group', { name: '林遥的来电' }).getByRole('button', { name: '接听' }).click()
  const silence = fallback(page).getByRole('button', { name: '沉默' })
  await expect(silence).toBeVisible()
  await expect(page.getByTestId('visit-video')).toHaveJSProperty('paused', true)
  await silence.click()
  await expect(page.getByTestId('ending')).toHaveText('继续调查', { timeout: 14_000 })
  await expect(page.getByTestId('trust')).toHaveText('0')
  await expect(page.getByTestId('answered-call')).toHaveText('true')
  await expect(trailEntries(page)).toHaveText(['call:incoming', 'call:answered'])
})

test('keeps the workshop call playable after a component failure and the end of the clip', async ({ page }) => {
  test.skip(!workshopSampleExists, 'The tarball harness supplies the shared workshop sample.')
  await page.route(`**${workshopPhonePath}`, (route) => route.fulfill({ status: 404 }))
  await page.goto(workshopFilm)
  await start(page).click()
  await expect(page.getByTestId('visit-video')).toHaveJSProperty('ended', true)
  await expect(trailEntries(page)).toHaveText(['call:incoming'])
  await fallback(page).getByRole('button', { name: '拒接' }).click()
  await expect(page.getByTestId('ending')).toHaveText('你挂断了电话。')
  await expect(page.getByTestId('answered-call')).toHaveText('false')
  await expect(trailEntries(page)).toHaveText(['call:incoming', 'call:declined'])
})

test('pauses GSAP drawings on the video clock and resumes on the same Canvas', async ({ page }) => {
  await page.goto('/')
  await start(page).click()
  const canvas = page.getByTestId('call-canvas')
  const video = page.getByTestId('visit-video')
  await expect(canvas).toBeVisible()
  await expect.poll(() => animationTime(canvas)).toBeGreaterThan(0.15)
  const mountedCanvas = await canvas.elementHandle()

  await page.getByRole('button', { name: '暂停', exact: true }).click()
  const resume = page.getByRole('button', { name: '继续播放', exact: true })
  await expect(resume).toBeVisible()
  await expect(video).toHaveJSProperty('paused', true)
  const paused = await drawnFrame(canvas)
  await waitForFrames(page)
  expect(await drawnFrame(canvas)).toEqual(paused)

  await resume.click()
  await expect.poll(() => animationTime(canvas)).toBeGreaterThan(paused.animationTime + 0.2)
  const resumed = await drawnFrame(canvas)
  expect(resumed.mediaTime).toBeGreaterThan(paused.mediaTime)
  expect(resumed.pixelHash).not.toBe(paused.pixelHash)
  expect(resumed.animationTime - paused.animationTime).toBeCloseTo(resumed.mediaTime - paused.mediaTime, 1)
  expect(await canvas.evaluate((element, original) => element === original, mountedCanvas)).toBe(true)
})

test('draws a static Canvas call with reduced motion while the video continues', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await start(page).click()
  const canvas = page.getByTestId('call-canvas')
  await expect(canvas).toHaveAttribute('data-animation-time', '0')
  const initial = await waitForStableCanvas(canvas)
  await expect.poll(async () => (await drawnFrame(canvas)).mediaTime).toBeGreaterThan(initial.mediaTime + 0.2)
  const later = await drawnFrame(canvas)
  expect(later.animationTime).toBe(0)
  expect(later.width).toBe(initial.width)
  expect(later.height).toBe(initial.height)
  expect(later.coarsePixelHash).toBe(initial.coarsePixelHash)
})

for (const [module, pathname] of [['call plugin', pluginSuffix], ['GSAP runtime', runtimeSuffix]]) {
  test(`default buttons complete the film when the ${module} returns 404`, async ({ page }) => {
    await page.route((url) => url.pathname.endsWith(pathname), (route) =>
      route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' } }))
    await page.goto('/')
    await start(page).click()

    await fallback(page).getByRole('button', { name: '接听' }).click()
    await expect(page.getByTestId('call-canvas')).toHaveCount(0)
    await expect(page.getByTestId('ending')).toHaveText('喂，别上楼。')
  })
}

test('a late plugin leaves the default choice in place for the current visit', async ({ page }) => {
  let release = () => {}
  const pendingPlugin = new Promise<void>((resolve) => { release = resolve })
  await page.route((url) => url.pathname.endsWith(pluginSuffix), async (route) => {
    await pendingPlugin
    await route.continue()
  })
  await page.goto('/')
  const pluginResponse = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(pluginSuffix))
  const canvas = page.getByTestId('call-canvas')
  const decline = fallback(page).getByRole('button', { name: '拒接' })
  try {
    await start(page).click()
    await expect(decline).toBeVisible()
    await page.getByRole('button', { name: '暂停', exact: true }).click()
    await expect(page.getByTestId('visit-video')).toHaveJSProperty('paused', true)
  } finally {
    release()
  }
  const response = await pluginResponse
  expect(response.status()).toBe(200)
  await page.evaluate((url) => import(url), response.url())
  await waitForFrames(page)
  await expect(canvas).toHaveCount(0)
  await decline.click()
  await page.getByRole('button', { name: '继续播放' }).click()
  await expect(page.getByTestId('ending')).toHaveText('你挂断了电话。')

  await page.getByRole('button', { name: '从此处试播' }).click()
  await expect(canvas).toBeVisible()
})

test('falls back when the call plugin cannot represent an unmapped choice', async ({ page }) => {
  const manifest = structuredClone(baseManifest)
  incomingCall(manifest).plugin.config.leftEdgeId = 'not-in-this-film'
  await page.route('**/unsupported-call.json', (route) => route.fulfill({ json: manifest }))
  await page.goto('/?manifest=unsupported-call.json')
  const [pluginResponse] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith(pluginSuffix)),
    start(page).click(),
  ])
  expect(pluginResponse.status()).toBe(200)

  await expect(fallback(page).getByRole('button', { name: '拒接' })).toBeVisible()
  await expect(page.getByTestId('call-canvas')).toHaveCount(0)
  await fallback(page).getByRole('button', { name: '接听' }).click()
  await expect(page.getByTestId('ending')).toHaveText('喂，别上楼。')
})

test('falls back when only an unsupported in-video action is available', async ({ page }) => {
  const manifest = structuredClone(baseManifest)
  const { node } = incomingCall(manifest)
  node.choiceWindow = { openAtMs: 600, closeAtMs: 1600 }
  node.action = { id: 'unsupported-action', label: '测试动作', openAtMs: 3200, effects: [] }
  await page.route('**/unsupported-call.json', (route) => route.fulfill({ json: manifest }))
  await page.goto('/?manifest=unsupported-call.json')
  await start(page).click()

  const canvas = page.getByTestId('call-canvas')
  await expect(canvas).toBeVisible()
  await expect(canvas).toBeHidden()
  await expect(canvas).toBeAttached()
  const action = fallback(page).getByRole('button', { name: '测试动作' })
  await expect(action).toBeVisible()
  await expect(canvas).toHaveCount(0)
  await action.click()
  await expect(action).toBeHidden()
  await expect(page.getByTestId('visit-video')).toHaveJSProperty('ended', true)
  await expect(trailEntries(page)).toHaveText(['call:incoming'])
  await expect(canvas).toBeVisible()
  await page.getByRole('group', { name: '来电选项' }).getByRole('button', { name: '拒接' }).click()
  await expect(page.getByTestId('ending')).toHaveText('你挂断了电话。')
})

test('switches plugin versions from a runtime manifest without rebuilding the fixture', async ({ page, baseURL }) => {
  const variantPath = fileURLToPath(new URL('./public/incoming-call-v2.json', import.meta.url))
  test.skip(!existsSync(variantPath), 'The harness supplies incoming-call-v2.json and its catalog entry.')
  const variant: FilmManifestV1 = JSON.parse(readFileSync(variantPath, 'utf8'))
  const baseline = incomingCall(baseManifest).plugin
  const upgraded = incomingCall(variant).plugin
  expect(upgraded.version).not.toBe(baseline.version)
  expect(upgraded.config.callerName).not.toBe(baseline.config.callerName)

  for (const [manifest, plugin] of [['manifest.json', baseline], ['incoming-call-v2.json', upgraded]] as const) {
    const { callerName } = plugin.config
    if (typeof callerName !== 'string') throw new Error(`Missing callerName in ${manifest}`)
    const query = new URLSearchParams({ manifest, pluginCatalog: 'default' })
    const modulePath = `/wrangler-plugins/incoming-call/${plugin.version}/plugin.mjs`
    await page.goto(`/?${query}`)
    const [response] = await Promise.all([
      page.waitForResponse((response) => new URL(response.url()).pathname === modulePath),
      start(page).click(),
    ])
    expect(response.status()).toBe(200)
    expect(new URL(response.url()).origin).toBe(new URL(baseURL!).origin)
    await expect(page.getByTestId('call-canvas')).toBeVisible()
    await expect(page.getByRole('heading', { name: callerName })).toBeVisible()
  }
})

test('can switch the incoming call back to the HTML renderer', async ({ page }) => {
  const requestedModules = moduleRequests(page)
  await page.goto('/')
  await page.getByRole('button', { name: '开始播放' }).click()
  await expect(page.getByTestId('call-canvas')).toBeVisible()

  await page.getByRole('navigation', { name: '来电卡渲染方式' }).getByRole('link', { name: 'HTML' }).click()
  await expect(page).toHaveURL(/callRenderer=html/)
  requestedModules.length = 0
  await page.getByRole('button', { name: '开始播放' }).click()

  const screen = page.getByTestId('film-screen')
  await expect(screen.getByTestId('call-canvas')).toHaveCount(0)
  await expect(screen.getByRole('group', { name: '来电选项' }).locator('.incoming-call-card')).toBeVisible()
  await expect(screen.getByRole('heading', { name: '林遥' })).toBeVisible()
  expect(requestedModules).toEqual([])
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
  await expect(video).toHaveJSProperty('ended', true)
  await page.getByRole('button', { name: '走开', exact: true }).click()
  await expect(trailEntries(page)).toHaveText(['lobby:intro', 'lobby:walked', 'building:hall'])
  await leaveWithoutKey(page)
})
