import type { FastifyInstance, FastifyReply } from 'fastify'
import { interactionComponentGuideRoute } from '../agent/delegated-routes.js'
import { presentCatalog, registryApiPath, versionRefSchema } from '../interaction-plugins/catalog.js'
import { runtimeEntryFile } from '../interaction-plugins/package.js'
import { InteractionPluginRegistryError, type InteractionPluginRegistry } from '../interaction-plugins/registry.js'
import { sendMediaBytes } from './assets.js'

type FileParams = { id: string; version: string; '*': string }

function notFound(reply: FastifyReply) {
  return reply.code(404).send({
    error: { code: 'INTERACTION_PLUGIN_NOT_FOUND', message: 'Interaction plugin registry file or version not found' },
  })
}

export async function interactionPluginRoutes(
  app: FastifyInstance,
  { registry }: { registry?: InteractionPluginRegistry },
) {
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('cache-control', 'no-store').header('x-content-type-options', 'nosniff')
  })
  app.setErrorHandler((error, _request, reply) => {
    if (!(error instanceof InteractionPluginRegistryError)) throw error
    const code = error.statusCode === 503 ? 'INTERACTION_PLUGIN_CATALOG_UNAVAILABLE' : 'INTERACTION_PLUGIN_RELEASE_UNAVAILABLE'
    return reply.code(error.statusCode).send({ error: { code, message: error.message } })
  })

  app.get<{ Querystring: { refresh?: string; id?: string; version?: string } }>(`${registryApiPath}/catalog.json`, async (request) => {
    const ref = versionRefSchema.safeParse(request.query)
    return registry ? registry.catalog(request.query.refresh === '1', ref.data) : presentCatalog()
  })

  app.get<{ Querystring: { id?: string; version?: string; metadataOnly?: string } }>(
    interactionComponentGuideRoute, async ({ query }, reply) => {
      if (query.id === undefined && query.version === undefined) {
        return { components: registry ? await registry.listComponents() : [] }
      }
      const ref = versionRefSchema.safeParse(query)
      if (!ref.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_INTERACTION_PLUGIN_VERSION', message: 'Provide both a valid plugin ID and an exact version' },
        })
      }
      const component = await registry?.componentGuide(ref.data, query.metadataOnly === '1')
      return component ? { component } : notFound(reply)
    },
  )

  app.get<{ Params: FileParams }>(`${registryApiPath}/plugins/:id/:version/*`, async (request, reply) => {
    const ref = versionRefSchema.safeParse(request.params)
    if (!registry || !ref.success) return notFound(reply)
    const file = await registry.pluginFile(ref.data, request.params['*'])
    if (!file) return notFound(reply)
    reply.type(file.contentType)
    if (file.contentType.startsWith('audio/') || file.contentType.startsWith('video/')) {
      return sendMediaBytes(reply, file.bytes, request.headers.range)
    }
    return reply.send(file.bytes)
  })

  app.get(`${registryApiPath}/runtimes/:id/:version/${runtimeEntryFile}`, async (request, reply) => {
    const ref = versionRefSchema.safeParse(request.params)
    if (!registry || !ref.success) return notFound(reply)
    const bytes = await registry.runtimeModule(ref.data)
    return bytes ? reply.type('text/javascript; charset=utf-8').send(bytes) : notFound(reply)
  })

  app.post(`${registryApiPath}/plugins/:id/:version/install`, async (request, reply) => {
    const ref = versionRefSchema.safeParse(request.params)
    if (!registry || !ref.success || !await registry.install(ref.data)) return notFound(reply)
    return reply.code(204).send()
  })
}
