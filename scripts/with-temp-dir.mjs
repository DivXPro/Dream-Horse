#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { constants } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const tempRoot = process.env.DREAMLOOM_TEMP_ROOT
  ? resolve(process.env.DREAMLOOM_TEMP_ROOT)
  : join(scriptDir, '..', '.tmp')
const [command, ...args] = process.argv.slice(2)

if (!command) {
  console.error('Usage: node scripts/with-temp-dir.mjs <node|npm package> [...args]')
  process.exit(2)
}

function resolveArgs() {
  if (command === 'node') return args
  const require = createRequire(join(process.cwd(), 'package.json'))
  const manifestPath = require.resolve(`${command}/package.json`)
  const { bin } = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const entries = Object.values(bin ?? {})
  const entry = typeof bin === 'string' ? bin : bin?.[command] ?? (entries.length === 1 ? entries[0] : undefined)
  if (!entry) throw new Error(`No executable found for ${command}`)
  return [resolve(dirname(manifestPath), entry), ...args]
}

const commandArgs = resolveArgs()
const useProcessGroup = process.platform !== 'win32'
mkdirSync(tempRoot, { recursive: true })
const runDir = mkdtempSync(join(tempRoot, `run-${process.pid}-`))
let forwardedSignal
let child

function forwardSignal(signal) {
  if (forwardedSignal) return
  forwardedSignal = signal
  if (!child?.pid) return
  try {
    if (useProcessGroup) process.kill(-child.pid, signal)
    else child.kill(signal)
  } catch (error) {
    if (error.code !== 'ESRCH') console.error(`[with-temp-dir] ${error.message}`)
  }
}

const signals = useProcessGroup ? ['SIGINT', 'SIGTERM', 'SIGHUP'] : ['SIGINT', 'SIGTERM']
for (const signal of signals) process.on(signal, () => forwardSignal(signal))

try {
  const result = await new Promise((resolveExit, reject) => {
    child = spawn(process.execPath, commandArgs, {
      detached: useProcessGroup,
      env: {
        ...process.env,
        DREAMLOOM_TEMP_ROOT: runDir,
        TMPDIR: runDir,
        TMP: runDir,
        TEMP: runDir,
      },
      stdio: 'inherit',
    })
    child.once('error', reject)
    child.once('close', (code, signal) => resolveExit({ code, signal }))
  })
  const signal = forwardedSignal ?? result.signal
  process.exitCode = signal ? 128 + constants.signals[signal] : result.code
} finally {
  rmSync(runDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
}
