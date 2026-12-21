// @vitest-environment node
// DREAMLOOM_TEST_WEB_DIST=1 after the Web build. Exercise actual wall-clock
// deadlines so Worker startup and WASM instantiation are included.
import { readdir, readFile } from 'node:fs/promises'
import { Worker as NodeWorker } from 'node:worker_threads'
import { expect, test } from 'vitest'
import { emptyTopology, editTopology } from '@camera-sdk/modeling/editable'
import { ModelingRuntime } from '@camera-sdk/modeling/runtime'

test.runIf(process.env.DREAMLOOM_TEST_WEB_DIST === '1')(
  'production modeling Worker tolerates a slow start, times out a stalled batch and recovers',
  async () => {
    const assets = new URL('../dist/assets/', import.meta.url)
    const files = await readdir(assets)
    const asset = async (pattern: RegExp) => {
      const matches = files.filter(file => pattern.test(file))
      expect(matches).toHaveLength(1)
      return readFile(new URL(matches[0]!, assets))
    }
    const wasmUrl = 'data:application/wasm;base64,' + (await asset(/^kernel-.*\.wasm$/)).toString('base64')
    const script = await asset(/^modeling\.worker-.*\.js$/)
    const threads: NodeWorker[] = []

    // Delay delivery on the worker thread, never the main thread or the SDK timer.
    // The production bundle still fetches, instantiates and evaluates the real kernel.
    function worker(delays: number[]) {
      const thread = new NodeWorker(`
        const { parentPort, workerData } = require('node:worker_threads')
        global.self = { postMessage: (message, options) => parentPort.postMessage(message, options?.transfer) }
        ;${script.toString()}
        parentPort.on('message', data => {
          const delay = workerData.shift()
          if (delay) setTimeout(() => self.onmessage({ data }), delay)
          else self.onmessage({ data })
        })
      `, { eval: true, workerData: delays })
      threads.push(thread)
      const port = {
        onmessage: null as Worker['onmessage'],
        onerror: null as Worker['onerror'],
        postMessage: (data: unknown) => thread.postMessage(data),
        terminate: () => { void thread.terminate() },
      } as Worker
      thread.on('message', data => port.onmessage?.({ data } as MessageEvent))
      thread.on('error', error => port.onerror?.({ message: error.message } as ErrorEvent))
      return port
    }

    const size = { width: 1, height: 2, depth: 3 }
    let starts = 0
    const warm = new ModelingRuntime({ wasmUrl, workerFactory: () => worker(++starts === 1 ? [6_000, 60_000] : []) })
    const cold = new ModelingRuntime({ wasmUrl, workerFactory: () => worker([60_000]) })
    try {
      const started = performance.now()
      const coldTimeout = cold.evaluate({}, size).catch((error: Error) => ({ error, elapsed: performance.now() - started }))
      const topology = Promise.allSettled([editTopology(emptyTopology(), [{ op: 'createVertex', position: [1, 2, 3] }], 0, {
        wasmUrl, workerFactory: () => worker([11_000]),
      })])
      const first = await warm.evaluate({}, size)
      expect(first?.indices).toHaveLength(36)
      const queuedAt = performance.now()
      const batch = await Promise.allSettled(Array.from({ length: 64 }, () => warm.evaluate({}, size)))
      const elapsed = performance.now() - queuedAt
      expect(elapsed).toBeGreaterThanOrEqual(14_900)
      expect(elapsed).toBeLessThan(30_000)
      expect(batch).toHaveLength(64)
      for (const result of batch) {
        expect(result).toMatchObject({ status: 'rejected', reason: new Error('Modeling timed out') })
      }
      expect(await topology).toMatchObject([{
        status: 'fulfilled', value: { mesh: { vertices: [{ position: [1, 2, 3] }] } },
      }])
      const recovered = await Promise.all(Array.from({ length: 64 }, () => warm.evaluate({}, size)))
      expect(recovered.every(packet => packet?.indices.length === 36)).toBe(true)
      expect(starts).toBe(2)
      const timedOut = await coldTimeout
      expect(timedOut).toMatchObject({ error: new Error('Modeling timed out') })
      if (!timedOut || !('elapsed' in timedOut)) throw new Error('Cold Worker did not time out')
      expect(timedOut.elapsed).toBeGreaterThanOrEqual(29_900)
    } finally {
      warm.dispose()
      cold.dispose()
      await Promise.all(threads.map(thread => thread.terminate()))
    }
  },
  75_000,
)
