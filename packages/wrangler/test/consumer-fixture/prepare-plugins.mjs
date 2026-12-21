import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const fixture = fileURLToPath(new URL('.', import.meta.url))
const root = fileURLToPath(new URL('../../../..', import.meta.url))
const catalogDirectory = new URL('./public/wrangler-plugins/', import.meta.url)
const workshopAssets = new URL('../../../../apps/web/interaction-assets/', import.meta.url)
const pathComponent = JSON.parse(readFileSync(new URL('catalog.json', workshopAssets), 'utf8')).plugins
  .find(({ id, version }) => id === 'incoming-call-3d' && version === '1.2.0')
const runtimeEntries = [
  ['gsap', '3.15.1'],
  ['three', '0.185.1'],
]
const runtimes = Object.fromEntries(runtimeEntries.map(([name, version]) => [
  name, { version, moduleUrl: `./runtimes/${name}/${version}/${name}.mjs` },
]))
const modules = [
  { id: 'incoming-call', version: '1.0.0', filename: 'plugin.mjs', requires: ['gsap'] },
  { id: 'incoming-call-3d', version: '1.0.0', filename: 'phone.mjs', requires: ['three'] },
].map(({ filename, ...plugin }) => ({
  plugin: { ...plugin, moduleUrl: `./${plugin.id}/${plugin.version}/${filename}` },
  source: `wrangler-plugin-${plugin.id}/dist/${filename}`,
}))

const catalog = {
  schemaVersion: 1,
  runtimes,
  plugins: [
    ...modules.map(({ plugin }) => plugin),
    pathComponent,
    {
      id: 'incoming-call-blob',
      version: '1.0.0',
      sourceUrl: '/api/interaction-plugins/incoming-call-blob/1.0.0/source',
      requires: ['gsap'],
    },
  ],
}
for (const [source, destination] of [
  ...modules.map(({ source, plugin }) => [source, plugin.moduleUrl]),
  ['wrangler-plugin-incoming-call-3d/dist/phone-v1.2.mjs', pathComponent.moduleUrl],
  ...runtimeEntries.map(([name]) => [`wrangler-plugin-runtimes/dist/${name}.mjs`, runtimes[name].moduleUrl]),
]) {
  const path = fileURLToPath(new URL(destination, catalogDirectory))
  mkdirSync(dirname(path), { recursive: true })
  copyFileSync(`${root}/packages/${source}`, path)
}
const samples = new URL('samples/', catalogDirectory)
mkdirSync(fileURLToPath(samples), { recursive: true })
for (const name of ['phone-paths.json', 'phone.webm']) {
  copyFileSync(new URL(`samples/${name}`, workshopAssets), new URL(name, samples))
}
writeFileSync(new URL('catalog.json', catalogDirectory), `${JSON.stringify(catalog, null, 2)}\n`)
console.log(`Prepared same-origin plugin catalog in ${fixture}public/wrangler-plugins/`)
