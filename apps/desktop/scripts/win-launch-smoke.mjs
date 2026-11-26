#!/usr/bin/env node
// Windows 打包产物的最小启动冒烟(范围决策见 docs/desktop-packaging.md「Windows E2E 范围」)。
//
// 完整 packaged Playwright 规格(4 个测试,Task 7)目前只在 macOS runner 上
// 验证过(未签名产物的去 quarantine + ad-hoc 重签是 mac 专属路径)。Windows CI
// 先只证明:win-unpacked 的 exe 能启动、内嵌 runtime 建出 sqlite 库(app.db,
// 即原生 better-sqlite3 绑定 + 迁移都成功)、进程持续存活。
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), '..')
// 布局与 e2e/executable.ts 的 win32/x64 条目保持一致。
const exe = join(desktopDir, 'release', 'win-unpacked', 'DreamHorse.exe')

if (!existsSync(exe)) {
  console.error(`[win-smoke] packaged executable not found: ${exe}`)
  console.error('[win-smoke] run "pnpm --filter @dreamloom/desktop package:win" first.')
  process.exit(1)
}

const userDataDir = await mkdtemp(join(tmpdir(), 'dreamloom-win-smoke-'))
const dbFile = join(userDataDir, 'app.db')
const child = spawn(exe, [], {
  env: {
    ...process.env,
    DREAMLOOM_USER_DATA_DIR: userDataDir,
    DREAMLOOM_DISABLE_AUTO_UPDATE: '1',
  },
  // 输出无人消费;ignore 避免管道缓冲把进程堵死。
  stdio: 'ignore',
})

let failed = false
try {
  const deadline = Date.now() + 60_000
  while (!existsSync(dbFile)) {
    if (child.exitCode !== null) {
      throw new Error(`DreamHorse.exe exited during startup, code ${child.exitCode}`)
    }
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${dbFile} — embedded runtime did not initialise`)
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  // 库文件出现后仍须存活(runtime 初始化完成不代表窗口/服务没崩)。
  await new Promise((resolve) => setTimeout(resolve, 5_000))
  if (child.exitCode !== null) {
    throw new Error(`DreamHorse.exe exited after init, code ${child.exitCode}`)
  }
  console.log(`[win-smoke] OK: started ${exe}, ${dbFile} created, process still alive`)
} catch (err) {
  failed = true
  console.error(`[win-smoke] FAIL: ${err.message}`)
} finally {
  if (child.exitCode === null) child.kill()
  await new Promise((resolve) => {
    child.once('exit', resolve)
    setTimeout(resolve, 5_000)
  })
  await rm(userDataDir, { recursive: true, force: true }).catch(() => {})
}

process.exit(failed ? 1 : 0)
