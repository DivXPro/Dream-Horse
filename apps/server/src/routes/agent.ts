import { randomUUID } from 'node:crypto'
import { UI_MESSAGE_STREAM_HEADERS, safeValidateUIMessages } from 'ai'
import type { UIMessage } from 'ai'
import { eq } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { CameraAgentError, type CameraAgentCapability, type CameraAgentExecutor, type CameraAgentScope } from '@dreamloom/script-core/camera-agent'
import { AgentRequestError, agentModelUnavailable, createAgentRuntime, selectAgentModel } from '@dreamloom/agent-runtime'
import type { AgentModelSelection, AgentRuntimeOptions } from '@dreamloom/agent-runtime'
import { parseAgentChatBody, parseAgentModelSelection } from '@dreamloom/agent-runtime/chat-body'
import type { AgentStepBudgets } from '@dreamloom/agent-runtime'
import { agentProviderCatalog } from '@dreamloom/agent-runtime/http'
import { deliverAgentSse, deliverAgentStream } from '@dreamloom/agent-runtime/sse'
import { resolveAgentLocale } from '@dreamloom/agent-runtime/i18n/locale'
import { createSteerInbox } from '@dreamloom/agent-runtime/steer-inbox'
import { AgentSessionsStore } from '../agent/sessions.js'
import type { AgentSessionPatch } from '../agent/sessions.js'
import { generateSessionTitle } from '@dreamloom/agent-runtime/agent/session-title'
import { canEditCameraSession, invalidMcpRefresh, requireTenant } from '../tenancy.js'
import type { Tenant } from '../tenancy.js'
import { createInjectAgentApi } from '../agent/tools/api.js'
import { createAssetCatalog } from '../agent/asset-catalog.js'
import { dramas } from '../db/schema.js'
import { isAssetType } from '../storage/assets.js'
import type { createRemoteAgent } from '../agent/remote.js'
import { agentMcpCredentialsRoute, agentMcpRefreshRoute, agentMcpRoute } from '../agent/delegated-routes.js'
import type { McpCredentialStore } from '../agent/mcp-credentials.js'
import type { createBrowserCamera } from '../agent/browser-camera.js'

function invalidBody(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: { code: 'INVALID_BODY', message } })
}

function agentRequestError(reply: FastifyReply, error: unknown) {
  if (!(error instanceof AgentRequestError)) throw error
  return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } })
}

const sessionNotFound = () => new AgentRequestError(404, 'SESSION_NOT_FOUND', 'agent session not found')
const sessionKey = (dramaId: string, userId: string, sessionId: string) =>
  JSON.stringify([dramaId, userId, sessionId])

type ActiveTurn = { stop(): void; disconnect(): void; done: Promise<void>; steer(message: UIMessage): Promise<boolean> }

