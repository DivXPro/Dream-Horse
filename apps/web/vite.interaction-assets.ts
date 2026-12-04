import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { Plugin } from 'vite'

const prefix = '/wrangler-plugins/'
const packages = new URL('../../packages/', import.meta.url)
const assets = new URL('./interaction-assets/', import.meta.url)
const fixture = new URL('wrangler/test/consumer-fixture/public/', packages)
const files = new Map([
  ['catalog.json', new URL('catalog.json', assets)],
  ['samples/phone.json', new URL('samples/phone.json', assets)],
  ['samples/card-box.json', new URL('samples/card-box.json', assets)],
  ['samples/card-box.webm', new URL('samples/card-box.webm', assets)],
  ['samples/phone.webm', new URL('samples/phone.webm', assets)],
  ['samples/call-dialogue.mp3', new URL('call-dialogue.mp3', fixture)],
  ['samples/call-reply-parking.mp3', new URL('call-reply-parking.mp3', fixture)],
  ['samples/call-reply-wait.mp3', new URL('call-reply-wait.mp3', fixture)],
  ['incoming-call/1.0.0/plugin.mjs', new URL('wrangler-plugin-incoming-call/dist/plugin.mjs', packages)],
  ['incoming-call-3d/1.0.0/phone.mjs', new URL('wrangler-plugin-incoming-call-3d/dist/phone.mjs', packages)],
  ['incoming-call-3d/1.1.0/phone.mjs', new URL('wrangler-plugin-incoming-call-3d/dist/phone-v1.1.mjs', packages)],
  ['card-box/1.0.0/card-box.mjs', new URL('wrangler-plugin-card-box/dist/card-box.mjs', packages)],
  ['runtimes/gsap/3.15.1/gsap.mjs', new URL('wrangler-plugin-runtimes/dist/gsap.mjs', packages)],
  ['runtimes/three/0.185.1/three.mjs', new URL('wrangler-plugin-runtimes/dist/three.mjs', packages)],
])
const contentTypes: Record<string, string> = {
  json: 'application/json',
  mjs: 'text/javascript',
  mp3: 'audio/mpeg',
  webm: 'video/webm',
}

export function interactionPluginAssets(): Plugin {
  let destination: string
  return {
    name: 'dreamloom-interaction-assets',
    configResolved(config) {
      destination = resolve(config.root, config.build.outDir, prefix.slice(1))
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split('?')[0] ?? ''
        const name = path.startsWith(prefix) ? path.slice(prefix.length) : undefined
        const file = name && files.get(name)
        if (!file || (request.method !== 'GET' && request.method !== 'HEAD')) return next()
        void readFile(file).then((data) => {
          response.setHeader('Content-Type', contentTypes[name.split('.').at(-1) ?? ''] ?? 'application/octet-stream')
          response.setHeader('Content-Length', data.length)
          response.end(request.method === 'HEAD' ? undefined : data)
        }, next)
      })
    },
    async writeBundle() {
      await Promise.all([...files].map(async ([name, source]) => {
        const target = join(destination, name)
        await mkdir(dirname(target), { recursive: true })
        await copyFile(source, target)
      }))
    },
  }
}
