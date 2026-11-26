import type { FastifyInstance, FastifyReply } from 'fastify'
import { resolveAgentLocale } from '@dreamloom/agent-runtime/i18n/locale'
import { ProviderSettingsError } from '../settings/service.js'

function errorEnvelope(reply: FastifyReply, err: unknown) {
  if (err instanceof ProviderSettingsError) {
    return reply.code(400).send({ error: { code: 'INVALID_SETTINGS', message: err.message } })
  }
  throw err
}

/**
 * Global provider/API settings; not scoped to a drama. Module labels,
 * descriptions and warnings are localized server-side from the request's
 * Accept-Language (the web stamps it on every fetch), so the settings page has
 * one source of copy instead of a Chinese payload rendered inside an English
 * shell.
 */
export function settingsRoutes(app: FastifyInstance) {
  app.get('/api/settings/providers', async (request) =>
    app.providerSettings.view(resolveAgentLocale(request.headers['accept-language'])),
  )

  if (app.providerSettings.magpieEnabled) {
    app.get('/api/settings/providers/magpie/catalog', async (_request, reply) => {
      reply.header('cache-control', 'no-store')
      return app.providerSettings.magpieCatalog()
    })
  }

  app.post('/api/settings/providers/custom/probe', { bodyLimit: 16 * 1024 }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    const controller = new AbortController()
    const onClose = () => controller.abort()
    reply.raw.once('close', onClose)
    try {
      return await app.providerSettings.customProviderProbe(request.body, controller.signal)
    } catch (err) {
      return errorEnvelope(reply, err)
    } finally {
      reply.raw.off('close', onClose)
    }
  })

  app.put('/api/settings/providers', async (request, reply) => {
    const locale = resolveAgentLocale(request.headers['accept-language'])
    try {
      const response = await app.providerSettings.update(request.body, locale)
      // Routes read app.imageGen/videoGen/agentLlm per request, so publishing
      // the rebuilt registries here makes the change effective immediately.
      app.providerSettings.applyTo(app)
      return response
    } catch (err) {
      return errorEnvelope(reply, err)
    }
  })
}
