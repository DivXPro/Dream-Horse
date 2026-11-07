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
    : existsSync(join(electronPkgDir, 'dist', 'electron'))

// Electron 二进制由 postinstall 下载;缺失时(如离线安装)跳过而非失败。
test.skip(!hasElectronBinary, 'Electron binary not downloaded — run node node_modules/electron/install.js')

function cleanEnv(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value
  }
  delete env.DREAMLOOM_WEB_DEV_URL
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
