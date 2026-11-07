#!/usr/bin/env node
// 为 Electron ABI 预编译 better-sqlite3 的独立副本。
//
// 背景:better-sqlite3 的原生绑定按 Node ABI 编译,仓库内 dev/vitest 用的是
// 系统 Node 的预编译产物;Electron 的 ABI 不同(且其 install 脚本只拉 Node
// 预编译包),直接在 node_modules 里重建会弄坏 dev 环境。因此把源码复制到
// apps/desktop/native/build/ 下按 Electron headers 编译,产物落在
// apps/desktop/native/better_sqlite3.node,由 src/runtime.ts 经
// BETTER_SQLITE3_BINDING 注入(见 apps/server/src/db/index.ts)。
//
// 幂等:产物已存在且与当前 electron 版本匹配时直接退出。
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const desktopDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const nativeDir = join(desktopDir, 'native')
const artifact = join(nativeDir, 'better_sqlite3.node')
const versionFile = join(nativeDir, 'electron-version.txt')

const electronVersion = require('electron/package.json').version
if (existsSync(artifact) && existsSync(versionFile)) {
  const cached = readFileSync(versionFile, 'utf8').trim()
  if (cached === electronVersion) {
    console.log(`[desktop] electron native binding ready (electron ${electronVersion})`)
    process.exit(0)
  }
  console.log(`[desktop] electron ${electronVersion} != built for ${cached}, rebuilding`)
}

const gypJs = require.resolve('node-gyp/bin/node-gyp.js')
// require.resolve('better-sqlite3') 指向 lib/ 深处,向上找到包根(含其 package.json)。
let sqlitePkgDir = dirname(require.resolve('better-sqlite3'))
while (sqlitePkgDir !== dirname(sqlitePkgDir)) {
  const manifest = join(sqlitePkgDir, 'package.json')
  if (
    existsSync(manifest) &&
    JSON.parse(readFileSync(manifest, 'utf8')).name === 'better-sqlite3'
  ) {
    break
  }
  sqlitePkgDir = dirname(sqlitePkgDir)
}
const scratch = join(nativeDir, 'build', 'better-sqlite3')

console.log(`[desktop] compiling better-sqlite3 for electron ${electronVersion} ...`)
rmSync(scratch, { recursive: true, force: true })
mkdirSync(scratch, { recursive: true })
// node-gyp 只需要这些;lib/ 是 JS,运行期从 node_modules 正常加载。
for (const entry of ['package.json', 'binding.gyp', 'src', 'deps']) {
  cpSync(join(sqlitePkgDir, entry), join(scratch, entry), { recursive: true })
}

try {
  execFileSync(
    process.execPath,
    [
      gypJs,
      'rebuild',
      '--release',
      `--target=${electronVersion}`,
      `--arch=${process.arch}`,
      '--dist-url=https://electronjs.org/headers',
    ],
    { cwd: scratch, stdio: 'inherit', env: { ...process.env, ...{} } },
  )
} catch {
  console.error('[desktop] better-sqlite3 编译失败:需要 Xcode CLT、python3 与 electronjs.org 网络访问。')
  process.exit(1)
}

const built = join(scratch, 'build', 'Release', 'better_sqlite3.node')
if (!existsSync(built)) {
  console.error(`[desktop] 编译结束但找不到产物: ${built}`)
  process.exit(1)
}
mkdirSync(nativeDir, { recursive: true })
copyFileSync(built, artifact)
writeFileSync(versionFile, electronVersion)
rmSync(join(nativeDir, 'build'), { recursive: true, force: true })
console.log(`[desktop] wrote ${artifact}`)
