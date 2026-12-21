import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const scripts = dirname(fileURLToPath(import.meta.url))
const wrapper = join(scripts, 'with-temp-dir.mjs')
const tempRoot = join(scripts, '../.tmp')
const probe = `
  const fs = require('node:fs')
  const os = require('node:os')
  const path = require('node:path')
  const dir = os.tmpdir()
  fs.writeFileSync(path.join(dir, 'probe'), 'temporary')
  console.log(dir)
`

for (const status of [0, 7]) {
  test(`cleans up after exit ${status} and preserves the status`, () => {
    const result = spawnSync(process.execPath, [wrapper, 'node', '-e', `${probe}\nprocess.exit(${status})`], {
      encoding: 'utf8',
    })
    assert.equal(result.status, status, result.stderr)
    const dir = result.stdout.trim()
    assert.ok(isAbsolute(dir))
    assert.match(relative(tempRoot, dir), /^run-[^/\\]+$/)
    assert.equal(existsSync(dir), false)
  })
}

for (const [signal, status] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  test(`cleans up on ${signal} without deleting another run's directory`, {
    skip: process.platform === 'win32',
    timeout: 10_000,
  }, async (context) => {
    const children = []
    context.after(() => {
      for (const child of children) {
        if (child.exitCode === null) child.kill('SIGTERM')
      }
    })
    const start = async () => {
      const child = spawn(process.execPath, [wrapper, 'node', '-e', `${probe}\nsetInterval(() => {}, 100)`], {
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      children.push(child)
      const closed = once(child, 'close')
      const dir = await Promise.race([
        once(child.stdout, 'data').then(([chunk]) => String(chunk).trim()),
        closed.then(([code]) => { throw new Error(`Wrapper exited early (${code})`) }),
      ])
      assert.ok(existsSync(join(dir, 'probe')))
      return { child, closed, dir }
    }

    const first = await start()
    const second = await start()
    assert.notEqual(first.dir, second.dir)
    first.child.kill(signal)
    assert.deepEqual(await first.closed, [status, null])
    assert.equal(existsSync(first.dir), false)
    assert.ok(existsSync(join(second.dir, 'probe')))
    second.child.kill('SIGTERM')
    assert.deepEqual(await second.closed, [143, null])
    assert.equal(existsSync(second.dir), false)
  })
}
