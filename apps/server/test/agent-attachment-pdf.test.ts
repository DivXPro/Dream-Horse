import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { resolvePdfjsRoot } from '@dreamloom/agent-runtime/agent/attachments/pdf'

test('resolves the pdfjs root via import.meta.url under ESM', () => {
  const root = resolvePdfjsRoot()
  expect(existsSync(join(root, 'standard_fonts'))).toBe(true)
  expect(existsSync(join(root, 'wasm'))).toBe(true)
})

test('resolves the pdfjs root from the bundled CJS main.cjs set', () => {
  // 模拟 esbuild CJS bundle 场景:import.meta.url 为 undefined,以 bundle 的
  // __filename(apps/desktop/dist/main.cjs)为基准解析 pdfjs-dist。
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..')
  const bundlePath = join(repoRoot, 'apps/desktop/dist/main.cjs')
  const root = resolvePdfjsRoot(bundlePath)
  expect(existsSync(join(root, 'standard_fonts'))).toBe(true)
  expect(existsSync(join(root, 'wasm'))).toBe(true)
})
