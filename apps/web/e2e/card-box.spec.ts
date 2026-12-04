import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildWranglerPlugins } from '../../../scripts/build-wrangler-plugins.mjs'
import sourceCatalog from '../interaction-assets/catalog.json' with { type: 'json' }
import drawSample from '../interaction-assets/samples/card-box-draw.json' with { type: 'json' }

test.describe.configure({ mode: 'default' })

const registry = '/api/interaction-plugins'
const runtime = sourceCatalog.runtimes.three
const runtimeUrl = `${registry}/runtimes/three/${runtime.version}/runtime.mjs`
const cardBoxReleases = sourceCatalog.plugins.filter((plugin) => plugin.id === 'card-box')
const fixtureFiles = new Map([[runtimeUrl, runtime.moduleUrl]])
const fixtureCatalog = {
  schemaVersion: 1,
  plugins: cardBoxReleases.map(({ id, version, moduleUrl, requires, authoring }) => {
    const root = `${registry}/plugins/${id}/${version}`
    const module = `${root}/plugin.mjs`
    fixtureFiles.set(module, moduleUrl)
    const locate = (source: string) => {
      const url = `${root}/${source.slice(2)}`
      fixtureFiles.set(url, source)
      return url
    }
    return {
      id, version, moduleUrl: module, requires,
      runtimeModules: { three: { version: runtime.version, moduleUrl: runtimeUrl } },
      authoring: {
        ...authoring,
        preview: {
          ...authoring!.preview,
          manifestUrl: locate(authoring!.preview.manifestUrl),
          media: Object.fromEntries(Object.entries(authoring!.preview.media).map(([ref, url]) => [ref, locate(url)])),
        },
      },
    }
  }),
}

let fixtureDirectory: string

test.beforeAll(async () => {
  fixtureDirectory = await mkdtemp(join(tmpdir(), 'card-box-plugins-'))
  await buildWranglerPlugins(join(fixtureDirectory, 'assets'))
})

test.afterAll(async () => {
  if (fixtureDirectory) await rm(fixtureDirectory, { recursive: true, force: true })
})

test.beforeEach(async ({ page }) => {
  await page.route(`**${registry}/**`, async (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname === `${registry}/catalog.json`) return route.fulfill({ json: fixtureCatalog })
    if (pathname.endsWith('/install') && route.request().method() === 'POST') return route.fulfill({ status: 204 })
    const file = fixtureFiles.get(pathname)
    if (!file) return route.fallback()
    const path = join(fixtureDirectory, 'assets', file)
    if (!file.endsWith('.webm')) return route.fulfill({ path })
    const bytes = await readFile(path)
    const headers = { 'accept-ranges': 'bytes' }
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '')
    if (!range) return route.fulfill({ body: bytes, headers, contentType: 'video/webm' })
    const start = Number(range[1])
    const end = range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1
    return route.fulfill({
      status: 206, body: bytes.subarray(start, end + 1), contentType: 'video/webm',
      headers: { ...headers, 'content-range': `bytes ${start}-${end}/${bytes.length}` },
    })
  })
})

async function openCardBox(page: Page, version = '1.0.0') {
  await page.addInitScript(() => localStorage.setItem('dreamloom-language', 'zh-CN'))
  await page.goto(`/#/interaction-workshop/card-box/${version}`)
}

async function startPreview(page: Page) {
  await page.getByRole('button', { name: '开始预演' }).click()
  return page.getByRole('group', { name: '鎏金花匣' })
}

function seekNearEnd(video: Locator) {
  return video.evaluate(async (element: HTMLVideoElement) => {
    if (element.readyState < HTMLMediaElement.HAVE_METADATA) {
      await new Promise<void>((resolve) => element.addEventListener('loadedmetadata', () => resolve(), { once: true }))
    }
    if (element.paused) await element.play()
    element.currentTime = element.duration - .15
  })
}

