// Run after the Web production build with DREAMLOOM_TEST_WEB_DIST=1.
import { once } from 'node:events'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { expect, test } from 'vitest'
import { startDesktopRuntime } from '../src/runtime.js'

test.runIf(process.env.DREAMLOOM_TEST_WEB_DIST === '1')('desktop serves a working production modeling Worker and WASM pair', async () => {
  const webDistDir = fileURLToPath(new URL('../../web/dist', import.meta.url))
  const files = await readdir(join(webDistDir, 'assets'))
  const workDir = await mkdtemp(join(tmpdir(), 'dreamloom-modeling-'))
  let runtime: Awaited<ReturnType<typeof startDesktopRuntime>> | undefined
  let worker: Worker | undefined
  try {
    const host = runtime = await startDesktopRuntime({
      userDataDir: join(workDir, 'user'),
      resourcesDir: fileURLToPath(new URL('../../server', import.meta.url)),
      webDistDir,
      pickDataDirectory: async () => join(workDir, 'data'),
      env: { OCR_AUTO_INSTALL: '0' },
    })
    async function asset(pattern: RegExp, mime: string) {
      const matches = files.filter(file => pattern.test(file))
      expect(matches).toHaveLength(1)
      const response = await fetch(host.origin + '/assets/' + matches[0], {
        headers: { 'x-dreamloom-local-token': host.token },
        redirect: 'error',
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toContain(mime)
      return Buffer.from(await response.arrayBuffer())
    }
    const wasm = await asset(/^kernel-.*\.wasm$/, 'application/wasm')
    const script = await asset(/^modeling\.worker-.*\.js$/, 'javascript')
    // Adapt the Web Worker message port only. Execute the actual Vite output.
    worker = new Worker(`
      const { parentPort } = require('node:worker_threads')
      global.self = { postMessage: message => parentPort.postMessage(message) }
      ;${script.toString()}
      parentPort.on('message', data => self.onmessage({ data }))
    `, { eval: true })
    const reply = once(worker, 'message')
    worker.postMessage({
      id: 1, protocol: 24, url: 'data:application/wasm;base64,' + wasm.toString('base64'),
      size: { width: 1, height: 2, depth: 3 },
    })
    const [result] = await reply
    expect(result.error).toBeUndefined()
    expect(result.mesh.indices).toHaveLength(36)
  } finally {
    await worker?.terminate()
    await runtime?.close()
    await rm(workDir, { recursive: true, force: true })
  }
}, 60_000)
