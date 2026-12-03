import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const fixture = fileURLToPath(new URL('.', import.meta.url))
const root = fileURLToPath(new URL('../../../..', import.meta.url))
const catalogDirectory = new URL('./public/wrangler-plugins/', import.meta.url)
const pluginDirectory = new URL('./incoming-call/1.0.0/', catalogDirectory)
const runtimeDirectory = new URL('./runtimes/gsap/3.15.1/', catalogDirectory)
mkdirSync(pluginDirectory, { recursive: true })
mkdirSync(runtimeDirectory, { recursive: true })

copyFileSync(`${root}/packages/wrangler-plugin-incoming-call/dist/plugin.mjs`, fileURLToPath(new URL('plugin.mjs', pluginDirectory)))
copyFileSync(`${root}/packages/wrangler-plugin-runtimes/dist/gsap.mjs`, fileURLToPath(new URL('gsap.mjs', runtimeDirectory)))

const catalog = {
  schemaVersion: 1,
  runtimes: {
    gsap: { version: '3.15.1', moduleUrl: './runtimes/gsap/3.15.1/gsap.mjs' },
  },
  plugins: [
    {
      id: 'incoming-call',
      version: '1.0.0',
      moduleUrl: './incoming-call/1.0.0/plugin.mjs',
      requires: ['gsap'],
    },
    {
      id: 'incoming-call-blob',
      version: '1.0.0',
      sourceUrl: '/api/interaction-plugins/incoming-call-blob/1.0.0/source',
      requires: ['gsap'],
    },
  ],
}
writeFileSync(new URL('catalog.json', catalogDirectory), `${JSON.stringify(catalog, null, 2)}\n`)
console.log(`Prepared same-origin plugin catalog in ${fixture}public/wrangler-plugins/`)
