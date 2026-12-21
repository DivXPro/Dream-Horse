// @vitest-environment node
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { modelingProtocol, modelingWorkerProtocol } from '@camera-sdk/modeling/kernel'

it('ships the Rust kernel matching the Workbench Worker protocol', async () => {
  const entry = createRequire(import.meta.url).resolve('@dreamerbird/workbench')
  const bytes = readFileSync(join(dirname(entry), 'scene/modeling/kernel.wasm'))
  const { instance } = await WebAssembly.instantiate(bytes)
  expect(modelingProtocol).toBe(25)
  expect(modelingWorkerProtocol).toBe(26)
  expect((instance.exports.abi_version as () => number)()).toBe(modelingProtocol)
})
