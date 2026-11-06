import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { CharacterSchema, LocationSchema, PropSchema, WorldSettingSchema, createId, pickCharacterColor } from '@dreamloom/script-core'
import type { Character, Location, Prop, WorldSetting } from '@dreamloom/script-core'
import { errText } from './api.js'
import type { AgentToolContext } from './registry.js'

const genderEnum = z.enum(['male', 'female', 'other'])

const characterInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  color: z.string().optional(),
  bio: z.string().optional(),
  appearance: z.string().optional(),
  stylingNote: z.string().optional(),
  age: z.number().int().optional(),
  gender: genderEnum.optional(),
  occupation: z.string().optional(),
})

const locationInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  description: z.string().optional(),
  groupName: z.string().optional(),
})

const propInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).optional(),
  description: z.string().optional(),
  category: z.string().optional(),
})

const worldSettingInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).optional(),
  content: z.string().optional(),
  sortOrder: z.number().int().min(0).optional(),
})

/**
 * 实体工具:一切读写经 AgentApi(应用 API 端口),不直写库。
 * 业务逻辑(局部更新合并、颜色自动分配)留在工具层;
 * 持久化、孤儿资产清理由实体路由统一负责。
 */
export function entityTools(ctx: AgentToolContext): Record<string, Tool> {
  const api = ctx.agentApi

  return {
    list_characters: tool({
      description: '列出剧目全部人物(含关系图谱边)',
      inputSchema: z.object({}),
      execute: async () => {
        const characters = await api.listCharacters()
        if (!characters.ok) return { error: errText(characters) }
        const relations = await api.listCharacterRelations()
        if (!relations.ok) return { error: errText(relations) }
        return { characters: characters.value, relations: relations.value }
      },
    }),

    get_character: tool({
      description: '按 id 查询单个人物详情',
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        // 剧目实体量小(几十),走列表端点按 id 找,不为它单开路由。
        const characters = await api.listCharacters()
        if (!characters.ok) return { error: errText(characters) }
        return { character: characters.value.find((c) => c.id === id) ?? null }
      },
    }),

    upsert_character: tool({
      description:
        '新建或更新人物。新建时不传 id;更新时传 id 与要覆盖的字段。stylingNote 是服化道描述(妆造/服装/配饰/整体造型),不传保留旧值,传空白清空。颜色用预设色名(amber/gold/tangerine/copper/clay/brown/crimson/cherry/rose/pink/magenta/plum/violet/purple/indigo/azure/ocean/cerulean/sky/cyan/teal/emerald/forest/moss/sage/olive/slate/charcoal);省略时自动随机分配一个未占用的颜色。',
      inputSchema: characterInputSchema,
      execute: async (rawInput) => {
        const input = characterInputSchema.parse(rawInput)
        const characters = await api.listCharacters()
        if (!characters.ok) return { error: errText(characters) }
        const id = input.id ?? createId('character')
        const prior = characters.value.find((c) => c.id === id)
        // 新建且未给色:随机分配一个未被剧目占用的预设色,人物卡颜色可区分。
        const color =
          input.color ??
          prior?.color ??
          pickCharacterColor(characters.value.map((c) => c.color))
        const character: Character = CharacterSchema.parse({
          id,
          name: input.name,
          color,
          ...(input.bio !== undefined ? { bio: input.bio } : prior?.bio != null ? { bio: prior.bio } : {}),
          ...(input.appearance !== undefined ? { appearance: input.appearance } : prior?.appearance != null ? { appearance: prior.appearance } : {}),
          ...(input.age !== undefined ? { age: input.age } : prior?.age != null ? { age: prior.age } : {}),
          ...(input.gender !== undefined ? { gender: input.gender } : prior?.gender != null ? { gender: prior.gender } : {}),
          ...(input.occupation !== undefined ? { occupation: input.occupation } : prior?.occupation != null ? { occupation: prior.occupation } : {}),
          ...(prior?.avatarAssetId != null ? { avatarAssetId: prior.avatarAssetId } : {}),
          ...(input.stylingNote !== undefined
            ? input.stylingNote.trim() === ''
              ? {}
              : { stylingNote: input.stylingNote }
            : prior?.stylingNote != null
              ? { stylingNote: prior.stylingNote }
              : {}),
          ...(prior?.stylingAssetId != null ? { stylingAssetId: prior.stylingAssetId } : {}),
          ...(prior?.stylingThreeViewAssetId != null
            ? { stylingThreeViewAssetId: prior.stylingThreeViewAssetId }
            : {}),
          createdAt: prior?.createdAt ?? Date.now(),
        })
        const written = await api.upsertCharacter(character)
        if (!written.ok) return { error: errText(written) }
        return { character }
      },
    }),

    delete_character: tool({
      description: '删除人物并清理其孤儿形象资产',
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const characters = await api.listCharacters()
        if (!characters.ok) return { error: errText(characters) }
        if (!characters.value.some((c) => c.id === id)) return { deleted: false }
        // 孤儿形象资产(头像/服化道)由 DELETE 路由统一清理。
        const res = await api.deleteCharacter(id)
        if (!res.ok) return { error: errText(res) }
        return { deleted: true }
      },
    }),

    list_locations: tool({
      description: '列出剧目全部场地(含关系图谱边)',
      inputSchema: z.object({}),
      execute: async () => {
        const locations = await api.listLocations()
        if (!locations.ok) return { error: errText(locations) }
        const relations = await api.listLocationRelations()
        if (!relations.ok) return { error: errText(relations) }
        return { locations: locations.value, relations: relations.value }
      },
    }),

    upsert_location: tool({
      description: '新建或更新场地。新建时不传 id;更新时传 id 与要覆盖的字段。',
      inputSchema: locationInputSchema,
      execute: async (rawInput) => {
        const input = locationInputSchema.parse(rawInput)
        const locations = await api.listLocations()
        if (!locations.ok) return { error: errText(locations) }
        const id = input.id ?? createId('location')
        const prior = locations.value.find((l) => l.id === id)
        const location: Location = LocationSchema.parse({
          id,
          name: input.name,
          ...(input.description !== undefined ? { description: input.description } : prior?.description != null ? { description: prior.description } : {}),
          ...(input.groupName !== undefined ? { groupName: input.groupName } : prior?.groupName != null ? { groupName: prior.groupName } : {}),
          ...(prior?.imageAssetId != null ? { imageAssetId: prior.imageAssetId } : {}),
          ...(prior?.topViewAssetId != null ? { topViewAssetId: prior.topViewAssetId } : {}),
          ...(prior?.multiViewAssetId != null ? { multiViewAssetId: prior.multiViewAssetId } : {}),
          createdAt: prior?.createdAt ?? Date.now(),
        })
        const written = await api.upsertLocation(location)
        if (!written.ok) return { error: errText(written) }
        return { location }
      },
    }),

    delete_location: tool({
      description: '删除场地并清理其孤儿图片资产',
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const locations = await api.listLocations()
        if (!locations.ok) return { error: errText(locations) }
        if (!locations.value.some((l) => l.id === id)) return { deleted: false }
        const res = await api.deleteLocation(id)
        if (!res.ok) return { error: errText(res) }
        return { deleted: true }
      },
    }),

    list_props: tool({
      description: '列出剧目全部道具',
      inputSchema: z.object({}),
      execute: async () => {
        const result = await api.listProps()
        if (!result.ok) return { error: errText(result) }
        return { props: result.value }
      },
    }),

    get_prop: tool({
      description: '按 id 查询单个道具详情',
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const result = await api.listProps()
        if (!result.ok) return { error: errText(result) }
        return { prop: result.value.find((item) => item.id === id) ?? null }
      },
    }),

    upsert_prop: tool({
      description: '新建或更新道具。新建不传 id 且必须传名称；更新传 id 和要覆盖的字段。',
      inputSchema: propInputSchema,
      execute: async (rawInput) => {
        const input = propInputSchema.parse(rawInput)
        const listed = await api.listProps()
        if (!listed.ok) return { error: errText(listed) }
        const id = input.id ?? createId('prop')
        const prior = listed.value.find((item) => item.id === id)
        const prop: Prop = PropSchema.parse({
          id,
          name: input.name ?? prior?.name,
          ...(input.description !== undefined
            ? { description: input.description }
            : prior?.description != null
              ? { description: prior.description }
              : {}),
          ...(input.category !== undefined
            ? { category: input.category }
            : prior?.category != null
              ? { category: prior.category }
              : {}),
          ...(prior?.imageAssetId != null ? { imageAssetId: prior.imageAssetId } : {}),
          createdAt: prior?.createdAt ?? Date.now(),
        })
        const written = await api.upsertProp(prop)
        if (!written.ok) return { error: errText(written) }
        return { prop }
      },
    }),

    delete_prop: tool({
      description: '删除道具并清理其孤儿图片资产',
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const listed = await api.listProps()
        if (!listed.ok) return { error: errText(listed) }
        if (!listed.value.some((item) => item.id === id)) return { deleted: false }
        const result = await api.deleteProp(id)
        if (!result.ok) return { error: errText(result) }
        return { deleted: true }
      },
    }),

    list_world_settings: tool({
      description: '列出剧目全部世界观设定，按用户排序返回',
      inputSchema: z.object({}),
      execute: async () => {
        const result = await api.listWorldSettings()
        if (!result.ok) return { error: errText(result) }
        return { worldSettings: result.value }
      },
    }),

    get_world_setting: tool({
      description: '按 id 查询单条世界观设定',
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const result = await api.listWorldSettings()
        if (!result.ok) return { error: errText(result) }
        return { worldSetting: result.value.find((item) => item.id === id) ?? null }
      },
    }),

    upsert_world_setting: tool({
      description: '新建或更新世界观设定。新建不传 id 且必须传名称；更新传 id 和要覆盖的字段。',
      inputSchema: worldSettingInputSchema,
      execute: async (rawInput) => {
        const input = worldSettingInputSchema.parse(rawInput)
        const listed = await api.listWorldSettings()
        if (!listed.ok) return { error: errText(listed) }
        const id = input.id ?? createId('world')
        const prior = listed.value.find((item) => item.id === id)
        const maxOrder = listed.value.reduce((max, item) => Math.max(max, item.sortOrder), -1)
        const worldSetting: WorldSetting = WorldSettingSchema.parse({
          id,
          name: input.name ?? prior?.name,
          content: input.content ?? prior?.content ?? '',
          sortOrder: input.sortOrder ?? prior?.sortOrder ?? maxOrder + 1,
          createdAt: prior?.createdAt ?? Date.now(),
        })
        const written = await api.upsertWorldSetting(worldSetting)
        if (!written.ok) return { error: errText(written) }
        return { worldSetting }
      },
    }),

    delete_world_setting: tool({
      description: '删除一条世界观设定，不影响剧本正文',
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const listed = await api.listWorldSettings()
        if (!listed.ok) return { error: errText(listed) }
        if (!listed.value.some((item) => item.id === id)) return { deleted: false }
        const result = await api.deleteWorldSetting(id)
        if (!result.ok) return { error: errText(result) }
        return { deleted: true }
      },
    }),
  }
}
