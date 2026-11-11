import { convertToModelMessages, pipeUIMessageStreamToResponse, stepCountIs, streamText, toUIMessageStream } from 'ai'
import type { UIMessage } from 'ai'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { buildAgentSystemPrompt, contextSectionHeader } from '../agent/prompt.js'
import { resolveAgentLocale } from '../i18n/locale.js'
import { resolveAgentAttachmentMessages } from '../agent/attachments/message-conversion.js'
import { AgentAttachmentError } from '../agent/attachments/types.js'
import { AgentSessionsStore } from '../agent/sessions.js'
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

  // DELETE /api/dramas/:dramaId/agent/sessions/:sessionId
  // Scoped session row delete plus best-effort attachment object cleanup.
  app.delete('/api/dramas/:dramaId/agent/sessions/:sessionId', async (request, reply) => {
    const tenant = requireTenant(request)
    const { sessionId } = request.params as { sessionId: string }
    await app.agentAttachments.deleteForSession({ ...tenant, sessionId })
    return reply.code(204).send()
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
    const body = request.body as { sessionId?: string; messages?: UIMessage[]; context?: unknown }
    if (!body || typeof body.sessionId !== 'string' || !Array.isArray(body.messages)) {
      return invalidBody(reply, 'sessionId and messages are required')
    }
    let context: string | undefined
    if (body.context !== undefined) {
      if (typeof body.context !== 'string') return invalidBody(reply, 'context must be a string')
      const trimmed = body.context.trim()
      context = trimmed ? trimmed.slice(0, 2000) : undefined
    }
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
      system: context
        ? `${buildAgentSystemPrompt(app.agentSkillsDir, locale)}\n\n## ${contextSectionHeader(locale)}\n\n${context}`
        : buildAgentSystemPrompt(app.agentSkillsDir, locale),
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
