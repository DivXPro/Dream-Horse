import { streamText } from 'ai'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { actionInstruction, buildRewriteSystemPrompt } from '../agent/prompts/rewrite.js'
import { isAgentLocale, resolveAgentLocale } from '../i18n/locale.js'

/** Light context is advisory: cap it so one long scene cannot flood the prompt. */
const MAX_CONTEXT_BLOCKS = 8
const MAX_CONTEXT_CHARACTERS = 12

type RewriteSelection = { text?: unknown; blockType?: unknown }

type RewriteRequestBody = {
  action?: unknown
  instruction?: unknown
  locale?: unknown
  selection?: RewriteSelection
  context?: Record<string, unknown>
}

function invalidBody(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: { code: 'INVALID_BODY', message } })
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === 'string' && item.trim() !== '')
        .slice(0, MAX_CONTEXT_BLOCKS)
    : []
}

/** Context fields are advisory strings; anything else would only pollute the prompt. */
function contextText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** Characters as `name:description` lines, matching the screenplay's @mention spelling. */
function characterLines(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is { name: string; description?: unknown } =>
      typeof item === 'object' && item !== null && typeof (item as { name?: unknown }).name === 'string',
    )
    .slice(0, MAX_CONTEXT_CHARACTERS)
    .map((item) => (typeof item.description === 'string' ? `${item.name}:${item.description}` : item.name))
}

export function scriptRewriteRoutes(app: FastifyInstance) {
  // POST /api/dramas/:dramaId/script/rewrite
  // 选区快捷动作的引擎:请求带选中片段 + 轻量上下文,模型回一个纯文本流,
  // 前端把它替换回原位置,所以响应体只能是改写后的片段本身(无 JSON 包装)。
  app.post('/api/dramas/:dramaId/script/rewrite', async (request, reply) => {
    const body = (request.body ?? {}) as RewriteRequestBody
    const selection = body.selection
    if (typeof selection?.text !== 'string' || selection.text.trim() === '') {
      return invalidBody(reply, 'selection.text is required')
    }
    if (typeof body.instruction !== 'string' || body.instruction.trim() === '') {
      return invalidBody(reply, 'instruction is required')
    }
    const providerId = app.agentLlm.defaultProvider
    const provider = providerId ? app.agentLlm.providers.get(providerId) : undefined
    if (!provider) {
      return reply.code(400).send({
        error: { code: 'PROVIDER_NOT_CONFIGURED', message: 'no agent LLM provider is configured' },
      })
    }
    const locale = isAgentLocale(body.locale)
      ? body.locale
      : resolveAgentLocale(request.headers['accept-language'])
    const action = typeof body.action === 'string' ? body.action : 'custom'
    const context = body.context ?? {}

    const userPrompt = [
      actionInstruction(locale, action),
      `指令:${body.instruction}`,
      `剧集:${contextText(context['episodeTitle'])}`,
      `场景:${contextText(context['sceneHeading'])}`,
      `出场人物:${characterLines(context['characters']).join(';')}`,
      `前文:\n${stringList(context['prevBlocks']).join('\n')}`,
      `后文:\n${stringList(context['nextBlocks']).join('\n')}`,
      `块类型:${contextText(selection.blockType)}`,
      `待改写片段(只输出这段的改写结果):\n${selection.text}`,
    ].join('\n\n')

    // 客户端取消(关闭连接)时中止上游生成,避免继续烧 token。
    const abort = new AbortController()
    reply.raw.on('close', () => abort.abort())
    const result = streamText({
      model: provider.model(),
      ...(provider.providerOptions ? { providerOptions: provider.providerOptions } : {}),
      system: buildRewriteSystemPrompt(locale),
      prompt: userPrompt,
      temperature: 0.4,
      maxRetries: 2,
      abortSignal: abort.signal,
    })

    reply.hijack()
    reply.raw.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      // 反向代理不缓冲:片段要逐字落到编辑器里。
      'x-accel-buffering': 'no',
    })
    try {
      for await (const chunk of result.textStream) {
        if (reply.raw.destroyed || reply.raw.writableEnded) break
        reply.raw.write(chunk)
      }
      if (!reply.raw.writableEnded) reply.raw.end()
    } catch (err) {
      if (abort.signal.aborted) return
      console.error('[script-rewrite] stream failed:', err)
      reply.raw.destroy(err instanceof Error ? err : undefined)
    }
  })
}
