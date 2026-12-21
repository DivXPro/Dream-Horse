import { streamText } from 'ai'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { actionInstruction, buildRewriteSystemPrompt } from '@dreamloom/agent-runtime/agent/prompts/rewrite'
import { isAgentLocale, resolveAgentLocale } from '@dreamloom/agent-runtime/i18n/locale'

/**
 * 请求体上限是 100 MiB,而 prompt 只能容纳一个小片段:所有标量字段都要截断,
 * 否则一个超长 instruction/标题就能把上下文挤掉。selection.text 是载荷本身,不截断。
 */
const MAX_INSTRUCTION_CHARS = 2_000
const MAX_CONTEXT_FIELD_CHARS = 200
const MAX_SELECTION_BOUNDARY_CHARS = 400
const MAX_CONTEXT_BLOCKS = 8
const MAX_BLOCK_CHARS = 2_000
const MAX_CONTEXT_CHARACTERS = 12
const MAX_CHARACTER_DESCRIPTION_CHARS = 500

type RewriteSelection = {
  text?: unknown
  blockType?: unknown
  prefix?: unknown
  suffix?: unknown
}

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

function clip(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === 'string' && item.trim() !== '')
        .slice(0, MAX_CONTEXT_BLOCKS)
        .map((item) => clip(item, MAX_BLOCK_CHARS))
    : []
}

/** Context fields are advisory strings; anything else would only pollute the prompt. */
function contextText(value: unknown, max = MAX_CONTEXT_FIELD_CHARS): string {
  return typeof value === 'string' ? clip(value, max) : ''
}

/** Characters as `name:description` lines, matching the screenplay's @mention spelling. */
function characterLines(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is { name: string; description?: unknown } =>
      typeof item === 'object' && item !== null && typeof (item as { name?: unknown }).name === 'string',
    )
    .slice(0, MAX_CONTEXT_CHARACTERS)
    .map((item) =>
      typeof item.description === 'string'
        ? `${clip(item.name, MAX_CONTEXT_FIELD_CHARS)}:${clip(item.description, MAX_CHARACTER_DESCRIPTION_CHARS)}`
        : clip(item.name, MAX_CONTEXT_FIELD_CHARS),
    )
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
    const prefix =
      typeof selection.prefix === 'string'
        ? clip(selection.prefix, MAX_SELECTION_BOUNDARY_CHARS)
        : ''
    const suffix =
      typeof selection.suffix === 'string'
        ? clip(selection.suffix, MAX_SELECTION_BOUNDARY_CHARS)
        : ''

    const userPrompt = [
      actionInstruction(locale, action),
      `指令:${clip(body.instruction, MAX_INSTRUCTION_CHARS)}`,
      `剧集:${contextText(context['episodeTitle'])}`,
      `场景:${contextText(context['sceneHeading'])}`,
      `出场角色:${characterLines(context['characters']).join(';')}`,
      `前文:\n${stringList(context['prevBlocks']).join('\n')}`,
      `后文:\n${stringList(context['nextBlocks']).join('\n')}`,
      `块类型:${contextText(selection.blockType)}`,
      `选区前文(只用于衔接,绝不能出现在输出中):\n${prefix || '(无)'}`,
      `选区内待改写文本(只输出这一段的改写结果):\n${selection.text}`,
      `选区后文(只用于衔接,绝不能出现在输出中):\n${suffix || '(无)'}`,
    ].join('\n\n')

    // 客户端取消(关闭连接)时中止上游生成,避免继续烧 token。
    const abort = new AbortController()
    reply.raw.on('close', () => abort.abort())
    // streamText 把 provider 失败(401/429/超长上下文/流中断)都变成 error part 而不是抛出,
    // textStream 又会把它丢掉——只消费 textStream 会让失败看起来像 200 + 空文本。
    // 两个渠道都盯:onError 记录,消费完整 stream 时见到 error part 立即断开。
    let failure: unknown
    let wroteDelta = false
    const result = streamText({
      model: provider.model(),
      ...(provider.providerOptions ? { providerOptions: provider.providerOptions } : {}),
      system: buildRewriteSystemPrompt(locale),
      prompt: userPrompt,
      temperature: 0.4,
      maxRetries: 2,
      abortSignal: abort.signal,
      onError: ({ error }) => {
        failure = error
      },
    })

    reply.hijack()
    reply.raw.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      // 反向代理不缓冲:片段要逐字落到编辑器里。
      'x-accel-buffering': 'no',
    })
    try {
      for await (const part of result.stream) {
        // 只要出现过 error part 就不能算成功:断连而不是 end()。
        if (part.type === 'error') {
          failure = part.error
          break
        }
        if (part.type !== 'text-delta') continue
        if (reply.raw.destroyed || reply.raw.writableEnded) break
        reply.raw.write(part.text)
        wroteDelta = true
      }
    } catch (err) {
      failure ??= err
    }
    // 干净 end() 因此能证明:写过文本增量、且没任何 provider 错误。Task 18 靠这个区分成败。
    if (abort.signal.aborted || reply.raw.destroyed) return
    if (failure !== undefined) {
      console.error('[script-rewrite] stream failed:', failure)
      reply.raw.destroy(failure instanceof Error ? failure : undefined)
      return
    }
    if (!wroteDelta) {
      console.error('[script-rewrite] stream finished without a text delta')
      reply.raw.destroy(new Error('rewrite stream produced no text'))
      return
    }
    if (!reply.raw.writableEnded) reply.raw.end()
  })
}
