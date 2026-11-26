import type { FastifyInstance } from 'fastify'
import { DataRootError, type LocalDataRoot } from '../storage/data-root.js'

type Options = {
  root: LocalDataRoot
  pickDirectory?: ((current: string) => Promise<string | null>) | undefined
}

export async function dataRootSettingsRoutes(app: FastifyInstance, { root, pickDirectory }: Options) {
  app.addHook('onRequest', async (request, reply) => {
    reply.header('cache-control', 'no-store')
    const { host, origin } = request.headers
    const localHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host ?? '')
    const localPeer = /^(?:127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(request.ip)
    const localOrigin = origin === undefined || origin === `http://${host}` || origin === `https://${host}`
    if (!localHost || !localPeer || !localOrigin || request.headers['sec-fetch-site'] === 'cross-site') {
      return reply.code(403).send({ error: { code: 'LOCAL_DATA_ROOT_ONLY', message: 'Use local app settings to change the data root.' } })
    }
  })

  const url = '/api/settings/data-root'
  const view = () => ({ ...root.view(), canPick: Boolean(pickDirectory) })
  app.get(url, view)
  app.put<{ Body: { directory?: unknown } }>(url, { bodyLimit: 16 * 1024 }, async (request, reply) => {
    try {
      root.schedule(request.body?.directory)
      return view()
    } catch (err) {
      if (err instanceof DataRootError) {
        return reply.code(400).send({ error: { code: err.code, message: err.message } })
      }
      throw err
    }
  })
  if (pickDirectory) {
    app.post(`${url}/pick`, async () => ({ directory: await pickDirectory(root.view().pendingDirectory ?? root.directory) }))
  }
}
