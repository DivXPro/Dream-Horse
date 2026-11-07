#!/usr/bin/env node
// 桌面 shell 开发模式:窗口加载 vite dev server 的页面(默认 127.0.0.1:5173)。
// 用法:一个终端先跑仓库根 `pnpm dev`(server + web HMR),
// 另一个终端跑 `pnpm --filter @dreamloom/desktop dev:shell`。
import { spawn } from 'node:child_process'

process.env.DREAMLOOM_WEB_DEV_URL ??= 'http://127.0.0.1:5173'

const bin = process.platform === 'win32' ? 'electron.cmd' : 'electron'
const child = spawn(bin, ['.'], { stdio: 'inherit', env: process.env })
child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 0)
})
