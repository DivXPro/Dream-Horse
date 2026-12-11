import { z } from 'zod'
import type { UIMessage } from 'ai'
import { autoStoryboardGroupId, parseDramaResourceRefPart } from '@dreamloom/script-core'

export function isAutoStoryboardRequest(parts: UIMessage['parts']): boolean {
  return parts.some((part) => {
    if (part.type !== 'data-resource-ref') return false
    const data = parseDramaResourceRefPart(part)?.data
    return data?.role === 'context' && data.ref.kind === 'storyboard'
      && data.groupId === autoStoryboardGroupId(data.ref.id)
  })
}

const productionNodeReferenceSchema = z.object({
  type: z.literal('production-node'),
  nodeType: z.enum(['set', 'location', 'character', 'prop', 'roll', 'shoot', 'image', 'text']),
  label: z.string().max(200).optional(),
  entityId: z.string().max(200).optional(),
  episodeId: z.string().min(1).max(200),
  sceneId: z.string().min(1).max(200),
  rollId: z.string().min(1).max(200),
}).transform((reference) => ({
  ...reference,
  nodeType: reference.nodeType === 'location' ? 'set' : reference.nodeType,
}))

const referencesSchema = z.array(productionNodeReferenceSchema).max(8)

/**
 * 写作视图「用 AI 编辑…」随消息发出的 `data-selection` part（见 web 的
 * `buildSelectionPrompt`）。模型不读 data part（`convertToModelMessages` 会
 * 丢弃它们），所以这里把锚点摊平成一行一条的文本，原文取自预览：消息正文只有
 * 用户自己的指令，不重复引用剧本原文。web 侧还可以多带 `blockType` 之类的
 * 头字段，zod 只取它认识的键，锚点不受影响。
 */
const selectionSchema = z.object({
  type: z.literal('data-selection'),
  data: z.object({
    episodeId: z.string().min(1).max(200),
    anchors: z
      .array(
        z.object({
          blockId: z.string().min(1).max(200),
          from: z.number().int().nonnegative(),
          to: z.number().int().nonnegative(),
        }),
      )
      .min(1)
      .max(8),
    // 预览只用来帮模型定位锚点:超长就截断,绝不因为预览太长而丢掉整条
    // 锚点——那会让 agent 失去 blockId 与字符区间,只能重新猜目标。
    preview: z
      .string()
      .optional()
      .transform((value) => (value === undefined ? undefined : value.slice(0, 4000))),
  }),
})

const pastedTextSchema = z.object({
  type: z.literal('data-pasted-text'),
  data: z.object({ name: z.string().min(1).max(200), text: z.string() }),
})

function pastedTextBlocks(parts: UIMessage['parts']): string[] {
  return parts.flatMap((part) => {
    const parsed = pastedTextSchema.safeParse(part)
    if (!parsed.success) return []
    const { name, text } = parsed.data.data
    return [`[本条消息附带的粘贴文本: ${name}]\n${text}\n[/本条消息附带的粘贴文本]`]
  })
}

function resourceContextLines(parts: UIMessage['parts']): string[] {
  const lines: string[] = []
  for (const part of parts) {
    if (lines.length === 8) break
    const parsed = parseDramaResourceRefPart(part)
    if (parsed === null || parsed.data.role !== 'context') continue
    const ref = parsed.data.ref
    const compact = (value: string) => value.replace(/\s+/g, ' ').trim()
    if (ref.kind === 'stage-object') {
      lines.push(`- type=stage-object, sceneId=${JSON.stringify(ref.sceneId)}, objectId=${JSON.stringify(ref.id)}, 名称=${compact(ref.snapshot.label)}`)
      continue
    }
    const idLabel = ref.kind === 'scene'
      ? 'sceneId'
      : ref.kind === 'episode'
        ? 'episodeId'
        : ref.kind === 'production-roll'
          ? 'rollId'
          : 'id'
    const ids = [
      `type=${ref.kind}`,
      `${idLabel}=${compact(ref.id)}`,
      ...(ref.episodeId === undefined || idLabel === 'episodeId' ? [] : [`episodeId=${compact(ref.episodeId)}`]),
      ...(ref.sceneId === undefined || idLabel === 'sceneId' ? [] : [`sceneId=${compact(ref.sceneId)}`]),
      ...(ref.rollId === undefined || idLabel === 'rollId' ? [] : [`rollId=${compact(ref.rollId)}`]),
    ]
    lines.push(`- ${ids.join(', ')}, 名称=${compact(ref.snapshot.label)}`)
  }
  return lines
}

/** 一行一个锚点；预览压成单行，免得把「一行一条」的格式撑破。 */
function selectionLines(parts: UIMessage['parts']): string[] {
  const lines: string[] = []
  for (const part of parts) {
    const parsed = selectionSchema.safeParse(part)
    if (!parsed.success) continue
    const { episodeId, anchors, preview } = parsed.data.data
    const quote = preview?.replace(/\s+/g, ' ').trim() ?? ''
    for (const anchor of anchors) {
      const base = `选区引用: episodeId=${episodeId}, blockId=${anchor.blockId}, chars ${anchor.from}-${anchor.to}`
      const line = quote === '' ? base : `${base}, 原文「${quote}」`
      lines.push(
        `${line}。改写这段选区时调用 update_block_range,并原样使用以上 blockId/from/to;text 只放选区内的替换文字,不要用 update_block 改写整块。`,
      )
    }
  }
  return lines
}

/**
 * 把 UI 不展示的 metadata 与 data part 还原到对应历史用户消息中。引用跟随
 * 原消息的位置进入模型上下文，因此后续只发「再暗一点」也仍能看到此前引用的
 * 节点 / 选区。
 */
export function injectAgentReferences(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) => {
    if (message.role !== 'user') return message
    const injected: UIMessage['parts'] = []
    const metadata = message.metadata as { references?: unknown } | undefined
    const parsed = referencesSchema.safeParse(metadata?.references)
    if (parsed.success && parsed.data.length > 0) {
      injected.push({
        type: 'text',
        text: `[本条消息引用的制片画布节点;仅供理解上下文,不要复述内部 ID]\n${JSON.stringify(parsed.data)}`,
      })
    }
    const resources = resourceContextLines(message.parts)
    if (resources.length > 0) {
      injected.push({
        type: 'text',
        text: `[本条消息引用的剧作资源;仅供理解上下文,不要复述内部 ID]\n${resources.join('\n')}`,
      })
    }
    const selection = selectionLines(message.parts)
    if (selection.length > 0) injected.push({ type: 'text', text: selection.join('\n') })
    const pastedText = pastedTextBlocks(message.parts)
    if (pastedText.length > 0) injected.push({ type: 'text', text: pastedText.join('\n') })
    if (injected.length === 0) return message
    return { ...message, parts: [...injected, ...message.parts] }
  })
}