async function selectParameter(page: Page, name: string, option: string) {
  await page.getByRole('combobox', { name, exact: true }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

async function settleScene(page: Page, canvas: Locator) {
  let previous = await canvas.screenshot()
  for (let attempt = 0; attempt < 20; attempt++) {
    await page.waitForTimeout(50)
    const current = await canvas.screenshot()
    if (current.equals(previous)) return current
    previous = current
  }
  throw new Error('The card box scene did not settle.')
}

async function previewFixedCard(page: Page, face: string) {
  await openCardBox(page)
  await selectParameter(page, '抽牌方式', '固定牌')
  await selectParameter(page, '固定牌面', face)
  return startPreview(page)
}

async function serveCardArtwork(page: Page) {
  const artwork = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 20
    canvas.height = 30
    const context = canvas.getContext('2d')!
    context.fillStyle = '#24e291'
    context.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png').split(',')[1]!
  })
  await page.route('**/custom-card-art.png', (route) => route.fulfill({
    contentType: 'image/png',
    body: Buffer.from(artwork, 'base64'),
  }))
}

function centerPixel(page: Page, image: Buffer) {
  return page.evaluate(async (base64) => {
    const bitmap = new Image()
    bitmap.src = `data:image/png;base64,${base64}`
    await bitmap.decode()
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    return Array.from(context.getImageData(bitmap.width / 2, bitmap.height / 2, 1, 1).data)
  }, image.toString('base64'))
}

test('opens automatically, highlights cards while grabbed, and flips a dragged-out card in the center', async ({ page }) => {
  test.slow()
  const [plugin, runtime, box] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/api/interaction-plugins/plugins/card-box/1.0.0/plugin.mjs')),
    page.waitForResponse((response) => response.url().endsWith('/api/interaction-plugins/runtimes/three/0.185.1/runtime.mjs')),
    previewFixedCard(page, '星星'),
  ])
  expect(plugin.ok()).toBe(true)
  expect(runtime.ok()).toBe(true)
  const canvas = box.locator('canvas')
  await expect(canvas).toBeVisible()
  const card = box.getByRole('button', { name: '第 4 张卡，拖出或点击抽取', exact: true })
  await expect(card).toBeEnabled()
  await expect(box.getByRole('button', { name: '打开卡匣' })).toHaveCount(0)
  await card.hover()
  await page.mouse.move(2, 2)
  const idle = await settleScene(page, canvas)
  await card.hover()
  await expect(card).toHaveCSS('outline-style', 'none')
  await expect(card).toHaveCSS('box-shadow', 'none')
  expect((await canvas.screenshot()).equals(idle), 'hover keeps the 3D scene unchanged').toBe(true)

  const cardRect = (await card.boundingBox())!
  const start = { x: cardRect.x + cardRect.width / 2, y: cardRect.y + cardRect.height / 2 }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await expect(card).toHaveAttribute('data-grabbed', 'true')
  expect((await canvas.screenshot()).equals(idle), 'grabbing a card highlights its 3D edge').toBe(false)
  await page.mouse.move(start.x + 14, start.y, { steps: 3 })
  await page.mouse.up()
  await expect(card).toBeEnabled()
  await expect(card).not.toHaveAttribute('data-grabbed')
  await expect(box.getByTestId('card-box-face')).toBeHidden()
  await expect(card).toHaveCSS('outline-style', 'none')
  expect((await canvas.screenshot()).equals(idle), 'dropping inside clears the highlight').toBe(true)

  const stage = (await box.boundingBox())!
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x, stage.y + stage.height * .10, { steps: 6 })
  await page.mouse.up()
  const face = box.getByTestId('card-box-face')
  await expect(face).toBeVisible()
  await expect(face).toHaveText('星星')
  const revealed = (await face.boundingBox())!
  expect(revealed.x + revealed.width / 2).toBeCloseTo(stage.x + stage.width / 2, -1)
  expect(revealed.y + revealed.height / 2).toBeCloseTo(stage.y + stage.height / 2, -1)
  await expect(page.getByRole('region', { name: '预演记录' }).getByText('星星 → 星星')).toBeVisible({ timeout: 13_000 })
})

