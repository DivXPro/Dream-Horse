import { convertToModelMessages, pipeUIMessageStreamToResponse, stepCountIs, streamText, toUIMessageStream } from 'ai'
import type { UIMessage } from 'ai'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { buildAgentSystemPrompt } from '../agent/prompt.js'
import { AgentSessionsStore } from '../agent/sessions.js'
import { buildAgentTools } from '../agent/tools/registry.js'

function invalidBody(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: { code: 'INVALID_BODY', message } })
}

export function agentRoutes(app: FastifyInstance) {
  const sessions = new AgentSessionsStore(app.db)

  // GET /api/workspaces/:workspaceId/agent/providers
  app.get('/api/workspaces/:workspaceId/agent/providers', async () => ({
    providers: [...app.agentLlm.providers.values()].map((p) => ({
      id: p.id,
      capabilities: p.capabilities,
    })),
    defaultProvider: app.agentLlm.defaultProvider ?? null,
  }))

  // GET /api/workspaces/:workspaceId/agent/sessions
  app.get('/api/workspaces/:workspaceId/agent/sessions', async (request) => {
    const { workspaceId } = request.params as { workspaceId: string }
    return { sessions: await sessions.list(workspaceId) }
  })

  // POST /api/workspaces/:workspaceId/agent/sessions
  app.post('/api/workspaces/:workspaceId/agent/sessions', async (request) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const providerId = app.agentLlm.defaultProvider
    const provider = providerId ? app.agentLlm.providers.get(providerId) : undefined
    return {
      session: await sessions.create(workspaceId, {
        ...(providerId ? { provider: providerId } : {}),
        ...(provider ? { model: provider.capabilities.models[0] } : {}),
      }),
    }
  })

  // DELETE /api/workspaces/:workspaceId/agent/sessions/:sessionId
  app.delete('/api/workspaces/:workspaceId/agent/sessions/:sessionId', async (request, reply) => {
    const { workspaceId, sessionId } = request.params as { workspaceId: string; sessionId: string }
    await sessions.remove(workspaceId, sessionId)
    return reply.code(204).send()
  })

  // GET /api/workspaces/:workspaceId/agent/sessions/:sessionId/messages
  app.get('/api/workspaces/:workspaceId/agent/sessions/:sessionId/messages', async (request, reply) => {
    const { workspaceId, sessionId } = request.params as { workspaceId: string; sessionId: string }
    const messages = await sessions.getMessages(workspaceId, sessionId)
    if (messages === null) {
      return reply.code(404).send({ error: { code: 'SESSION_NOT_FOUND', message: 'agent session not found' } })
    }
    return { messages }
  })

  // PUT /api/workspaces/:workspaceId/agent/sessions/:sessionId/messages
  // Overwrite-style write-back from the web client (it owns the live transcript).
  app.put('/api/workspaces/:workspaceId/agent/sessions/:sessionId/messages', async (request, reply) => {
    const { workspaceId, sessionId } = request.params as { workspaceId: string; sessionId: string }
    const body = request.body as { messages?: UIMessage[] }
    if (!body || !Array.isArray(body.messages)) return invalidBody(reply, 'messages array is required')
    const ok = await sessions.putMessages(workspaceId, sessionId, body.messages)
    if (!ok) {
      return reply.code(404).send({ error: { code: 'SESSION_NOT_FOUND', message: 'agent session not found' } })
    }
    return reply.code(204).send()
  })

  // POST /api/workspaces/:workspaceId/agent/chat
  // The system's first streaming endpoint: AI SDK UI message stream (SSE).
  app.post('/api/workspaces/:workspaceId/agent/chat', async (request, reply) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const body = request.body as { sessionId?: string; messages?: UIMessage[] }
    if (!body || typeof body.sessionId !== 'string' || !Array.isArray(body.messages)) {
      return invalidBody(reply, 'sessionId and messages are required')
    }
    const providerId = app.agentLlm.defaultProvider
    const provider = providerId ? app.agentLlm.providers.get(providerId) : undefined
    if (!provider) {
      return reply.code(400).send({
        error: { code: 'PROVIDER_NOT_CONFIGURED', message: 'no agent LLM provider is configured (set DEEPSEEK_API_KEY, MINIMAX_API_KEY or ANTHROPIC_API_KEY)' },
      })
    }
    let messages
    try {
      messages = await convertToModelMessages(body.messages)
    } catch (err) {
      return invalidBody(reply, err instanceof Error ? err.message : 'invalid messages')
    }
    const tools = buildAgentTools({
      workspaceId,
      db: app.db,
      storage: app.storage,
      imageGen: app.imageGen,
      videoGen: app.videoGen,
    })
    const result = streamText({
      model: provider.model(),
      system: buildAgentSystemPrompt(),
      messages,
      tools,
      stopWhen: stepCountIs(10),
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
      reply.raw.destroy(err instanceof Error ? err : undefined)
    }
  })
}
