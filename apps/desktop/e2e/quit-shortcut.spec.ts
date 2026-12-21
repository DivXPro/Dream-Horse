import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron as electron, expect, test as base, type ElectronApplication } from '@playwright/test'

const test = base.extend<{ profile: string; desktop: ElectronApplication }>({
  profile: async ({}, use) => {
    const profile = await mkdtemp(join(tmpdir(), 'dreamhorse-quit-'))
    try { await use(profile) } finally { await rm(profile, { recursive: true, force: true }) }
  },
  desktop: async ({ profile }, use) => {
    const executablePath = process.env.DREAMLOOM_TEST_DESKTOP_EXECUTABLE
    const desktop = await electron.launch({
      ...(executablePath ? { executablePath } : {}),
      args: [...(executablePath ? [] : ['.']), `--user-data-dir=${profile}`],
      env: {
        ...process.env, DREAMLOOM_USER_DATA_DIR: profile, DREAMLOOM_WEB_DEV_URL: '',
        DREAMLOOM_DISABLE_AUTO_UPDATE: '1', OCR_AUTO_INSTALL: '0',
      },
    })
    const child = desktop.process()
    try {
      await use(desktop)
    } finally {
      if (child.exitCode === null) {
        await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.destroy())).catch(() => {})
      }
      await desktop.close().catch(() => {})
    }
  },
})

async function expectCleanQuit(desktop: ElectronApplication, profile: string, trigger: () => Promise<void>) {
  const child = desktop.process()
  const receipt = join(profile, 'quit-code')
  await desktop.evaluate(({ app }, path) => {
    app.once('quit', (_event, code) => process.getBuiltinModule('node:fs')!.writeFileSync(path, String(code)))
  }, receipt)
  await trigger()
  await expect.poll(() => readFile(receipt, 'utf8').catch(() => null), { timeout: 10_000 }).toBe('0')
  await desktop.close().catch(() => {})
  await expect.poll(() => child.exitCode).toBe(0)
}

test('quits with a drama event stream still connected', async ({ desktop, profile }) => {
  const window = await desktop.firstWindow()
  await window.waitForURL(/^http:\/\/127\.0\.0\.1:/)
  await window.evaluate(async () => {
    const response = await fetch('/api/dramas', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Quit with live changes' }),
    })
    if (!response.ok) throw new Error(`Creating drama returned ${response.status}`)
    const { id } = await response.json()
    const stream = new EventSource(`/api/dramas/${id}/events`)
    await new Promise<void>((resolve, reject) => {
      stream.onopen = () => resolve()
      stream.onerror = () => reject(new Error('Drama event stream failed to open'))
    })
  })
  await expectCleanQuit(desktop, profile, () => desktop.evaluate(({ app, BrowserWindow }) => {
    if (process.platform === 'darwin') {
      setImmediate(() => app.quit())
      return
    }
    const win = BrowserWindow.getAllWindows()[0]!
    win.focus()
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Q', modifiers: ['control'] })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Q', modifiers: ['control'] })
  }))
})

async function macQuitKeys(desktop: ElectronApplication, profile: string) {
  const driver = join(profile, 'mac-quit-keys.node')
  execFileSync('xcrun', ['clang', '-bundle', '-fobjc-arc', '-undefined', 'dynamic_lookup', '-framework', 'AppKit',
    '-I', join(dirname(realpathSync(process.execPath)), '../include/node'),
    'e2e/fixtures/mac-quit-keys.m', '-o', driver])
  const window = await desktop.firstWindow()
  await window.waitForURL(/^http:\/\/127\.0\.0\.1:/)
  await window.locator('#root:not([inert])').first().waitFor()
  const send = (action: 'press' | 'repeat' | 'releaseQ' | 'releaseCommand' | 'hintVisible' | 'isFocused') =>
    desktop.evaluate((_electron, { driver, action }) => {
      return process.getBuiltinModule('node:module')!.createRequire(driver)(driver)(action)
    }, { driver, action })
  const pressShortcut = async () => {
    let pressed = false
    await expect.poll(async () => {
      if (!await send('isFocused')) {
        pressed = false
        await desktop.evaluate(({ app, BrowserWindow }) => {
          app.show()
          app.focus({ steal: true })
          BrowserWindow.getAllWindows()[0]!.focus()
        })
        return false
      }
      if (!pressed) {
        await send('press')
        pressed = true
      }
      return send('hintVisible')
    }, { intervals: [50, 100] }).toBe(true)
  }
  return { window, pressShortcut, send }
}

test('macOS cancels quit when either key is released or the app loses focus', async ({ desktop, profile }) => {
  test.skip(process.platform !== 'darwin')
  const { window, pressShortcut, send } = await macQuitKeys(desktop, profile)
  for (const release of ['releaseQ', 'releaseCommand'] as const) {
    await pressShortcut()
    await send(release)
    await delay(2200)
    await expect.poll(() => send('hintVisible')).toBe(false)
    expect(window.isClosed()).toBe(false)
  }

  await pressShortcut()
  await desktop.evaluate(({ app }) => app.hide())
  await delay(2200)
  expect(window.isClosed()).toBe(false)
})

test('macOS quits on a continuous Command-Q hold', async ({ desktop, profile }) => {
  test.skip(process.platform !== 'darwin')
  const { window, pressShortcut, send } = await macQuitKeys(desktop, profile)
  await expectCleanQuit(desktop, profile, async () => {
    await pressShortcut()
    await send('repeat')
    await delay(1600)
    expect(await send('hintVisible')).toBe(true)
    expect(window.isClosed()).toBe(false)
  })
})
