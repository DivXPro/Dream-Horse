import { z } from 'zod'
import type { UIMessage } from 'ai'

const productionNodeReferenceSchema = z.object({
  type: z.literal('production-node'),
  nodeType: z.enum(['location', 'character', 'prop', 'roll', 'shoot', 'image']),
  label: z.string().max(200).optional(),
  entityId: z.string().max(200).optional(),
  episodeId: z.string().min(1).max(200),
  sceneId: z.string().min(1).max(200),
  rollId: z.string().min(1).max(200),
})

const referencesSchema = z.array(productionNodeReferenceSchema).max(8)

/**
 * 把 UI 不展示的 metadata 还原到对应历史用户消息中。引用跟随原消息的位置
 * 进入模型上下文，因此后续只发「再暗一点」也仍能看到此前引用的节点。
 */
export function injectAgentReferences(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) => {
    if (message.role !== 'user') return message
    const metadata = message.metadata as { references?: unknown } | undefined
    const parsed = referencesSchema.safeParse(metadata?.references)
    if (!parsed.success || parsed.data.length === 0) return message
    return {
      ...message,
      parts: [
        {
          type: 'text',
          text: `[本条消息引用的制片画布节点;仅供理解上下文,不要复述内部 ID]\n${JSON.stringify(parsed.data)}`,
        },
        ...message.parts,
      ],
    }
  })
}
