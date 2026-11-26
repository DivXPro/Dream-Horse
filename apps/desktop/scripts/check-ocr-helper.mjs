#!/usr/bin/env node
// 打包产物 OCR smoke:<DreamHorse.app> 内的 Vision helper 必须真实可用。
//
// 断言(与 native-src/vision-ocr.swift 的契约一致:stdin 读 PNG、stdout 出文本行、exit 0):
// 1. Contents/Resources/app.asar.unpacked/native/vision-ocr 存在、是普通文件且可执行
//    (必须是 unpacked 副本:asar 虚拟路径 existsSync 为真但无法 spawn);
// 2. 用 @napi-rs/canvas 生成含「内景 火车车厢」的 PNG,管道送入 helper,断言中文文本返回;
// 3. 已签名构建 `codesign --verify --deep --strict` 通过;未签名构建明确跳过。
//
// 用法:node check-ocr-helper.mjs <DreamHorse.app>
import { spawnSync } from 'node:child_process'
import {
  accessSync,
  constants,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** asarUnpack 后的真实路径;故意不走 app.asar 虚拟路径。 */
const HELPER_IN_APP = join(
  'Contents',
  'Resources',
  'app.asar.unpacked',
  'native',
  'vision-ocr',
)
/** 含有中文字形的系统字体;打包 smoke 只在 macOS 上跑。 */
const FONT_CANDIDATES = [
  '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
  '/System/Library/Fonts/Hiragino Sans GB.ttc',
  '/System/Library/Fonts/STHeiti Medium.ttc',
]
const EXPECTED_TEXT = ['内景', '火车车厢']
const HELPER_TIMEOUT_MS = 60_000
const CODESIGN_TIMEOUT_MS = 60_000

function fail(message) {
  console.error(`FAIL: ${message}`)
  process.exit(1)
}

function ok(message) {
  console.log(`OK: ${message}`)
}

function describeRun(run) {
  return JSON.stringify({
    status: run.status,
    signal: run.signal,
    stdout: run.stdout?.trim(),
    stderr: run.stderr?.trim(),
    error: run.error?.message,
  })
}

/**
 * 已签名构建必须验签通过;未签名构建明确跳过。
 * 未签名/仅 ad-hoc 的本地构建也可能带一段失效的 linker 签名,
 * 所以先看 `codesign -dv` 是否真的有签名主体(Authority=...);
 * 没有 Authority 视为未签名,不把 repackage 留下的残签名误报成验签失败。
 */
function verifySignature(app) {
  if (process.platform !== 'darwin') {
    console.log('SKIP: codesign check is macOS-only')
    return
  }
  const info = spawnSync('codesign', ['-dv', '--verbose=2', app], {
    encoding: 'utf8',
    timeout: CODESIGN_TIMEOUT_MS,
  })
  if (info.error) fail(`cannot run codesign: ${info.error.message}`)
  const detail = `${info.stdout ?? ''}\n${info.stderr ?? ''}`
  const signed = info.status === 0 && /^Authority=/m.test(detail)
  if (!signed) {
    console.log('SKIP: app is unsigned or ad-hoc signed (codesign verification not applicable)')
    return
  }
  const run = spawnSync('codesign', ['--verify', '--deep', '--strict', app], {
    encoding: 'utf8',
    timeout: CODESIGN_TIMEOUT_MS,
  })
  if (run.error) fail(`cannot run codesign: ${run.error.message}`)
  if (run.status === 0) {
    ok('codesign --verify --deep --strict passes')
    return
  }
  fail(`codesign verification failed: ${(run.stderr ?? run.stdout ?? '').trim()}`)
}

/** 生成一张白底黑字的 PNG,返回文件路径(调用方负责清理目录)。 */
async function renderSample(dir) {
  const { createCanvas, GlobalFonts } = await import('@napi-rs/canvas')
  const fontPath = FONT_CANDIDATES.find((candidate) => existsSync(candidate))
  if (!fontPath) fail(`no CJK system font found (tried ${FONT_CANDIDATES.join(', ')})`)
  if (!GlobalFonts.registerFromPath(fontPath, 'SmokeCJK')) {
    fail(`cannot register font from ${fontPath}`)
  }

  const canvas = createCanvas(1200, 300)
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#000000'
  context.font = '96px SmokeCJK'
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(EXPECTED_TEXT.join(' '), canvas.width / 2, canvas.height / 2)

  const pngPath = join(dir, 'sample.png')
  writeFileSync(pngPath, canvas.toBuffer('image/png'))
  return pngPath
}

const app = process.argv[2]
if (!app) {
  console.error('usage: node check-ocr-helper.mjs <DreamHorse.app>')
  process.exit(2)
}

// 1. helper 存在且可执行 —— 只认 app.asar.unpacked 下的真实副本。
const helper = join(app, HELPER_IN_APP)
if (!existsSync(helper)) {
  fail(`Vision OCR helper missing at ${helper} (expected unpacked copy, not app.asar/native)`)
}
if (!statSync(helper).isFile()) fail(`Vision OCR helper is not a file: ${helper}`)
try {
  accessSync(helper, constants.X_OK)
} catch {
  fail(`Vision OCR helper is not executable: ${helper}`)
}
ok(`Vision OCR helper present and executable (${helper})`)

// 2. helper 真实识别中文;临时图片目录在正常返回与 process.exit 时都清理。
const workDir = mkdtempSync(join(tmpdir(), 'dreamloom-ocr-smoke-'))
const cleanup = () => rmSync(workDir, { recursive: true, force: true })
process.on('exit', cleanup)
try {
  const pngPath = await renderSample(workDir)
  const run = spawnSync(helper, ['--langs', 'zh-Hans,en-US'], {
    input: readFileSync(pngPath),
    timeout: HELPER_TIMEOUT_MS,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  })
  if (run.error) fail(`Vision OCR helper failed to run: ${run.error.message}`)
  if (run.status !== 0) {
    fail(`Vision OCR helper exited with ${String(run.status)}: ${describeRun(run)}`)
  }
  const output = run.stdout ?? ''
  const normalized = output.replace(/\s+/g, '')
  for (const expected of EXPECTED_TEXT) {
    if (!normalized.includes(expected)) {
      fail(`helper output missing "${expected}": ${describeRun(run)}`)
    }
  }
  ok(`Vision OCR helper recognized Chinese text (${JSON.stringify(output.trim())})`)
} finally {
  cleanup()
}

// 3. 签名构建必须验签通过;未签名构建跳过。
verifySignature(app)

console.log('OCR HELPER PASS')
