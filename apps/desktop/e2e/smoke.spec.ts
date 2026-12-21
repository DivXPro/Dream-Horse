import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test, _electron as electron } from '@playwright/test'

const require = createRequire(import.meta.url)
const electronPkgDir = dirname(require.resolve('electron/package.json'))
const hasElectronBinary =
  process.platform === 'darwin'
    ? existsSync(join(electronPkgDir, 'dist', 'Electron.app'))
    : existsSync(join(electronPkgDir, 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron'))

// Electron 二进制由 postinstall 下载;缺失时(如离线安装)跳过而非失败。
test.skip(!hasElectronBinary, 'Electron binary not downloaded — run node node_modules/electron/install.js')

function cleanEnv(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value
  }
  delete env.DREAMLOOM_WEB_DEV_URL
  delete env.DREAMLOOM_DESKTOP_AGENT_MODE
  return { ...env, ...extra }
}

test('desktop shell smoke: app renders, /api/health 200, single instance enforced', async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), 'dreamloom-desktop-e2e-'))
  const env = cleanEnv({ DREAMLOOM_USER_DATA_DIR: userDataDir })

  const app = await electron.launch({ args: ['.'], env })
  try {
    const window = await app.firstWindow()
    await window.waitForLoadState('domcontentloaded')

    // 应用外壳真实渲染(index.html 由窗口自身 origin 的内嵌 runtime 提供)。
    await expect(window.locator('body')).not.toBeEmpty()

    // 页面内 fetch 自动携带会话注入的本地令牌。
    const health = await window.evaluate(async () => {
      const res = await fetch('/api/health')
      return { status: res.status, body: await res.json().catch(() => null) }
    })
    expect(health.status).toBe(200)
    expect(health.body).toEqual({ ok: true })

    // 单实例:第二个进程拿不到锁必须立即退出,而不是再起一个 runtime。
    const second = await electron.launch({ args: ['.'], env })
    const secondExit = await new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => resolve(-1), 20_000)
      second.process().once('exit', (code) => {
        clearTimeout(timer)
        resolve(code)
      })
    })
    expect(secondExit).toBe(0)
  } finally {
    await app.close().catch(() => {})
    await rm(userDataDir, { recursive: true, force: true })
  }
})

