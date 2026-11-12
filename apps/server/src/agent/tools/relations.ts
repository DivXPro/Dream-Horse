import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { createId } from '@dreamloom/script-core'
import type { EntityRelation } from '@dreamloom/script-core'
import { errText } from './api.js'
import type { AgentApi, ApiResult } from './api.js'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import type { AgentToolContext } from './registry.js'


const relationInputSchema = z.object({
  fromId: z.string().min(1),
  toId: z.string().min(1),
  label: z.string().min(1),
})

/** 人物/场地关系边的写路径完全同构,只有 API 方法与名词不同——收拢成一份。 */
type RelationChannel = {
  /** 文案里的实体名词(人物/场地),双语。 */
  noun: LocalizedText
  listEntities: () => Promise<ApiResult<readonly { id: string }[]>>
  listRelations: () => Promise<ApiResult<EntityRelation[]>>
  upsert: (relation: EntityRelation) => Promise<ApiResult<null>>
  remove: (id: string) => Promise<ApiResult<null>>
}

function relationWriteTools(channel: RelationChannel, locale: AgentLocale): { upsert: Tool; remove: Tool } {
  const noun = pick(channel.noun, locale)
  return {
    upsert: tool({
      description:
        locale !== 'zh-CN'
          ? `Create or update a ${noun} relation edge (graph connection). If an edge already exists for the same endpoint pair (fromId→toId), update its label instead of creating a duplicate; both endpoints must be existing ${noun} ids.`
          : `创建或更新${noun}关系边(关系图谱连线)。同一对端点(fromId→toId)已有边时更新其 label,不重复建边;两端点必须是已存在的${noun} id。`,
      inputSchema: relationInputSchema,
      execute: async ({ fromId, toId, label }) => {
        // 端点存在性校验:笔误会静默造出孤儿边(删除实体不级联删关系),
        // 在工具层拦下,让模型拿着错误去纠正。
        const entities = await channel.listEntities()
        if (!entities.ok) return { error: errText(entities, locale) }
        const ids = new Set(entities.value.map((e) => e.id))
        const missing = [fromId, toId].filter((id) => !ids.has(id))
        if (missing.length > 0) {
          return {
            error:
              locale !== 'zh-CN'
                ? `Endpoint not found: ${missing.join(', ')} (not an existing ${noun} id in this drama)`
                : `端点不存在:${missing.join(', ')}(不是本剧目的${noun})`,
          }
        }
        const relations = await channel.listRelations()
        if (!relations.ok) return { error: errText(relations, locale) }
        // 同向端点对去重:已存在则只改 label,保留原 id 与 createdAt。
        const prior = relations.value.find((r) => r.fromId === fromId && r.toId === toId)
        const relation: EntityRelation = {
          id: prior?.id ?? createId('relation'),
          fromId,
          toId,
          label,
          createdAt: prior?.createdAt ?? Date.now(),
        }
        const written = await channel.upsert(relation)
        if (!written.ok) return { error: errText(written, locale) }
        return { relation }
      },
    }),
    remove: tool({
      description: locale !== 'zh-CN' ? `Delete a ${noun} relation edge by id.` : `按 id 删除${noun}关系边。`,
      inputSchema: z.object({ id: z.string().min(1) }),
      execute: async ({ id }) => {
        const res = await channel.remove(id)
        if (!res.ok) return { error: errText(res, locale) }
        return { deleted: true }
      },
    }),
  }
}

/** 关系图谱边的写工具:经 AgentApi(应用 API 端口)完成,不直写库。 */
export function relationTools(ctx: AgentToolContext): Record<string, Tool> {
  const api = ctx.agentApi
  const character = relationWriteTools({
    noun: { 'zh-CN': '人物', en: 'character' },
    listEntities: () => api.listCharacters(),
    listRelations: () => api.listCharacterRelations(),
    upsert: (r) => api.upsertCharacterRelation(r),
    remove: (id) => api.deleteCharacterRelation(id),
  }, ctx.locale)
  const location = relationWriteTools({
    noun: { 'zh-CN': '场地', en: 'location' },
    listEntities: () => api.listLocations(),
    listRelations: () => api.listLocationRelations(),
    upsert: (r) => api.upsertLocationRelation(r),
    remove: (id) => api.deleteLocationRelation(id),
  }, ctx.locale)
  return {
    upsert_character_relation: character.upsert,
    delete_character_relation: character.remove,
    upsert_location_relation: location.upsert,
    delete_location_relation: location.remove,
  }
}
