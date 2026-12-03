import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineConfig, type Plugin, type ViteDevServer } from 'vite'

export function incomingCallSourceApi(): Plugin {
  function configureServer({ config, middlewares }: Pick<ViteDevServer, 'config' | 'middlewares'>) {
    middlewares.use(async (request, response, next) => {
      const path = request.url?.split('?')[0]
      if (request.method !== 'GET' || path !== '/api/interaction-plugins/incoming-call-blob/1.0.0/source') {
        next()
        return
      }
      try {
        const source = await readFile(join(config.publicDir, 'wrangler-plugins/incoming-call/1.0.0/plugin.mjs'))
        response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
        response.end(source)
      } catch {
        response.writeHead(404).end()
      }
    })
  }

  return { name: 'wrangler-incoming-call-source-api', configureServer, configurePreviewServer: configureServer }
}

export default defineConfig({
  plugins: [incomingCallSourceApi()],
  define: {
    __WRANGLER_PLUGIN_ORIGIN__: JSON.stringify(process.env.WRANGLER_PLUGIN_ORIGIN ?? ''),
  },
})