test('macOS window controls fit the navigation rail and share their hover state', async () => {
  test.skip(process.platform !== 'darwin', 'Custom macOS window controls')
  const userDataDir = await mkdtemp(join(tmpdir(), 'dreamloom-window-controls-e2e-'))
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${userDataDir}`],
    env: cleanEnv({ DREAMLOOM_USER_DATA_DIR: userDataDir, DREAMLOOM_DISABLE_AUTO_UPDATE: '1' }),
  })
  try {
    const window = await app.firstWindow()
    await window.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//)
    const controls = window.locator('[data-desktop-window-controls]')
    const buttons = controls.getByRole('button')
    const menu = controls.getByRole('menu')
    await expect(buttons).toHaveCount(3)
    const icons = await buttons.locator('svg').all()
    expect(icons).toHaveLength(3)
    await expect(window.locator('[data-app-sidebar]')).toHaveCSS('width', '64px')
    await expect(controls).toHaveCSS('width', '64px')
    const controlsFollowDragRegions = await controls.evaluate((element) => {
      const regions = document.querySelectorAll('[data-app-sidebar], [data-window-drag-strip]')
      return Array.from(regions).every((region) =>
        Boolean(region.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING),
      )
    })
    expect(controlsFollowDragRegions, 'window buttons must override the shell drag regions').toBe(true)

    const windowButtons = await buttons.all()
    for (const [index, button] of windowButtons.entries()) {
      await button.hover()
      for (const icon of icons) {
        await expect(icon).toHaveCSS('opacity', '1')
      }
      for (const control of windowButtons) {
        await expect(control).toHaveCSS('filter', 'brightness(1.04)')
      }
      if (index < 2) await expect(menu).toBeHidden()
    }

    await expect(menu).toBeVisible()
    await window.mouse.move(8, 56)
    await expect(menu).toBeHidden()
    for (const icon of icons) {
      await expect(icon).toHaveCSS('opacity', '0')
    }
  } finally {
    await app.close().catch(() => {})
    await rm(userDataDir, { recursive: true, force: true })
  }
})

test('macOS fullscreen hands the window chrome back to the system', async () => {
  test.skip(process.platform !== 'darwin', 'Custom macOS window controls')
  const userDataDir = await mkdtemp(join(tmpdir(), 'dreamloom-window-fullscreen-e2e-'))
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${userDataDir}`],
    env: cleanEnv({ DREAMLOOM_USER_DATA_DIR: userDataDir, DREAMLOOM_DISABLE_AUTO_UPDATE: '1' }),
  })
  try {
    const window = await app.firstWindow()
    await window.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//)
    const controls = window.locator('[data-desktop-window-controls]')
    const sidebar = window.locator('[data-app-sidebar]')
    const fullScreen = () => app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.isFullScreen() ?? false,
    )
    await expect(controls).toBeVisible()
    await expect(sidebar).toHaveCSS('padding-top', '36px')
    await expect(window.locator('html')).toHaveAttribute('data-window-fullscreen', 'false')

    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setFullScreen(true)
    })
    await expect.poll(fullScreen, { timeout: 15_000 }).toBe(true)
    await expect(controls).toHaveCount(0)
    await expect(sidebar).toHaveCSS('padding-top', '36px')
    await expect(window.locator('html')).toHaveAttribute('data-window-fullscreen', 'true')

    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setFullScreen(false)
    })
    await expect.poll(fullScreen, { timeout: 15_000 }).toBe(false)
    await expect(controls).toBeVisible()
    await expect(window.locator('html')).toHaveAttribute('data-window-fullscreen', 'false')
  } finally {
    await app.close().catch(() => {})
    await rm(userDataDir, { recursive: true, force: true })
  }
})

test('macOS window drag regions leave navigation, menus and the Stage canvas interactive', async () => {
  test.skip(process.platform !== 'darwin', 'Custom macOS window controls')
  const userDataDir = await mkdtemp(join(tmpdir(), 'dreamloom-window-drag-e2e-'))
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${userDataDir}`],
    env: cleanEnv({ DREAMLOOM_USER_DATA_DIR: userDataDir, DREAMLOOM_DISABLE_AUTO_UPDATE: '1' }),
  })
  try {
    const window = await app.firstWindow()
    await window.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//)
    const sidebar = window.locator('[data-app-sidebar]')
    const strip = window.locator('[data-window-drag-strip]')
    const windowButtons = window.locator('[data-desktop-window-controls]').getByRole('button')
    const logo = sidebar.locator('img[src="/brand/logo.svg"]')
    await expect(sidebar).toHaveCSS('app-region', 'drag')
    await expect(strip).toHaveCSS('app-region', 'drag')
    await expect(strip).toHaveCSS('pointer-events', 'none')
    await expect(logo).toHaveAttribute('draggable', 'false')
    await expect(logo).toHaveCSS('pointer-events', 'none')
    for (const button of await windowButtons.all()) {
      await expect(button).toHaveCSS('app-region', 'no-drag')
    }
    for (const button of await sidebar.getByRole('button').all()) {
      await expect(button).toHaveCSS('app-region', 'no-drag')
    }

    const { dramaId, sceneId } = await window.evaluate(async () => {
      async function create(path: string, name: string) {
        const response = await fetch(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name }),
        })
        if (!response.ok) throw new Error(`Creating ${path} returned ${response.status}`)
        return response.json()
      }
      const drama = await create('/api/dramas', 'Window drag test')
      const { scene } = await create(`/api/dramas/${drama.id}/scenes3d`, 'Window drag scene')
      return { dramaId: drama.id as string, sceneId: scene.id as string }
    })
    await window.evaluate((id) => { location.hash = `#/dramas/${id}/start` }, dramaId)
    const header = window.locator('[data-app-shell] header').first()
    const dramaMenu = header.getByRole('button', { name: 'Window drag test' })
    await expect(header).toHaveCSS('app-region', 'drag')
    await expect(dramaMenu).toHaveCSS('app-region', 'no-drag')
    await dramaMenu.click()
    await expect(window.getByRole('menu')).toBeVisible()
    await window.keyboard.press('Escape')

    await window.evaluate((id) => { location.hash = `#/stage/${id}` }, sceneId)
    const stage = window.locator('.stage-editor-canvas')
    const canvas = stage.locator('canvas').first()
    await expect(canvas).toBeVisible()
    await expect(strip).toHaveCSS('app-region', 'drag')
    const toolbar = stage.getByRole('toolbar').first()
    await expect(toolbar).toBeVisible()
    const [stripBounds, canvasBounds, toolbarBounds] = await Promise.all([
      strip.boundingBox(), canvas.boundingBox(), toolbar.boundingBox(),
    ])
    expect(canvasBounds!.y).toBe(stripBounds!.y)
    expect(toolbarBounds!.y).toBeGreaterThanOrEqual(stripBounds!.y + stripBounds!.height)
    const share = stage.getByTestId('stage-share-full')
    await expect(share).toBeVisible()
    expect((await share.boundingBox())!.y).toBeGreaterThanOrEqual(stripBounds!.y + stripBounds!.height)
    await share.click()
    await expect(window.getByTestId('stage-share-p4-status')).toContainText('v', { timeout: 30_000 })
    await expect(canvas).toBeVisible()
  } finally {
    await app.close().catch(() => {})
    await rm(userDataDir, { recursive: true, force: true })
  }
})

