import { spawn, execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'

import { findPackagedAppDir, findPackagedExecutable } from './executable.js'

const DRAMA_NAME = '桌面验收剧目'

// 中文 + 空格的用户数据目录父级;显式创建,验证路径特殊字符兼容性。
const CJK_PARENT = join(tmpdir(), '临时 验收目录')

let preparedAppPath: string | null = null
let preparedBinaryPath: string | null = null
const workDirs: string[] = []
let apps: ElectronApplication[] = []

function cleanEnv(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value
  }
  delete env.DREAMLOOM_WEB_DEV_URL
  return { ...env, ...extra }
}

async function launchApp(userDataDir: string): Promise<ElectronApplication> {
  const app = await electron.launch({
    executablePath: preparedBinaryPath!,
    args: [`--user-data-dir=${userDataDir}`],
    env: cleanEnv({
      DREAMLOOM_USER_DATA_DIR: userDataDir,
      DREAMLOOM_DISABLE_AUTO_UPDATE: '1',
    }),
  })
  apps.push(app)
  return app
}

async function firstWindowOf(app: ElectronApplication): Promise<Page> {
  const window = await app.firstWindow()
  await window.waitForURL(/^http:\/\/127\.0\.0\.1:\d+(?:\/|$)/, { waitUntil: 'domcontentloaded' })
  return window
}

async function closeApps(): Promise<void> {
  for (const app of apps) {
    await app.close().catch(() => {})
  }
  apps = []
}

async function pageOrigin(window: Page): Promise<string> {
  return window.evaluate(() => location.origin)
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  if (!existsSync(findPackagedAppDir())) {
    test.skip(true, 'packaged artifact not built — run pnpm --filter @dreamloom/desktop package:mac first')
  }

  // 未签名产物:复制到临时目录 → 去 quarantine → ad-hoc 重签后再启动。
  const sourceApp = findPackagedAppDir()
  const sourceBinary = findPackagedExecutable() // 缺失时在此抛出(上面 skip 已兜底,双保险)
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-packaged-e2e-'))
  workDirs.push(workDir)

  if (process.platform === 'darwin') {
    preparedAppPath = join(workDir, 'DreamHorse.app')
    preparedBinaryPath = join(preparedAppPath, 'Contents', 'MacOS', 'DreamHorse')
    // verbatimSymlinks:解引用符号链接会破坏 framework bundle 的 sealed layout,codesign 会拒签。
    await cp(sourceApp, preparedAppPath, { recursive: true, verbatimSymlinks: true })
    try {
      execFileSync('xattr', ['-dr', 'com.apple.quarantine', preparedAppPath], { stdio: 'ignore' })
    } catch {
      // 没有 quarantine 属性时 xattr 返回非零,忽略。
    }
    // arm64 要求至少 ad-hoc 签名,否则 launchd SIGKILL。
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', preparedAppPath], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } else {
    preparedAppPath = join(workDir, 'unpacked')
    preparedBinaryPath = join(preparedAppPath, sourceBinary.slice(sourceApp.length + 1))
    await cp(sourceApp, preparedAppPath, { recursive: true })
  }
})

test.afterEach(async () => {
  await closeApps()
})

test.afterAll(async () => {
  await closeApps()
  // 兜底:清理可能残留的临时 app 进程(macOS)。
  if (process.platform === 'darwin' && preparedAppPath) {
    try {
      execFileSync('pkill', ['-f', preparedAppPath], { stdio: 'ignore' })
    } catch {
      // 无残留进程时 pkill 返回非零,忽略。
    }
  }
  await Promise.all(workDirs.map((dir) => rm(dir, { recursive: true, force: true })))
  await rm(CJK_PARENT, { recursive: true, force: true }).catch(() => {})
})

