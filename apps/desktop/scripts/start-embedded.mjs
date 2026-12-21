#!/usr/bin/env node
// 内嵌模式自检:不经 dev server,由 Electron 内嵌 runtime 托管 apps/web/dist。
// 用于验证生产加载路径(窗口 + 令牌注入 + 内嵌 server)。
import { accessSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const webDist = join(repoRoot, 'apps', 'web', 'dist')
try {
  accessSync(join(webDist, 'index.html'))
} catch {
  console.error(
    '[desktop] 未找到 apps/web/dist/index.html,请先构建 web:pnpm --filter @dreamloom/web build(或仓库根 pnpm build)。',
  )
  process.exit(1)
}

delete process.env.DREAMLOOM_WEB_DEV_URL

const bin = process.platform === 'win32' ? 'electron.cmd' : 'electron'
const child = spawn(bin, ['.'], { stdio: 'inherit', env: process.env })
child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 0)
})
