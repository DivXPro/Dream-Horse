import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { resolveAgentLocale } from '@dreamloom/agent-runtime/i18n/locale'
import { LIBTV_OAUTH_CALLBACK_PATH } from '../libtv/oauth.js'
import { ProviderSettingsError } from '../settings/service.js'

function errorEnvelope(reply: FastifyReply, err: unknown) {
  if (err instanceof ProviderSettingsError) {
    return reply.code(400).send({ error: { code: 'INVALID_SETTINGS', message: err.message } })
  }
  throw err
}

async function providerProbe(reply: FastifyReply, run: (signal: AbortSignal) => Promise<unknown>) {
  reply.header('cache-control', 'no-store')
  const controller = new AbortController()
  const onClose = () => controller.abort()
  reply.raw.once('close', onClose)
  try {
    return await run(controller.signal)
  } catch (err) {
    return errorEnvelope(reply, err)
  } finally {
    reply.raw.off('close', onClose)
  }
}

async function requireLocalLibTV(request: FastifyRequest, reply: FastifyReply) {
  const { host, origin } = request.headers
  const localHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host ?? '')
  const localPeer = /^(?:127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(request.ip)
  const localOrigin = origin === undefined || origin === `http://${host}` || origin === `https://${host}`
  const callback = request.routeOptions.url === LIBTV_OAUTH_CALLBACK_PATH
  if (!localHost || !localPeer || (!callback && (!localOrigin || request.headers['sec-fetch-site'] === 'cross-site'))) {
    return reply.code(403).send({
      error: { code: 'LOCAL_LIBTV_AUTHORIZATION_ONLY', message: 'Use local DreamLoom settings to authorize LibTV.' },
    })
  }
}

/**
 * Global provider/API settings; not scoped to a drama. Module labels,
 * descriptions and warnings are localized server-side from the request's
 * Accept-Language (the web stamps it on every fetch), so the settings page has
 * one source of copy instead of a Chinese payload rendered inside an English
 * shell.
 */
export function settingsRoutes(app: FastifyInstance) {
  app.get('/api/settings/providers', async (request, reply) => {
    reply.header('cache-control', 'no-store')
    return app.providerSettings.view(resolveAgentLocale(request.headers['accept-language']))
  })

  app.post('/api/settings/providers/libtv/authorize', { onRequest: requireLocalLibTV }, async (request, reply) =>
    providerProbe(reply, (signal) => app.providerSettings.startLibTVAuthorization(request.headers.origin ?? '', signal)),
  )

  app.get<{ Querystring: { state?: string; code?: string } }>(LIBTV_OAUTH_CALLBACK_PATH, {
    onRequest: requireLocalLibTV,
    exposeHeadRoute: false,
  }, async (request, reply) => {
    reply.headers({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
    reply.type('text/plain; charset=utf-8')
    const { state, code } = request.query
    const chinese = resolveAgentLocale(request.headers['accept-language']) === 'zh-CN'
    try {
      await app.providerSettings.completeLibTVAuthorization(
        typeof state === 'string' ? state : '',
        typeof code === 'string' ? code : '',
      )
      app.providerSettings.applyTo(app)
      return reply.send(chinese
        ? 'LibTV 授权完成。请关闭此页面并返回 DreamLoom。'
        : 'LibTV is authorized. Close this page and return to DreamLoom.')
    } catch (error) {
      return reply.code(error instanceof ProviderSettingsError ? 400 : 502).send(chinese
        ? 'LibTV 授权未完成。请返回 DreamLoom 的设置重试。'
        : 'LibTV authorization did not complete. Return to DreamLoom settings to try again.')
    }
  })

  app.delete('/api/settings/providers/libtv/connection', { onRequest: requireLocalLibTV }, async (request, reply) => {
    try {
      await app.providerSettings.disconnectLibTVAuthorization()
      app.providerSettings.applyTo(app)
      return app.providerSettings.view(resolveAgentLocale(request.headers['accept-language']))
    } catch (error) {
      return errorEnvelope(reply, error)
    }
  })

  if (app.providerSettings.magpieEnabled) {
    app.get('/api/settings/providers/magpie/catalog', async (_request, reply) => {
      reply.header('cache-control', 'no-store')
      return app.providerSettings.magpieCatalog()
    })
  }

  app.post('/api/settings/providers/custom/probe', { bodyLimit: 16 * 1024 }, async (request, reply) =>
    providerProbe(reply, (signal) => app.providerSettings.customProviderProbe(request.body, signal)),
  )
  app.post<{ Params: { id: string } }>('/api/settings/providers/agent-llm/:id/catalog', { bodyLimit: 16 * 1024 }, async (request, reply) =>
    providerProbe(reply, (signal) => app.providerSettings.agentProviderModelCatalog(request.params.id, request.body, signal)),
  )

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
