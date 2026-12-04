import { execFileSync } from 'node:child_process'
import { copyFile, cp, mkdir, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const root = fileURLToPath(new URL('../', import.meta.url))
const packages = join(root, 'packages')
export const pluginSourceAssets = join(root, 'apps/web/interaction-assets')
const sampleAudio = join(packages, 'wrangler/test/consumer-fixture/public')
const windows = process.platform === 'win32'

const modules = [
  ['incoming-call/1.0.0/plugin.mjs', 'wrangler-plugin-incoming-call/dist/plugin.mjs'],
  ['incoming-call-3d/1.0.0/phone.mjs', 'wrangler-plugin-incoming-call-3d/dist/phone.mjs'],
  ['incoming-call-3d/1.1.0/phone.mjs', 'wrangler-plugin-incoming-call-3d/dist/phone-v1.1.mjs'],
  ['incoming-call-3d/1.2.0/phone.mjs', 'wrangler-plugin-incoming-call-3d/dist/phone-v1.2.mjs'],
  ['card-box/1.0.0/card-box.mjs', 'wrangler-plugin-card-box/dist/card-box.mjs'],
  ['card-box/1.1.0/card-box.mjs', 'wrangler-plugin-card-box/dist/card-box-v1.1.mjs'],
  ['runtimes/gsap/3.15.1/gsap.mjs', 'wrangler-plugin-runtimes/dist/gsap.mjs'],
  ['runtimes/three/0.185.1/three.mjs', 'wrangler-plugin-runtimes/dist/three.mjs'],
]

export async function buildWranglerPlugins(output) {
  await mkdir(dirname(output), { recursive: true })
  await mkdir(output)
  try {
    execFileSync(windows ? 'corepack.cmd' : 'corepack', [
      'pnpm',
      '--filter', '@dreamloom/wrangler-plugin-runtimes',
      '--filter', '@dreamloom/wrangler-plugin-incoming-call...',
      '--filter', '@dreamloom/wrangler-plugin-incoming-call-3d',
      '--filter', '@dreamloom/wrangler-plugin-card-box',
      'build',
    ], { cwd: root, stdio: 'inherit', shell: windows })

    await cp(pluginSourceAssets, output, { recursive: true })
    for (const [path, source] of modules) {
      const destination = join(output, path)
      await mkdir(dirname(destination), { recursive: true })
      await copyFile(join(packages, source), destination)
    }
    const samples = [
      ['call-dialogue.mp3', 'call-dialogue.mp3'],
      ['call-reply-parking.mp3', 'call-reply-parking.mp3'],
      ['call-reply-wait.mp3', 'call-reply-wait.mp3'],
      ['call-reply-parking.mp3', 'call-reply-a.mp3'],
      ['call-reply-wait.mp3', 'call-reply-b.mp3'],
    ]
    for (const [source, name] of samples) {
      await copyFile(join(sampleAudio, source), join(output, 'samples', name))
    }
  } catch (error) {
    await rm(output, { recursive: true, force: true })
    throw error
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const { values } = parseArgs({ options: { out: { type: 'string' } } })
    if (!values.out) throw new Error('Usage: node scripts/build-wrangler-plugins.mjs --out <new-directory>')
    await buildWranglerPlugins(resolve(values.out))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
