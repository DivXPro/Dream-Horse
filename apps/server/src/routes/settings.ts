import type { FastifyInstance, FastifyReply } from 'fastify'
import { ProviderSettingsError } from '../settings/service.js'

function errorEnvelope(reply: FastifyReply, err: unknown) {
  if (err instanceof ProviderSettingsError) {
    return reply.code(400).send({ error: { code: 'INVALID_SETTINGS', message: err.message } })
  }
  throw err
}

/** Global provider/API settings; not scoped to a workspace. */
export function settingsRoutes(app: FastifyInstance) {
  app.get('/api/settings/providers', async () => app.providerSettings.view())

  app.put('/api/settings/providers', async (request, reply) => {
    try {
      const response = await app.providerSettings.update(request.body)
      // Routes read app.imageGen/videoGen/agentLlm per request, so publishing
      // the rebuilt registries here makes the change effective immediately.
      app.providerSettings.applyTo(app)
      return response
    } catch (err) {
      return errorEnvelope(reply, err)
    }
  })
}
