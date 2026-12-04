import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const windows = process.platform === 'win32'
execFileSync(windows ? 'corepack.cmd' : 'corepack', [
  'pnpm',
  '--filter', '@dreamloom/wrangler-plugin-runtimes',
  '--filter', '@dreamloom/wrangler-plugin-incoming-call',
  '--filter', '@dreamloom/wrangler-plugin-incoming-call-3d',
  '--filter', '@dreamloom/wrangler-plugin-card-box',
  'build',
], { cwd: root, stdio: 'inherit', shell: windows })