test('desktop subprocess mode replaces a crashed Agent without restarting the server', async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), 'dreamloom-desktop-agent-e2e-'))
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${userDataDir}`],
    env: cleanEnv({
      DREAMLOOM_USER_DATA_DIR: userDataDir,
      DREAMLOOM_DESKTOP_AGENT_MODE: 'subprocess',
      OCR_AUTO_INSTALL: '0',
      AGENT_LLM_DEFAULT_PROVIDER: 'openai',
      OPENAI_API_KEY: 'desktop-agent-test-key',
    }),
  })
  const agentPids = () => app.evaluate(({ app }) =>
    app.getAppMetrics().filter(({ name }) => name === 'DreamHorse Agent').map(({ pid }) => pid),
  )
  try {
    const window = await app.firstWindow()
    await window.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//)
    const dramaId = await window.evaluate(async () => {
      const response = await fetch('/api/dramas', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Agent subprocess smoke' }),
      })
      if (response.status !== 201) throw new Error(`Creating a drama returned ${response.status}`)
      const { id } = await response.json()
      return id as string
    })
    const defaultProvider = () => window.evaluate(async (id) => {
      const response = await fetch(`/api/dramas/${id}/agent/providers`)
      return response.ok ? (await response.json()).defaultProvider : response.status
    }, dramaId)
    await expect.poll(defaultProvider, { timeout: 15_000 }).toBe('openai')
    const [agentPid] = await agentPids()
    expect(agentPid).toBeGreaterThan(0)

    await app.evaluate((_electron, pid) => process.kill(pid), agentPid!)
    const saved = await window.evaluate(async (id) => {
      const response = await fetch(`/api/dramas/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Saved after Agent exit' }),
      })
      return { status: response.status, drama: await response.json() }
    }, dramaId)
    expect(saved).toMatchObject({ status: 200, drama: { name: 'Saved after Agent exit' } })
    await expect.poll(async () => (await agentPids()).filter((pid) => pid !== agentPid), {
      timeout: 15_000,
    }).toHaveLength(1)
    await expect.poll(defaultProvider, { timeout: 15_000 }).toBe('openai')
  } finally {
    await app.close().catch(() => {})
    await rm(userDataDir, { recursive: true, force: true })
  }
})