test('中文路径持久化:重启后剧目仍在', async () => {
  await mkdir(CJK_PARENT, { recursive: true })
  const userDataDir = await mkdtemp(join(CJK_PARENT, 'userdata-'))
  workDirs.push(userDataDir)

  const app = await launchApp(userDataDir)
  let window = await firstWindowOf(app)

  const health = await window.evaluate(async () => {
    const res = await fetch('/api/health')
    return { status: res.status, body: await res.json().catch(() => null) }
  })
  expect(health.status).toBe(200)
  expect(health.body).toEqual({ ok: true })

  const created = await window.evaluate(async (name) => {
    const res = await fetch('/api/dramas', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    })
    return { status: res.status, body: await res.json().catch(() => null) }
  }, DRAMA_NAME)
  expect(created.status).toBe(201)

  await window.reload()
  await window.waitForLoadState('domcontentloaded')
  const listed = await window.evaluate(async (name) => {
    const res = await fetch('/api/dramas')
    const body = await res.json()
    return (body.dramas ?? []).some((d: { name: string }) => d.name === name)
  }, DRAMA_NAME)
  expect(listed).toBe(true)

  await app.close()
  apps = apps.filter((a) => a !== app)

  // 同一 userDataDir 重启:数据必须持久化。
  const relaunched = await launchApp(userDataDir)
  window = await firstWindowOf(relaunched)
  const persisted = await window.evaluate(async (name) => {
    const res = await fetch('/api/dramas')
    const body = await res.json()
    return (body.dramas ?? []).some((d: { name: string }) => d.name === name)
  }, DRAMA_NAME)
  expect(persisted).toBe(true)
})

test('令牌隔离:进程外无令牌请求 401', async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), 'dreamloom-packaged-e2e-data-'))
  workDirs.push(userDataDir)

  const app = await launchApp(userDataDir)
  const window = await firstWindowOf(app)
  const origin = await pageOrigin(window)

  // 页面内 fetch 带会话注入的令牌 → 200。
  const inPage = await window.evaluate(async () => (await fetch('/api/health')).status)
  expect(inPage).toBe(200)

  // Node 测试进程直接请求同 origin、无令牌 → 必须 401。
  const res = await fetch(`${origin}/api/health`)
  expect(res.status).toBe(401)
})

test('单实例:第二个进程立即退出,首个不受影响', async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), 'dreamloom-packaged-e2e-data-'))
  workDirs.push(userDataDir)

  const first = await launchApp(userDataDir)
  const window = await firstWindowOf(first)

  // single-instance 锁按 userData 目录生效;第二个实例必须快速退出而不是再起 runtime。
  // 不经 Playwright(它的 launch 会把启动期退出判为失败),直接 spawn 看退出码。
  const second = spawn(preparedBinaryPath!, [`--user-data-dir=${userDataDir}`], {
    env: cleanEnv({ DREAMLOOM_USER_DATA_DIR: userDataDir }),
    // 输出无人消费:'ignore' 避免管道缓冲 (>64KB) 把进程堵死直到 20s 超时。
    stdio: 'ignore',
  })
  const secondExit = await new Promise<number | null>((resolve) => {
    const timer = setTimeout(() => resolve(-1), 20_000)
    second.once('exit', (code) => {
      clearTimeout(timer)
      resolve(code)
    })
  })
  expect(secondExit).toBe(0)

  // 第一个实例仍存活且 runtime 正常。
  expect(first.process().exitCode).toBeNull()
  const health = await window.evaluate(async () => (await fetch('/api/health')).status)
  expect(health).toBe(200)
})

test('Stage 路由:无未捕获异常', async () => {
  const userDataDir = await mkdtemp(join(tmpdir(), 'dreamloom-packaged-e2e-data-'))
  workDirs.push(userDataDir)

  const app = await launchApp(userDataDir)
  const window = await firstWindowOf(app)
  const origin = await pageOrigin(window)

  const pageErrors: string[] = []
  window.on('pageerror', (err) => pageErrors.push(String(err)))

  await window.goto(`${origin}/#/stage`)
  // 给 WebGL/模块加载留时间;benign console warning 不算失败,只看未捕获异常。
  await window.waitForTimeout(5_000)

  expect(pageErrors).toEqual([])
})