test('opens and reveals with the keyboard when reduced motion is enabled', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const box = await previewFixedCard(page, '月亮')
  const firstCard = box.getByRole('button', { name: '第 1 张卡，拖出或点击抽取', exact: true })
  await expect(firstCard).toBeEnabled()
  await firstCard.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(firstCard).toBeFocused()
  await expect(firstCard).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Enter')
  await expect(box.getByTestId('card-box-face')).toHaveText('月亮')
})

test('random draws can produce different faces from the same card position', async ({ page }) => {
  test.setTimeout(45_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openCardBox(page)
  await expect(page.getByRole('combobox', { name: '抽牌方式' })).toContainText('随机牌')
  await expect(page.getByRole('combobox', { name: '固定牌面' })).toHaveCount(0)
  await page.getByRole('group', { name: '世界 · 第 6 张' }).getByRole('textbox', { name: '名称', exact: true }).fill('远方')
  const box = await startPreview(page)
  const lastCard = box.getByRole('button', { name: '第 6 张卡，拖出或点击抽取', exact: true })
  const report = page.getByRole('region', { name: '预演记录' })
  for (const [roll, name, label] of [[0, '太阳', '太阳'], [.999, '远方', '世界']] as const) {
    await expect(lastCard).toBeEnabled()
    await page.evaluate((value) => { Math.random = () => value }, roll)
    await lastCard.click()
    await expect(box.getByTestId('card-box-face')).toHaveText(name)
    await expect(report.getByText(`${label} → ${label}`)).toBeVisible({ timeout: 13_000 })
    if (roll === 0) await page.getByRole('button', { name: '重新预演' }).click()
  }
})

test('reveals the configured name and artwork while keeping the card result binding', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openCardBox(page)
  await serveCardArtwork(page)
  const sun = page.getByRole('group', { name: '太阳 · 第 1 张' })
  await expect(sun).toBeVisible()
  await sun.getByRole('textbox', { name: '名称', exact: true }).fill('晨曦之门')
  await sun.getByRole('textbox', { name: '图片地址', exact: true }).fill('/custom-card-art.png')
  await selectParameter(page, '抽牌方式', '固定牌')
  await selectParameter(page, '固定牌面', '太阳')

  const box = await startPreview(page)
  await box.getByRole('button', { name: '第 6 张卡，拖出或点击抽取' }).click()
  const face = box.getByTestId('card-box-face')
  await expect(face).toHaveText('晨曦之门')
  expect(await centerPixel(page, await face.screenshot())).toEqual([36, 226, 145, 255])
  const report = page.getByRole('region', { name: '预演记录' })
  await expect(report.getByText('太阳 → 太阳')).toBeVisible({ timeout: 13_000 })
})

test('keeps a required native draw available after video end and routes the revealed result after a drag', async ({ page }) => {
  test.slow()
  const sample = structuredClone(drawSample)
  sample.flows[0]!.nodes[0]!.challenge!.openAtMs = 11_000
  await page.route('**/card-box-draw.json', (route) => route.fulfill({ json: sample }))
  await openCardBox(page, '1.1.0')
  const box = await startPreview(page)
  const cards = box.getByRole('button', { name: /拖出或点击抽取/ })
  const report = page.getByRole('region', { name: '预演记录' })
  const video = page.locator('.wrangler-player video').first()
  await seekNearEnd(video)
  await expect(video).toHaveJSProperty('ended', true)
  await expect(cards).toHaveCount(8)
  await expect(cards.last()).toBeEnabled()
  await expect(report.getByText('等待完成互动')).toBeVisible()
  await expect(box.getByRole('button', { name: '跳过抽牌' })).toHaveCount(0)
  await expect(box.getByTestId('card-box-face')).toBeHidden()
  await expect(report.getByText('星星', { exact: true })).toHaveCount(0)
  await expect(report.getByText('0 → 1')).toHaveCount(0)
  await expect(report.getByText('星星 → 星星')).toHaveCount(0)

  const card = cards.last()
  const rect = (await card.boundingBox())!
  const stage = (await box.boundingBox())!
  const start = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await expect(card).toHaveAttribute('data-grabbed', 'true')
  await page.mouse.move(start.x, stage.y + stage.height * .10, { steps: 6 })
  await page.mouse.up()
  await expect(box.getByTestId('card-box-face')).toHaveText('星星')
  await expect(report.getByText('0 → 1')).toBeVisible()
  await expect(report.getByText('星星 → 星星')).toHaveCount(0)
  await expect(report.getByText('星星 → 星星')).toBeVisible()
})

