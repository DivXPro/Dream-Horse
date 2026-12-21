import { randomUUID } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import Fastify from 'fastify'
import type { FastifyRequest } from 'fastify'
import { UI_MESSAGE_STREAM_HEADERS, safeValidateUIMessages } from 'ai'
import { AgentRequestError, createAgentRuntime, createCustomAgentLlmProvider, createHttpAgentApi, mcpCameraStudioTools, mcpCameraTimeoutMs, selectAgentModel } from '@dreamloom/agent-runtime'
import type { AgentChatInput, AgentRuntimeOptions, AgentSessionScope } from '@dreamloom/agent-runtime'
import { parseAgentChatBody, parseAgentModelSelection } from '@dreamloom/agent-runtime/chat-body'
import { customAgentLlmProviderSchema } from '@dreamloom/agent-runtime/agent/llm/custom'
import { builtinAgentLlmProviderSchema, createBuiltinAgentLlmProvider } from '@dreamloom/agent-runtime/agent/llm/index'
import {
  AGENT_API_DELEGATION_HEADER,
  AGENT_DELEGATION_HEADER,
  createAgentDelegationVerifier,
} from '@dreamloom/agent-runtime/delegation'
import { agentProviderCatalog, createDelegatedFetch } from '@dreamloom/agent-runtime/http'
import { createRemoteAgentStores } from '@dreamloom/agent-runtime/remote-store'
import { deliverAgentStream } from '@dreamloom/agent-runtime/sse'
import { generateSessionTitle } from '@dreamloom/agent-runtime/agent/session-title'
import { resolveAgentLocale } from '@dreamloom/agent-runtime/i18n/locale'
import { createSteerInbox } from '@dreamloom/agent-runtime/steer-inbox'
import { handleMcp } from './mcp.js'

type AgentServiceOptions = Omit<AgentRuntimeOptions, 'providers'> & {
  providers: AgentRuntimeOptions['providers'] | 'system'
  systemOrigin: () => URL
  delegationPublicKey: KeyObject
  /** Opt-in headless host. Return undefined without a session-bound editor. Enforce the scene lease on every command. */
  mcpCameraStudio?: (scope: AgentSessionScope, signal: AbortSignal) => ReturnType<NonNullable<AgentChatInput['cameraStudio']>> | undefined
  cameraStudioForTurn?: (id: string) => NonNullable<AgentChatInput['cameraStudio']>
}

function requestModelProvider(body: unknown, useSystemProviders: boolean) {
  const { builtinProvider, customProvider } = (body ?? {}) as { builtinProvider?: unknown; customProvider?: unknown }
  if (useSystemProviders && builtinProvider !== undefined) {
    try {
      return createBuiltinAgentLlmProvider(builtinAgentLlmProviderSchema.parse(builtinProvider))
    } catch {
      throw new AgentRequestError(400, 'INVALID_AGENT_PROVIDER', 'invalid built-in Agent provider configuration')
    }
  }
  if (customProvider === undefined) return undefined
  try {
    return createCustomAgentLlmProvider(customAgentLlmProviderSchema.parse(customProvider))
  } catch {
    throw new AgentRequestError(400, 'INVALID_CUSTOM_AGENT_PROVIDER', 'invalid custom Agent provider configuration')
  }
}

