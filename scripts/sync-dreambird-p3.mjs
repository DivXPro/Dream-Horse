// Temporary source distribution until Workbench exposes /collaboration on npm.
// Run after pnpm --filter @dreamerbird/workbench build:scene in DreamBird.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(process.argv[2] ?? '../dreambird-main')
const target = fileURLToPath(new URL('../packages/script-core/src/vendor/dreambird/', import.meta.url))
const dist = resolve(root, 'packages/workbench/dist')
mkdirSync(target, { recursive: true })
copyFileSync(resolve(root, 'LICENSE'), target + 'LICENSE')
copyFileSync(resolve(dist, 'collaboration.mjs'), target + 'protocol.js')
for (const file of ['protocol', 'remote', 'staticMove']) {
  const types = readFileSync(resolve(dist, 'scene/collaboration', file + '.d.ts'), 'utf8')
  writeFileSync(target + file + '.d.ts', types.replace(/\/\/# sourceMappingURL=.*/, '').replace(/from '(\.\/\w+)'/g, "from '$1.js'"))
}