test('renders one optional native card with its asset and uses the continuation when it has no result edge', async ({ page }) => {
  test.slow()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const sample = structuredClone(drawSample)
  const node = sample.flows[0]!.nodes[0]!
  Object.assign(node.challenge!, {
    allowIncomplete: true,
    outcomes: [{ id: 'star', label: '晨曦之门', weight: 1, imageRef: 'uploaded-card' }],
  })
  sample.flows[0]!.edges = sample.flows[0]!.edges.filter(({ kind }) => kind === 'continue')
  await page.route('**/card-box-draw.json', (route) => route.fulfill({ json: sample }))
  const catalog = structuredClone(fixtureCatalog)
  const definition = catalog.plugins.find(({ version }) => version === '1.1.0')!
  definition.authoring.preview.media['uploaded-card'] = '/custom-card-art.png'
  await page.route(`**${registry}/catalog.json`, (route) => route.fulfill({ json: catalog }))

  await openCardBox(page, '1.1.0')
  await serveCardArtwork(page)
  const [image, box] = await Promise.all([
    page.waitForResponse('**/custom-card-art.png'),
    startPreview(page),
  ])
  expect(image.ok()).toBe(true)
  const cards = box.getByRole('button', { name: /拖出或点击抽取/ })
  await expect(cards).toHaveCount(1)
  await expect(box.getByRole('button', { name: '跳过抽牌' })).toBeEnabled()
  await cards.first().click()
  const face = box.getByTestId('card-box-face')
  await expect(face).toHaveText('晨曦之门')
  expect(await centerPixel(page, await face.screenshot())).toEqual([36, 226, 145, 255])
  await expect(page.getByRole('region', { name: '预演记录' }).getByText('继续前行 → 继续前行')).toBeVisible({ timeout: 20_000 })
})

test('skips an opted-in native draw and follows the continuation without applying draw effects', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const sample = structuredClone(drawSample)
  Object.assign(sample.flows[0]!.nodes[0]!.challenge!, { allowIncomplete: true })
  await page.route('**/card-box-draw.json', (route) => route.fulfill({ json: sample }))
  await openCardBox(page, '1.1.0')
  const box = await startPreview(page)
  const report = page.getByRole('region', { name: '预演记录' })
  await box.getByRole('button', { name: '跳过抽牌' }).click()
  await expect(box).toBeHidden()
  await seekNearEnd(page.locator('.wrangler-player video').first())
  await expect(report.getByText('继续前行 → 继续前行')).toBeVisible()
  await expect(report.getByText('0 → 1')).toHaveCount(0)
  await expect(report.getByText('星星', { exact: true })).toHaveCount(0)
})

test.describe('touch preview', () => {
  test.use({ hasTouch: true, viewport: { width: 420, height: 850 } })

  test('extracts a card by touch on a narrow viewport', async ({ page }) => {
    const box = await previewFixedCard(page, '太阳')
    const card = box.getByRole('button', { name: '第 2 张卡，拖出或点击抽取' })
    await expect(card).toBeEnabled()
    const rect = (await card.boundingBox())!
    const stage = (await box.boundingBox())!
    const start = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
    const end = { x: start.x, y: Math.round(stage.y + stage.height * .10) }
    const touch = await page.context().newCDPSession(page)
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] })
    await expect(card).toHaveAttribute('data-grabbed', 'true')
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [end] })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(box.getByTestId('card-box-face')).toHaveText('太阳')
  })
})