export function buildAgentService(options: AgentServiceOptions) {
  const verify = createAgentDelegationVerifier(options.delegationPublicKey)
  const { providers } = options
  const useSystemProviders = providers === 'system'
  const providerRegistry: AgentRuntimeOptions['providers'] = useSystemProviders ? () => ({ providers: new Map() }) : providers
  const runtime = createAgentRuntime({ ...options, providers: providerRegistry })
  const steerInboxes = new Map<string, ReturnType<typeof createSteerInbox>>()
  const steerKey = (scope: AgentSessionScope, turnId: string) =>
    JSON.stringify([scope.dramaId, scope.userId, scope.sessionId, turnId])
  const app = Fastify({ logger: false, bodyLimit: 100 * 1024 * 1024 })
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AgentRequestError) {
      return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } })
    }
    request.log.error({ err: error }, 'Agent service request failed')
    const statusCode = (error as { statusCode?: unknown } | null)?.statusCode
    const status = typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500 ? statusCode : 500
    return reply.code(status).send({ error: { code: 'AGENT_SERVICE_REQUEST_FAILED', message: 'Agent service request failed' } })
  })

  function authorize(request: FastifyRequest, purpose: 'chat' | 'title' | 'mcp', sessionId?: string) {
    const grant = verify(request.headers[AGENT_DELEGATION_HEADER], purpose)
    const apiToken = request.headers[AGENT_API_DELEGATION_HEADER]
    const apiGrant = verify(apiToken, purpose === 'mcp' ? 'mcp-app-api' : 'app-api')
    if (!grant?.sessionId || !apiGrant || typeof apiToken !== 'string'
      || (grant.mcpCameraEditor && (!grant.scopes?.includes('drama:write') || !apiGrant.scopes?.includes('drama:write')))
      || (sessionId !== undefined && grant.sessionId !== sessionId) || apiGrant.sessionId !== grant.sessionId
      || apiGrant.dramaId !== grant.dramaId || apiGrant.userId !== grant.userId || apiGrant.cameraTurnId !== grant.cameraTurnId) {
      throw new AgentRequestError(401, 'INVALID_AGENT_DELEGATION', 'valid Agent delegation is required')
    }
    return { scope: { dramaId: grant.dramaId, userId: grant.userId, sessionId: grant.sessionId }, apiToken, cameraTurnId: grant.cameraTurnId, mcpCameraEditor: grant.mcpCameraEditor }
  }

  function connect(scope: AgentSessionScope, token: string, signal?: AbortSignal, settleChatWrites = false) {
    const origin = options.systemOrigin()
    const authorizedFetch = createDelegatedFetch(origin, token, signal)
    return {
      ...createRemoteAgentStores(scope, origin, (input, init) => authorizedFetch(input, init?.method === 'PUT'
        ? { ...init, signal: AbortSignal.timeout(10_000) } : init)),
      agentApi: createHttpAgentApi(scope.dramaId, origin, (input, init) =>
        authorizedFetch(input, settleChatWrites && init?.method && init.method !== 'GET' && !init.signal
          ? { ...init, signal: AbortSignal.timeout(30_000) } : init)),
    }
  }

  app.get('/health', async () => ({ ok: true }))
  app.get('/internal/agent/providers', async (request) => {
    if (!verify(request.headers[AGENT_DELEGATION_HEADER], 'providers')) {
      throw new AgentRequestError(401, 'INVALID_AGENT_DELEGATION', 'valid Agent delegation is required')
    }
    return agentProviderCatalog(await providerRegistry())
  })

  app.post('/internal/agent/mcp', async (request, reply) => {
    const { scope, apiToken, mcpCameraEditor } = authorize(request, 'mcp')
    const abort = new AbortController()
    if (reply.raw.destroyed) return
    const onClose = () => abort.abort()
    reply.raw.once('close', onClose)
    const cameraTimeout = mcpCameraEditor ? mcpCameraTimeoutMs(request.body) : undefined
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(cameraTimeout ?? 30_000)])
    try {
      const { agentApi, listAssets } = connect(scope, apiToken, signal)
      const locale = resolveAgentLocale(request.headers['accept-language'])
      const headers = new Headers({ 'content-type': 'application/json' })
      for (const name of ['accept', 'mcp-protocol-version']) {
        const value = request.headers[name]
        if (typeof value === 'string') headers.set(name, value)
      }
      const tools = await runtime.createTools({ scope, agentApi, listAssets, locale }, `mcp_${randomUUID()}`)
      const camera = cameraTimeout && options.mcpCameraStudio?.(scope, signal)
      if (camera) Object.assign(tools, mcpCameraStudioTools(camera, locale))
      const response = await handleMcp(
        new Request('http://agent.internal/internal/agent/mcp', { method: 'POST', headers, signal }),
        request.body,
        tools,
        signal,
      )
      reply.header('cache-control', 'no-store')
      const contentType = response.headers.get('content-type')
      if (contentType) reply.type(contentType)
      return reply.code(response.status).send(await response.text() || undefined)
    } finally {
      abort.abort()
      reply.raw.off('close', onClose)
    }
  })

  app.post('/internal/agent/title', async (request) => {
    const { sessionId, modelSelection } = (request.body ?? {}) as { sessionId?: unknown; modelSelection?: unknown }
    const { scope, apiToken } = authorize(request, 'title', typeof sessionId === 'string' ? sessionId : '')
    const modelProvider = requestModelProvider(request.body, useSystemProviders)
    const { sessions } = connect(scope, apiToken, AbortSignal.timeout(30_000))
    const messages = await sessions.getMessages(scope.dramaId, scope.userId, scope.sessionId)
    if (messages === null) throw new AgentRequestError(404, 'SESSION_NOT_FOUND', 'agent session not found')
    const selected = modelProvider
      ? { provider: modelProvider, modelId: undefined }
      : selectAgentModel(await providerRegistry(), parseAgentModelSelection(modelSelection))
    const locale = resolveAgentLocale(request.headers['accept-language'])
    return { title: selected
      ? await generateSessionTitle({ model: selected.provider.model(selected.modelId, scope), messages, locale })
      : null }
  })

  app.post('/internal/agent/steer', async (request, reply) => {
    const { sessionId, turnId, message } = (request.body ?? {}) as { sessionId?: unknown; turnId?: unknown; message?: unknown }
    const { scope } = authorize(request, 'chat', typeof sessionId === 'string' ? sessionId : '')
    const validation = await safeValidateUIMessages({ messages: [message] })
    const userMessage = validation.success ? validation.data[0] : undefined
    if (typeof turnId !== 'string' || !userMessage?.id || userMessage.role !== 'user') {
      throw new AgentRequestError(400, 'INVALID_BODY', 'a valid turn and user message are required')
    }
    const inbox = steerInboxes.get(steerKey(scope, turnId))
    if (!inbox || !await inbox.submit(userMessage)) {
      return reply.code(409).send({ error: { code: 'AGENT_TURN_FINISHED', message: 'the Agent turn no longer accepts input' } })
    }
    return reply.code(204).send()
  })

  app.post('/internal/agent/chat', async (request, reply) => {
    const { sessionId, modelSelection, turnId } = (request.body ?? {}) as { sessionId?: unknown; modelSelection?: unknown; turnId?: unknown }
    const { scope, apiToken, cameraTurnId } = authorize(request, 'chat', typeof sessionId === 'string' ? sessionId : '')
    const chat = parseAgentChatBody(request.body)
    const modelProvider = requestModelProvider(request.body, useSystemProviders)
    const abort = new AbortController()
    if (reply.raw.destroyed) return
    const key = steerKey(scope, typeof turnId === 'string' ? turnId : randomUUID())
    if (steerInboxes.has(key)) throw new AgentRequestError(409, 'AGENT_TURN_EXISTS', 'the Agent turn already exists')
    const steerInbox = createSteerInbox()
    steerInboxes.set(key, steerInbox)
    const onClose = () => abort.abort()
    reply.raw.once('close', onClose)
    try {
      await runtime.runChat({
        ...chat,
        steerInbox,
        ...(cameraTurnId && options.cameraStudioForTurn ? { cameraStudio: options.cameraStudioForTurn(cameraTurnId) } : {}),
        ...(modelProvider ? { modelProvider } : {}),
        modelSelection: parseAgentModelSelection(modelSelection) ?? null,
        scope,
        ...connect(scope, apiToken, abort.signal, true),
        locale: resolveAgentLocale(request.headers['accept-language']),
        signal: abort.signal,
      }, async (stream) => {
        reply.hijack()
        reply.raw.writeHead(200, UI_MESSAGE_STREAM_HEADERS)
        await deliverAgentStream(reply.raw, stream, abort.signal)
      })
    } catch (error) {
      if (!reply.sent) throw error
      if (!abort.signal.aborted) request.log.error({ err: error }, 'Agent chat stream failed')
      reply.raw.destroy()
    } finally {
      steerInbox.close()
      steerInboxes.delete(key)
      reply.raw.off('close', onClose)
    }
  })
  return app
}