export function agentRoutes(
  app: FastifyInstance,
  remote?: ReturnType<typeof createRemoteAgent>,
  mcp?: ReturnType<typeof createRemoteAgent>,
  mcpCredentials?: McpCredentialStore,
  cameraStudio?: CameraAgentCapability,
  browserCamera?: ReturnType<typeof createBrowserCamera>,
  stepBudgets?: AgentStepBudgets,
  loadPlugins?: AgentRuntimeOptions['loadPlugins'],
) {
  const sessions = new AgentSessionsStore(app.db)
  const agentChatProviders = () => app.providerSettings.agentChatProviders(app.agentLlm)
  const runtime = createAgentRuntime({
    providers: agentChatProviders,
    skillsDir: app.agentSkillsDir,
    ...(app.creativeSkills ? { creativeSkills: app.creativeSkills } : {}),
    ...(loadPlugins ? { loadPlugins } : {}),
    ...(stepBudgets ? { stepBudgets } : {}),
    attachmentLimits: app.agentAttachments.limits,
    ocr: app.ocr,
  })
  /** Turns that are either executing or waiting for a queued session write, keyed by session and turn. */
  const activeTurns = new Map<string, Map<string, ActiveTurn>>()
  let closing = false
  app.addHook('preClose', async () => {
    closing = true
    const active = [...activeTurns.values()].flatMap((turns) => [...turns.values()])
    for (const turn of active) {
      turn.disconnect()
      turn.stop()
    }
    await Promise.allSettled(active.map(({ done }) => done))
  })

  function authorizeCamera(scope: CameraAgentScope, execute: CameraAgentExecutor): CameraAgentExecutor {
    return async (command, signal, ...exportHandler) => {
      const authorized = await canEditCameraSession(app.db, sessions, scope)
      if (signal?.aborted) throw new CameraAgentError('ABORTED')
      if (!authorized) throw new CameraAgentError('EDITOR_UNAVAILABLE')
      return execute(command, signal, ...exportHandler)
    }
  }

  const bindCameraStudio = cameraStudio && ((scope: CameraAgentScope, lifetime: AbortSignal) =>
    authorizeCamera(scope, cameraStudio(scope, lifetime)))

  function openCameraTurn(scope: CameraAgentScope, lifetime: AbortSignal) {
    if (bindCameraStudio) return remote?.openCameraTurn?.(scope, bindCameraStudio(scope, lifetime))
  }

  async function providerCatalog(tenant: Tenant) {
    if (!remote || remote.useSystemProviders) return agentProviderCatalog(await agentChatProviders())
    const catalog = await remote.providers(tenant)
    const disabled = app.providerSettings.disabledAgentModels()
    const available = catalog.providers.flatMap((provider) => {
      const excluded = disabled.get(provider.id)
      if (!excluded) return [provider]
      const models = provider.capabilities.models.filter((model) => !excluded.has(model))
      return models.length ? [{ ...provider, capabilities: { ...provider.capabilities, models } }] : []
    })
    const defaultDisabled = catalog.providers.some(({ id }) => id === catalog.defaultProvider) &&
      !available.some(({ id }) => id === catalog.defaultProvider)
    const defaultRemote = defaultDisabled
      ? available.find(({ capabilities }) => capabilities.models.length)?.id ?? null
      : catalog.defaultProvider
    const local = agentProviderCatalog(app.agentLlm).providers.filter(({ id }) => app.providerSettings.customAgentProvider(id))
    const localIds = new Set(local.map(({ id }) => id))
    const defaultCustom = app.providerSettings.defaultCustomAgentProvider()
    return {
      defaultProvider: defaultCustom?.id ?? defaultRemote,
      providers: [...available.filter(({ id }) => !localIds.has(id)), ...local],
    }
  }

  function validateModelSelection(catalog: ReturnType<typeof agentProviderCatalog>, selection: AgentModelSelection) {
    const provider = catalog.providers.find(({ id }) => id === selection.provider)
    if (!provider?.capabilities.models.includes(selection.model)) throw agentModelUnavailable()
  }

  async function remoteModel(tenant: Tenant, selection: AgentModelSelection | null) {
    const { providerSettings } = app
    if (remote?.useSystemProviders) {
      const selected = selectAgentModel(await agentChatProviders(), selection)
      const provider = selected && (providerSettings.customAgentProvider(selected.provider.id)
        ?? providerSettings.builtinAgentProvider(selected.provider.id))
      if (!provider) throw new AgentRequestError(400, 'PROVIDER_NOT_CONFIGURED', 'no agent LLM provider is configured')
      return { selection, provider }
    }
    const provider = selection
      ? providerSettings.customAgentProvider(selection.provider)
      : providerSettings.defaultCustomAgentProvider()
    if (provider) {
      if (selection) selectAgentModel(app.agentLlm, selection)
      return { selection, provider }
    }
    const disabled = providerSettings.disabledAgentModels()
    if (selection && disabled.get(selection.provider)?.has(selection.model)) throw agentModelUnavailable()
    if (selection || !disabled.size) return { selection, provider }
    const catalog = await providerCatalog(tenant)
    const fallback = catalog.providers.find(({ id }) => id === catalog.defaultProvider)
    const model = fallback?.capabilities.models[0]
    if (!fallback || !model) throw new AgentRequestError(400, 'PROVIDER_NOT_CONFIGURED', 'no agent LLM provider is configured')
    return {
      selection: { provider: fallback.id, model },
      provider: providerSettings.customAgentProvider(fallback.id),
    }
  }

  // GET /api/dramas/:dramaId/agent/providers
  app.get('/api/dramas/:dramaId/agent/providers', async (request, reply) => {
    try {
      reply.header('cache-control', 'no-store')
      return await providerCatalog(requireTenant(request))
    } catch (error) {
      return agentRequestError(reply, error)
    }
  })

  if (mcpCredentials) {
    app.post<{ Params: { sessionId: string } }>(agentMcpCredentialsRoute, { bodyLimit: 4096 }, async (request, reply) => {
      const { dramaId, userId, principal } = requireTenant(request)
      if (principal.actorType !== 'user') {
        return reply.code(403).send({ error: { code: 'MCP_USER_REQUIRED', message: 'authenticated user is required' } })
      }
      if (request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
        return reply.code(415).send()
      }
      const { sessionId } = request.params
      if (!await sessions.get(dramaId, userId, sessionId)) return agentRequestError(reply, sessionNotFound())
      return mcpCredentials.issue({ dramaId, userId, sessionId, scopes: principal.scopes })
    })

    app.post<{ Params: { sessionId: string } }>(agentMcpRefreshRoute, { bodyLimit: 4096 }, async (request, reply) => {
      const { dramaId, userId } = requireTenant(request)
      const { sessionId } = request.params
      const grant = request.mcpRefreshGrant
      if (!grant) return invalidMcpRefresh(reply)
      if (!await sessions.get(dramaId, userId, sessionId)) return agentRequestError(reply, sessionNotFound())
      return await mcpCredentials.rotate(grant) ?? invalidMcpRefresh(reply)
    })
  }

  if (mcp) {
    app.route({
      method: ['GET', 'POST', 'DELETE'],
      url: agentMcpRoute,
      async handler(request, reply) {
        const tenant = requireTenant(request)
        const { sessionId } = request.params as { sessionId: string }
        reply.header('cache-control', 'no-store')
        if (!await sessions.get(tenant.dramaId, tenant.userId, sessionId)) return agentRequestError(reply, sessionNotFound())
        if (request.method !== 'POST') return reply.header('allow', 'POST').code(405).send()
        if (request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
          return reply.code(415).send()
        }
        const headers = new Headers()
        for (const name of ['accept', 'mcp-protocol-version', 'accept-language']) {
          const value = request.headers[name]
          if (typeof value === 'string') headers.set(name, value)
        }
        const abort = new AbortController()
        if (reply.raw.destroyed) return
        const onClose = () => abort.abort()
        reply.raw.once('close', onClose)
        try {
          const response = await mcp.mcp(tenant, sessionId, request.body, headers, abort.signal)
          if (response.contentType) reply.type(response.contentType)
          return reply.code(response.status).send(response.body || undefined)
        } catch (error) {
          if (!abort.signal.aborted) return agentRequestError(reply, error)
        } finally {
          reply.raw.off('close', onClose)
        }
      },
    })
  }

  if (remote || mcp) {
    app.get('/api/dramas/:dramaId/agent/asset-catalog', async (request, reply) => {
      if (!request.agentDelegated) return reply.code(404).send()
      const { dramaId, userId } = requireTenant(request)
      const { id, type, limit: rawLimit } = request.query as { id?: unknown; type?: unknown; limit?: unknown }
      const limit = rawLimit === undefined ? 20 : typeof rawLimit === 'string' ? Number(rawLimit) : NaN
      if ((id !== undefined && (typeof id !== 'string' || id.length === 0)) ||
        (type !== undefined && (typeof type !== 'string' || !isAssetType(type))) ||
        !Number.isInteger(limit) || limit < 1 || limit > 100) {
        return invalidBody(reply, 'invalid asset catalog filters')
      }
      return { assets: await createAssetCatalog(app.db, dramaId, userId)({ id, type, limit }) }
    })
  }

  // GET /api/dramas/:dramaId/agent/sessions
  app.get('/api/dramas/:dramaId/agent/sessions', async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const list = await sessions.list(dramaId, userId)
    const withRunning = list.map((session) => ({
      ...session,
      running: activeTurns.has(sessionKey(dramaId, userId, session.id)),
    }))
    const running = withRunning.find(({ running, archivedAt }) =>
      archivedAt === null && running,
    )
    return reply.header('cache-control', 'no-store').send({ sessions: withRunning, runningSessionId: running?.id ?? null })
  })

  // POST /api/dramas/:dramaId/agent/sessions
  app.post('/api/dramas/:dramaId/agent/sessions', async (request, reply) => {
    const tenant = requireTenant(request)
    try {
      const modelSelection = parseAgentModelSelection((request.body as { modelSelection?: unknown } | null)?.modelSelection)
      const catalog = await providerCatalog(tenant)
      if (modelSelection) validateModelSelection(catalog, modelSelection)
      const providerId = catalog.defaultProvider
      const model = catalog.providers.find(({ id }) => id === providerId)?.capabilities.models[0]
      return {
        session: await sessions.create(tenant.dramaId, tenant.userId, {
          ...(providerId ? { provider: providerId } : {}),
          ...(model ? { model } : {}),
          ...(modelSelection ? { modelSelection } : {}),
        }),
      }
    } catch (error) {
      return agentRequestError(reply, error)
    }
  })

  // PATCH /api/dramas/:dramaId/agent/sessions/:sessionId
  app.patch('/api/dramas/:dramaId/agent/sessions/:sessionId', async (request, reply) => {
    const tenant = requireTenant(request)
    const { sessionId } = request.params as { sessionId: string }
    const body = request.body as { title?: unknown; pinned?: unknown; archived?: unknown; modelSelection?: unknown } | null
    if (!body || typeof body !== 'object') return invalidBody(reply, 'patch body is required')
    const patch: AgentSessionPatch = {}
    if (body.title !== undefined) {
      if (typeof body.title !== 'string') return invalidBody(reply, 'title must be a string')
      const title = body.title.trim()
      if (!title) return invalidBody(reply, 'title must not be empty')
      patch.title = title
    }
    if (body.pinned !== undefined) {
      if (typeof body.pinned !== 'boolean') return invalidBody(reply, 'pinned must be a boolean')
      patch.pinned = body.pinned
    }
    if (body.archived !== undefined) {
      if (typeof body.archived !== 'boolean') return invalidBody(reply, 'archived must be a boolean')
      patch.archived = body.archived
    }
    try {
      const modelSelection = parseAgentModelSelection(body.modelSelection)
      if (modelSelection !== undefined) {
        if (modelSelection) {
          if (!await sessions.get(tenant.dramaId, tenant.userId, sessionId)) throw sessionNotFound()
          validateModelSelection(await providerCatalog(tenant), modelSelection)
        }
        patch.modelSelection = modelSelection
      }
      if (Object.keys(patch).length === 0) return invalidBody(reply, 'no supported fields')
      const session = await sessions.update(tenant.dramaId, tenant.userId, sessionId, patch)
      if (!session) throw sessionNotFound()
      return { session }
    } catch (error) {
      return agentRequestError(reply, error)
    }
  })

  // POST /api/dramas/:dramaId/agent/sessions/:sessionId/title
  // Summarize the stored transcript into a short display title. Best-effort:
  // when the provider is unavailable or generation fails, the fallback title
  // written by putMessages is returned unchanged.
  app.post('/api/dramas/:dramaId/agent/sessions/:sessionId/title', async (request, reply) => {
    const tenant = requireTenant(request)
    const { sessionId } = request.params as { sessionId: string }
    const session = await sessions.get(tenant.dramaId, tenant.userId, sessionId)
    if (!session) {
      return reply.code(404).send({ error: { code: 'SESSION_NOT_FOUND', message: 'agent session not found' } })
    }
    if (remote) {
      try {
        const title = await remote.title(
          tenant, sessionId, request.headers['accept-language'], await remoteModel(tenant, session.modelSelection),
        )
        return { session: title ? (await sessions.setTitle(tenant.dramaId, tenant.userId, sessionId, title)) ?? session : session }
      } catch (error) {
        request.log.error({ err: error }, 'Remote Agent title generation failed')
        return { session }
      }
    }
    const messages = await sessions.getMessages(tenant.dramaId, tenant.userId, sessionId)
    if (!messages) {
      return reply.code(404).send({ error: { code: 'SESSION_NOT_FOUND', message: 'agent session not found' } })
    }
    try {
      const selected = selectAgentModel(await agentChatProviders(), session.modelSelection)
      if (!selected) return { session }
      const title = await generateSessionTitle({
        model: selected.provider.model(selected.modelId, { dramaId: tenant.dramaId, userId: tenant.userId, sessionId }),
        messages,
        locale: resolveAgentLocale(request.headers['accept-language']),
      })
      if (!title) return { session }
      return { session: (await sessions.setTitle(tenant.dramaId, tenant.userId, sessionId, title)) ?? session }
    } catch (err) {
      console.error('[agent] session title generation failed:', err)
      return { session }
    }
  })

  // GET /api/dramas/:dramaId/agent/sessions/:sessionId/messages
  app.get('/api/dramas/:dramaId/agent/sessions/:sessionId/messages', async (request, reply) => {
    const tenant = requireTenant(request)
    const { sessionId } = request.params as { sessionId: string }
    const { afterVersion: rawAfterVersion } = request.query as { afterVersion?: unknown }
    const afterVersion = rawAfterVersion === undefined
      ? undefined
      : typeof rawAfterVersion === 'string' && /^\d+$/.test(rawAfterVersion)
        ? Number(rawAfterVersion)
        : NaN
    if (afterVersion !== undefined && !Number.isSafeInteger(afterVersion)) {
      return invalidBody(reply, 'afterVersion must be a transcript version')
    }
    const key = sessionKey(tenant.dramaId, tenant.userId, sessionId)
    const runningBeforeRead = activeTurns.has(key)
    const transcript = await sessions.readTranscript(tenant.dramaId, tenant.userId, sessionId, afterVersion)
    if (!transcript) {
      return reply.code(404).send({ error: { code: 'SESSION_NOT_FOUND', message: 'agent session not found' } })
    }
    const turns = activeTurns.get(key)
    const running = runningBeforeRead || Boolean(turns?.size)
    const activeTurnId = turns?.size === 1 ? turns.keys().next().value : undefined
    const { messages, version } = transcript
    return reply.header('etag', `"${version}"`).header('cache-control', 'no-store')
      .send({ messages: afterVersion === version ? undefined : messages, running, version, activeTurnId })
  })

  // PUT /api/dramas/:dramaId/agent/sessions/:sessionId/messages
  // Compatibility endpoint for clients that explicitly replace a transcript.
  app.put('/api/dramas/:dramaId/agent/sessions/:sessionId/messages', async (request, reply) => {
    const tenant = requireTenant(request)
    const { sessionId } = request.params as { sessionId: string }
    const body = request.body as { messages?: UIMessage[] }
    if (!body || !Array.isArray(body.messages)) return invalidBody(reply, 'messages array is required')
    const condition = request.headers['if-match']
    if (request.agentDelegated && condition === undefined) {
      return reply.code(428).send({ error: { code: 'TRANSCRIPT_VERSION_REQUIRED', message: 'a transcript version is required' } })
    }
    const version = typeof condition === 'string' && /^"\d+"$/.test(condition) ? Number(condition.slice(1, -1)) : undefined
    if (condition !== undefined && (version === undefined || !Number.isSafeInteger(version))) {
      return invalidBody(reply, 'If-Match must contain the transcript version')
    }
    const { messages } = body
    const scope = { dramaId: tenant.dramaId, userId: tenant.userId, sessionId }
    const savedVersion = await runtime.withSessionWrite(scope, () =>
      sessions.replaceTranscript(scope.dramaId, scope.userId, sessionId, messages, version),
    )
    if (savedVersion === undefined) {
      if (version !== undefined && await sessions.get(scope.dramaId, scope.userId, sessionId)) {
        return reply.code(412).send({ error: { code: 'TRANSCRIPT_CONFLICT', message: 'the Agent transcript has changed' } })
      }
      return agentRequestError(reply, sessionNotFound())
    }
    return reply.header('etag', `"${savedVersion}"`).code(204).send()
  })

  app.delete<{ Params: { sessionId: string; turnId?: string } }>(
    '/api/dramas/:dramaId/agent/sessions/:sessionId/turns/:turnId?',
    async (request, reply) => {
      const { dramaId, userId } = requireTenant(request)
      const { sessionId, turnId } = request.params
      if (!await sessions.get(dramaId, userId, sessionId)) return agentRequestError(reply, sessionNotFound())
      const turns = activeTurns.get(sessionKey(dramaId, userId, sessionId))
      if (turnId) {
        const turn = turns?.get(turnId)
        turn?.stop()
        if (turn) await Promise.allSettled([turn.done])
        return reply.code(204).send()
      }
      const stopping = turns ? [...turns.values()] : []
      for (const turn of stopping) turn.stop()
      await Promise.allSettled(stopping.map(({ done }) => done))
      return { stopped: stopping.length > 0 }
    },
  )

  app.post<{ Params: { sessionId: string; turnId: string } }>(
    '/api/dramas/:dramaId/agent/sessions/:sessionId/turns/:turnId/steer',
    async (request, reply) => {
      const tenant = requireTenant(request)
      const { dramaId, userId } = tenant
      const { sessionId, turnId } = request.params
      if (!await sessions.get(dramaId, userId, sessionId)) return agentRequestError(reply, sessionNotFound())
      const validation = await safeValidateUIMessages({ messages: [(request.body as { message?: unknown } | undefined)?.message] })
      const message = validation.success ? validation.data[0] : undefined
      if (!message?.id || message.role !== 'user') return invalidBody(reply, 'a valid user message is required')
      const turn = activeTurns.get(sessionKey(dramaId, userId, sessionId))?.get(turnId)
      if (!turn || !await turn.steer(message)) {
        return reply.code(409).send({ error: { code: 'AGENT_TURN_FINISHED', message: 'the Agent turn no longer accepts input' } })
      }
      return reply.code(204).send()
    },
  )

  // POST /api/dramas/:dramaId/agent/chat
  // The system's first streaming endpoint: AI SDK UI message stream (SSE).
  // body.context (optional, ≤2000 chars): 前端上报的用户当前操作状态
  // (正在编辑哪个剧目/场景/视图),拼入 system prompt 的「用户当前状态」节。
  app.post('/api/dramas/:dramaId/agent/chat', async (request, reply) => {
    const tenant = requireTenant(request)
    const { dramaId, userId, principal } = tenant
    const abort = new AbortController()
    const execution = new AbortController()
    const cameraLifetime = new AbortController()
    if (reply.raw.destroyed) return
    let cameraTurn: ReturnType<typeof openCameraTurn>
    let finishTurn: (() => void) | undefined
    let steerInbox: ReturnType<typeof createSteerInbox> | undefined
    let started = false
    const onClose = () => {
      abort.abort()
      if (!started) execution.abort()
    }
    reply.raw.once('close', onClose)
    try {
      const parsed = parseAgentChatBody(request.body)
      const { sessionId } = parsed
      const session = await sessions.get(dramaId, userId, sessionId)
      if (!session) throw sessionNotFound()
      if (abort.signal.aborted) return
      if (closing) return reply.code(503).send()
      const turnId = randomUUID()
      const scope = { dramaId, userId, sessionId }
      const key = sessionKey(dramaId, userId, sessionId)
      steerInbox = createSteerInbox()
      const currentInbox = steerInbox
      const turns = activeTurns.get(key) ?? new Map<string, ActiveTurn>()
      activeTurns.set(key, turns)
      const done = new Promise<void>((resolve) => {
        finishTurn = () => {
          turns.delete(turnId)
          if (turns.size === 0) activeTurns.delete(key)
          resolve()
        }
      })
      turns.set(turnId, {
        stop: () => execution.abort(),
        disconnect: () => reply.raw.destroy(),
        done,
        steer: (message) => remote ? remote.steer(tenant, sessionId, turnId, message) : currentInbox.submit(message),
      })
      const [drama] = await app.db.select({ primaryLanguage: dramas.primaryLanguage })
        .from(dramas).where(eq(dramas.id, dramaId))
      const chat = drama?.primaryLanguage ? { ...parsed, contentLanguage: drama.primaryLanguage } : parsed
      const language = request.headers['accept-language']
      if (remote) {
        const model = await remoteModel(tenant, session.modelSelection)
        if (abort.signal.aborted) return
        if (execution.signal.aborted) return reply.code(204).send()
        if (principal.actorType === 'user') cameraTurn = openCameraTurn(scope, cameraLifetime.signal)
        const response = await remote.chat(
          tenant, chat, language, execution.signal, model, turnId, cameraTurn?.id,
        )
        if (abort.signal.aborted || execution.signal.aborted) {
          await response.body?.cancel()
          if (!abort.signal.aborted) return reply.code(204).send()
          return
        }
        if (!response.ok) return reply.code(response.status).send(await response.json())
        if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
          await response.body?.cancel()
          throw new AgentRequestError(502, 'INVALID_AGENT_STREAM', 'Agent service did not return an event stream')
        }
        reply.hijack()
        reply.raw.writeHead(200, { ...UI_MESSAGE_STREAM_HEADERS, 'x-dreamloom-agent-turn': turnId })
        started = true
        await deliverAgentSse(reply.raw, response.body, abort.signal, execution.signal)
        return
      }
      const localApiToken = request.headers['x-dreamloom-local-token']
      const agentApi = createInjectAgentApi(app, dramaId, {
        principal, sessionId,
        ...(request.headers.host !== undefined ? { host: request.headers.host } : {}),
        ...(typeof localApiToken === 'string' ? { localApiToken } : {}),
      })
      if (abort.signal.aborted) return
      const editor = browserCamera?.bind(request, scope, cameraLifetime.signal)
      const bindBrowserCamera = editor && (() => authorizeCamera(scope, (command, signal) =>
        editor(command, signal ? AbortSignal.any([signal, abort.signal]) : abort.signal),
      ))
      await runtime.runChat({
        ...chat,
        steerInbox: currentInbox,
        scope,
        modelSelection: session.modelSelection,
        sessions,
        agentApi,
        listAssets: createAssetCatalog(app.db, dramaId, userId),
        locale: resolveAgentLocale(language),
        signal: execution.signal,
        ...(bindCameraStudio && principal.actorType === 'user'
          ? { cameraStudio: () => bindCameraStudio(scope, cameraLifetime.signal) }
          : {}),
        ...(bindBrowserCamera ? { cameraStudio: bindBrowserCamera, cameraStudioEditorOnly: true } : {}),
        onHistoryError: (error) => request.log.error({ err: error }, 'Failed to record Agent script history'),
      }, async (stream) => {
        reply.hijack()
        started = true
        if (!abort.signal.aborted && !reply.raw.destroyed) {
          reply.raw.writeHead(200, { ...UI_MESSAGE_STREAM_HEADERS, 'x-dreamloom-agent-turn': turnId })
          reply.raw.flushHeaders()
        }
        await deliverAgentStream(reply.raw, stream, abort.signal, execution.signal)
      })
      if (!started && execution.signal.aborted && !abort.signal.aborted) return reply.code(204).send()
    } catch (error) {
      if (abort.signal.aborted) return
      if (execution.signal.aborted && !started) return reply.code(204).send()
      if (!started) return agentRequestError(reply, error)
      if (!execution.signal.aborted) request.log.error({ err: error }, 'Agent chat stream failed')
      reply.raw.destroy()
    } finally {
      steerInbox?.close()
      cameraLifetime.abort()
      cameraTurn?.close()
      reply.raw.off('close', onClose)
      finishTurn?.()
    }
  })
}
