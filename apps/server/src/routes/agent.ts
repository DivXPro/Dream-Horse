import { convertToModelMessages, pipeUIMessageStreamToResponse, stepCountIs, streamText, toUIMessageStream } from 'ai'
import type { UIMessage } from 'ai'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { isDramaContentLanguage } from '@dreamloom/script-core'
import {
  buildAgentSystemPrompt,
  buildContentLanguageDirective,
  contextSectionHeader,
} from '../agent/prompt.js'
import { resolveAgentLocale } from '../i18n/locale.js'
import { resolveAgentAttachmentMessages } from '../agent/attachments/message-conversion.js'
import { AgentAttachmentError } from '../agent/attachments/types.js'
import { AgentSessionsStore } from '../agent/sessions.js'
import type { AgentSessionPatch } from '../agent/sessions.js'
import { generateSessionTitle } from '../agent/session-title.js'
import { buildAgentTools } from '../agent/tools/registry.js'
import { requireTenant } from '../tenancy.js'
import { createInjectAgentApi } from '../agent/tools/api.js'
import { injectAgentReferences } from '../agent/references.js'

function invalidBody(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: { code: 'INVALID_BODY', message } })
}

export function agentRoutes(app: FastifyInstance) {
  const sessions = new AgentSessionsStore(app.db)

  // GET /api/dramas/:dramaId/agent/providers
  app.get('/api/dramas/:dramaId/agent/providers', async () => ({
    providers: [...app.agentLlm.providers.values()].map((p) => ({
      id: p.id,
      capabilities: p.capabilities,
    })),
    defaultProvider: app.agentLlm.defaultProvider ?? null,
  }))

  // GET /api/dramas/:dramaId/agent/sessions
  app.get('/api/dramas/:dramaId/agent/sessions', async (request) => {
    const tenant = requireTenant(request)
    return { sessions: await sessions.list(tenant.dramaId, tenant.userId) }
  })

  // POST /api/dramas/:dramaId/agent/sessions
  app.post('/api/dramas/:dramaId/agent/sessions', async (request) => {
    const tenant = requireTenant(request)
    const providerId = app.agentLlm.defaultProvider
    const provider = providerId ? app.agentLlm.providers.get(providerId) : undefined
    return {
      session: await sessions.create(tenant.dramaId, tenant.userId, {
        ...(providerId ? { provider: providerId } : {}),
        ...(provider ? { model: provider.capabilities.models[0] } : {}),
      }),
    }
  })

  // PATCH /api/dramas/:dramaId/agent/sessions/:sessionId
  // Rename, pin/unpin, or archive/unarchive. Sessions are never deleted.
  app.patch('/api/dramas/:dramaId/agent/sessions/:sessionId', async (request, reply) => {
    const tenant = requireTenant(request)
    const { sessionId } = request.params as { sessionId: string }
    const body = request.body as { title?: unknown; pinned?: unknown; archived?: unknown } | null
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
    if (Object.keys(patch).length === 0) return invalidBody(reply, 'no supported fields')
    const session = await sessions.update(tenant.dramaId, tenant.userId, sessionId, patch)
    if (!session) {
      return reply.code(404).send({ error: { code: 'SESSION_NOT_FOUND', message: 'agent session not found' } })
    }
    return { session }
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
    const messages = await sessions.getMessages(tenant.dramaId, tenant.userId, sessionId)
    if (!messages) {
      return reply.code(404).send({ error: { code: 'SESSION_NOT_FOUND', message: 'agent session not found' } })
    }
    const providerId = app.agentLlm.defaultProvider
    const provider = providerId ? app.agentLlm.providers.get(providerId) : undefined
    if (!provider) return { session }
    try {
      const title = await generateSessionTitle({
        model: provider.model(),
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
    const messages = await sessions.getMessages(tenant.dramaId, tenant.userId, sessionId)
    if (messages === null) {
      return reply.code(404).send({ error: { code: 'SESSION_NOT_FOUND', message: 'agent session not found' } })
    }
    return { messages }
  })

  // PUT /api/dramas/:dramaId/agent/sessions/:sessionId/messages
  // Overwrite-style write-back from the web client (it owns the live transcript).
  app.put('/api/dramas/:dramaId/agent/sessions/:sessionId/messages', async (request, reply) => {
    const tenant = requireTenant(request)
    const { sessionId } = request.params as { sessionId: string }
    const body = request.body as { messages?: UIMessage[] }
    if (!body || !Array.isArray(body.messages)) return invalidBody(reply, 'messages array is required')
    const ok = await sessions.putMessages(tenant.dramaId, tenant.userId, sessionId, body.messages)
    if (!ok) {
      return reply.code(404).send({ error: { code: 'SESSION_NOT_FOUND', message: 'agent session not found' } })
    }
    return reply.code(204).send()
  })

  // POST /api/dramas/:dramaId/agent/chat
  // The system's first streaming endpoint: AI SDK UI message stream (SSE).
  // body.context (optional, ≤2000 chars): 前端上报的用户当前操作状态
  // (正在编辑哪个剧目/场景/视图),拼入 system prompt 的「用户当前状态」节。
  app.post('/api/dramas/:dramaId/agent/chat', async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const body = request.body as {
      sessionId?: string
      messages?: UIMessage[]
      context?: unknown
      contentLanguage?: unknown
    }
    if (!body || typeof body.sessionId !== 'string' || !Array.isArray(body.messages)) {
      return invalidBody(reply, 'sessionId and messages are required')
    }
    let context: string | undefined
    if (body.context !== undefined) {
      if (typeof body.context !== 'string') return invalidBody(reply, 'context must be a string')
      const trimmed = body.context.trim()
      context = trimmed ? trimmed.slice(0, 2000) : undefined
    }
    if (body.contentLanguage !== undefined && !isDramaContentLanguage(body.contentLanguage)) {
      return invalidBody(reply, 'contentLanguage must be a supported language')
    }
    const contentLanguage = body.contentLanguage
    // Session ownership holds even for text-only chats: attachment references
    // resolve through the same scope, so an invisible session must fail here —
    // before tools run and before the SSE below hijacks the reply.
    const transcript = await sessions.getMessages(dramaId, userId, body.sessionId)
    if (transcript === null) {
      return reply.code(404).send({ error: { code: 'SESSION_NOT_FOUND', message: 'agent session not found' } })
    }
    const providerId = app.agentLlm.defaultProvider
    const provider = providerId ? app.agentLlm.providers.get(providerId) : undefined
    if (!provider) {
      return reply.code(400).send({
        error: { code: 'PROVIDER_NOT_CONFIGURED', message: 'no agent LLM provider is configured (set DEEPSEEK_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY or KIMI_API_KEY)' },
      })
    }
    let messages
    try {
      const resolved = await resolveAgentAttachmentMessages(injectAgentReferences(body.messages), {
        service: app.agentAttachments,
        scope: { dramaId, userId, sessionId: body.sessionId },
        maxPerMessage: app.agentAttachments.limits.maxPerMessage,
        nativeFileMediaTypes: provider.capabilities.nativeFileMediaTypes ?? [],
      })
      messages = await convertToModelMessages(resolved)
    } catch (err) {
      if (err instanceof AgentAttachmentError) {
        return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message } })
      }
      return invalidBody(reply, err instanceof Error ? err.message : 'invalid messages')
    }
    const localApiToken = request.headers['x-dreamloom-local-token']
    const agentApi = createInjectAgentApi(app, dramaId, {
      ...(request.headers.host !== undefined ? { host: request.headers.host } : {}),
      ...(typeof localApiToken === 'string' ? { localApiToken } : {}),
    })
    const locale = resolveAgentLocale(request.headers['accept-language'])
    const tools = buildAgentTools({
      dramaId,
      db: app.db,
      storage: app.storage,
      imageGen: app.imageGen,
      videoGen: app.videoGen,
      events: app.events,
      agentApi,
      locale,
      ...(contentLanguage ? { contentLanguage } : {}),
      agentSkillsDir: app.agentSkillsDir,
      attachmentContext: {
        service: app.agentAttachments,
        scope: { dramaId, userId, sessionId: body.sessionId },
        ocr: app.ocr,
      },
    })
    const result = streamText({
      model: provider.model(),
      ...(provider.providerOptions ? { providerOptions: provider.providerOptions } : {}),
      system: [
        buildAgentSystemPrompt(app.agentSkillsDir, locale),
        ...(context ? [`## ${contextSectionHeader(locale)}\n\n${context}`] : []),
        ...(contentLanguage ? [buildContentLanguageDirective(locale, contentLanguage)] : []),
      ].join('\n\n'),
      messages,
      tools,
      stopWhen: stepCountIs(10),
      // DeepSeek 等 thinking 模型偶发流式中断(连接被重置/5xx):
      // 初始请求失败后重试,流已开始后的 provider 错误自动续传重试,
      // 避免前端频繁出现「连接中断,请重试」。
      maxRetries: 2,
      streamRetries: 2,
      onError: (event) => {
        console.error('[agent] chat stream error (will retry if attempts remain):', event.error)
      },
    })
    reply.hijack()
    try {
      await pipeUIMessageStreamToResponse({
        response: reply.raw,
        // Passing `tools` lets the UI stream emit per-tool input deltas and
        // keeps the door open for dynamic (client-streamed) tools.
        stream: toUIMessageStream({ stream: result.stream, tools }),
      })
    } catch (err) {
      // 重试耗尽后仍失败:记录真实原因(便于排查 provider 问题)再断开,
      // 前端 useChat 因流无 finish 块而进入 error 态,显示重试按钮。
      console.error('[agent] chat stream failed after retries:', err)
      reply.raw.destroy(err instanceof Error ? err : undefined)
    }
  })
}
