import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { CharacterSchema, SetSchema, PropSchema, WorldbuildingSettingSchema, createId, pickCharacterColor } from '@dreamloom/script-core'
import type { Character, Set, Prop, WorldbuildingSetting } from '@dreamloom/script-core'
import { errText } from './api.js'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import type { AgentToolContext } from './registry.js'


/** 每个实体工具的双语 description(zh-CN 为迁移前原文,逐字保留)。 */
const DESCRIPTIONS = {
  list_characters: {
    'zh-CN': '列出剧目全部角色(含关系图谱边)',
    en: 'List all characters of the drama, including their relation-graph edges.',
  },
  get_character: {
    'zh-CN': '按 id 查询单个角色详情',
    en: 'Get the details of a single character by id.',
  },
  upsert_character: {
    'zh-CN':
      '新建或更新角色。新建时不传 id;更新时传 id 与要覆盖的字段。look.stylingNote 是默认造型的服化道描述(妆造/服装/配饰/整体造型),不传 look 保留旧值,传空白清空。颜色用预设色名(amber/gold/tangerine/copper/clay/brown/crimson/cherry/rose/pink/magenta/plum/violet/purple/indigo/azure/ocean/cerulean/sky/cyan/teal/emerald/forest/moss/sage/olive/slate/charcoal);省略时自动随机分配一个未占用的颜色。',
    en: 'Create or update a character. Omit id to create; pass id plus the fields to overwrite when updating. look.stylingNote is the default look styling description (makeup/costume/accessories/overall look); omit look to keep the old value, pass an empty string to clear it. Colors use preset names (amber/gold/tangerine/copper/clay/brown/crimson/cherry/rose/pink/magenta/plum/violet/purple/indigo/azure/ocean/cerulean/sky/cyan/teal/emerald/forest/moss/sage/olive/slate/charcoal); when omitted, a free color is assigned automatically.',
  },
  delete_character: {
    'zh-CN': '删除角色并清理其孤儿形象资产',
    en: 'Delete a character and clean up its orphan portrait assets.',
  },
  list_sets: {
    'zh-CN': '列出剧目全部布景(含关系图谱边)',
    en: 'List all sets of the drama, including their relation-graph edges.',
  },
  upsert_set: {
    'zh-CN': '新建或更新布景。新建时不传 id;更新时传 id 与要覆盖的字段。description 只写可直接转成画面的客观空间信息,不要写主观评价或不可视判断。',
    en: 'Create or update a set. Omit id to create; pass id plus the fields to overwrite when updating. description must contain only objective spatial information that can be translated directly into an image; do not add subjective evaluations or non-visual judgments.',
  },
  delete_set: {
    'zh-CN': '删除布景并清理其孤儿图片资产',
    en: 'Delete a set and clean up its orphan image assets.',
  },
  list_props: {
    'zh-CN': '列出剧目全部道具',
    en: 'List all props of the drama.',
  },
  get_prop: {
    'zh-CN': '按 id 查询单个道具详情',
    en: 'Get the details of a single prop by id.',
  },
  upsert_prop: {
    'zh-CN': '新建或更新道具。新建不传 id 且必须传名称；更新传 id 和要覆盖的字段。',
    en: 'Create or update a prop. Creating requires a name and omits id; updating passes id and the fields to overwrite.',
  },
  delete_prop: {
    'zh-CN': '删除道具并清理其孤儿图片资产',
    en: 'Delete a prop and clean up its orphan image assets.',
  },
  list_worldbuilding_settings: {
    'zh-CN': '列出剧目全部世界观设定，按用户排序返回',
    en: 'List all worldbuilding settings of the drama in the user-defined order.',
  },
  get_worldbuilding_setting: {
    'zh-CN': '按 id 查询单条世界观设定',
    en: 'Get a single worldbuilding setting by id.',
  },
  upsert_worldbuilding_setting: {
    'zh-CN': '新建或更新世界观设定。新建不传 id 且必须传名称；更新传 id 和要覆盖的字段。',
    en: 'Create or update a worldbuilding setting. Creating requires a name and omits id; updating passes id and the fields to overwrite.',
  },
  delete_worldbuilding_setting: {
    'zh-CN': '删除一条世界观设定，不影响剧本正文',
    en: 'Delete a worldbuilding setting; the script content is unaffected.',
  },
} satisfies Record<string, LocalizedText>

const desc = (name: keyof typeof DESCRIPTIONS, locale: AgentLocale) => pick(DESCRIPTIONS[name], locale)

const genderEnum = z.enum(['male', 'female', 'other'])

const characterInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  color: z.string().optional(),
  bio: z.string().optional(),
  appearance: z.string().optional(),
  look: z.object({ stylingNote: z.string().optional() }).strict().optional(),
  age: z.number().int().optional(),
  gender: genderEnum.optional(),
  occupation: z.string().optional(),
})

const setInputSchema = z.object({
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

const worldbuildingSettingInputSchema = z.object({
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
      description: desc('list_characters', ctx.locale),
      inputSchema: z.object({}),
      execute: async () => {
        const characters = await api.listCharacters()
        if (!characters.ok) return { error: errText(characters, ctx.locale) }
        const relations = await api.listCharacterRelations()
        if (!relations.ok) return { error: errText(relations, ctx.locale) }
        return { characters: characters.value, relations: relations.value }
      },
    }),

    get_character: tool({
      description: desc('get_character', ctx.locale),
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        // 剧目实体量小(几十),走列表端点按 id 找,不为它单开路由。
        const characters = await api.listCharacters()
        if (!characters.ok) return { error: errText(characters, ctx.locale) }
        return { character: characters.value.find((c) => c.id === id) ?? null }
      },
    }),

    upsert_character: tool({
      description: desc('upsert_character', ctx.locale),
      inputSchema: characterInputSchema,
      execute: async (rawInput) => {
        const input = characterInputSchema.parse(rawInput)
        const characters = await api.listCharacters()
        if (!characters.ok) return { error: errText(characters, ctx.locale) }
        const id = input.id ?? createId('character')
        const prior = characters.value.find((c) => c.id === id)
        // 新建且未给色:随机分配一个未被剧目占用的预设色,角色卡颜色可区分。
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
          ...(prior?.look || input.look
            ? {
                look: {
                  id: prior?.look?.id ?? `look_default_${id}`,
                  name: prior?.look?.name ?? '默认造型',
                  isDefault: true,
                  assets: prior?.look?.assets ?? [],
                  ...(input.look?.stylingNote !== undefined
                    ? input.look.stylingNote.trim() === ''
                      ? {}
                      : { stylingNote: input.look.stylingNote }
                    : prior?.look?.stylingNote != null
                      ? { stylingNote: prior.look.stylingNote }
                      : {}),
                },
              }
            : {}),
          createdAt: prior?.createdAt ?? Date.now(),
        })
        const written = await api.upsertCharacter(character)
        if (!written.ok) return { error: errText(written, ctx.locale) }
        return { character }
      },
    }),

    delete_character: tool({
      description: desc('delete_character', ctx.locale),
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const characters = await api.listCharacters()
        if (!characters.ok) return { error: errText(characters, ctx.locale) }
        if (!characters.value.some((c) => c.id === id)) return { deleted: false }
        // 孤儿形象资产(头像/服化道)由 DELETE 路由统一清理。
        const res = await api.deleteCharacter(id)
        if (!res.ok) return { error: errText(res, ctx.locale) }
        return { deleted: true }
      },
    }),

    list_sets: tool({
      description: desc('list_sets', ctx.locale),
      inputSchema: z.object({}),
      execute: async () => {
        const sets = await api.listSets()
        if (!sets.ok) return { error: errText(sets, ctx.locale) }
        const relations = await api.listSetRelations()
        if (!relations.ok) return { error: errText(relations, ctx.locale) }
        return { sets: sets.value, relations: relations.value }
      },
    }),

    upsert_set: tool({
      description: desc('upsert_set', ctx.locale),
      inputSchema: setInputSchema,
      execute: async (rawInput) => {
        const input = setInputSchema.parse(rawInput)
        const sets = await api.listSets()
        if (!sets.ok) return { error: errText(sets, ctx.locale) }
        const id = input.id ?? createId('set')
        const prior = sets.value.find((l) => l.id === id)
        const set: Set = SetSchema.parse({
          id,
          name: input.name,
          ...(input.description !== undefined ? { description: input.description } : prior?.description != null ? { description: prior.description } : {}),
          ...(input.groupName !== undefined ? { groupName: input.groupName } : prior?.groupName != null ? { groupName: prior.groupName } : {}),
          ...(prior?.imageAssetId != null ? { imageAssetId: prior.imageAssetId } : {}),
          ...(prior?.topViewAssetId != null ? { topViewAssetId: prior.topViewAssetId } : {}),
          ...(prior?.multiViewAssetId != null ? { multiViewAssetId: prior.multiViewAssetId } : {}),
          createdAt: prior?.createdAt ?? Date.now(),
        })
        const written = await api.upsertSet(set)
        if (!written.ok) return { error: errText(written, ctx.locale) }
        return { set }
      },
    }),

    delete_set: tool({
      description: desc('delete_set', ctx.locale),
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const sets = await api.listSets()
        if (!sets.ok) return { error: errText(sets, ctx.locale) }
        if (!sets.value.some((l) => l.id === id)) return { deleted: false }
        const res = await api.deleteSet(id)
        if (!res.ok) return { error: errText(res, ctx.locale) }
        return { deleted: true }
      },
    }),

    list_props: tool({
      description: desc('list_props', ctx.locale),
      inputSchema: z.object({}),
      execute: async () => {
        const result = await api.listProps()
        if (!result.ok) return { error: errText(result, ctx.locale) }
        return { props: result.value }
      },
    }),

    get_prop: tool({
      description: desc('get_prop', ctx.locale),
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const result = await api.listProps()
        if (!result.ok) return { error: errText(result, ctx.locale) }
        return { prop: result.value.find((item) => item.id === id) ?? null }
      },
    }),

    upsert_prop: tool({
      description: desc('upsert_prop', ctx.locale),
      inputSchema: propInputSchema,
      execute: async (rawInput) => {
        const input = propInputSchema.parse(rawInput)
        const listed = await api.listProps()
        if (!listed.ok) return { error: errText(listed, ctx.locale) }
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
        if (!written.ok) return { error: errText(written, ctx.locale) }
        return { prop }
      },
    }),

    delete_prop: tool({
      description: desc('delete_prop', ctx.locale),
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const listed = await api.listProps()
        if (!listed.ok) return { error: errText(listed, ctx.locale) }
        if (!listed.value.some((item) => item.id === id)) return { deleted: false }
        const result = await api.deleteProp(id)
        if (!result.ok) return { error: errText(result, ctx.locale) }
        return { deleted: true }
      },
    }),

    list_worldbuilding_settings: tool({
      description: desc('list_worldbuilding_settings', ctx.locale),
      inputSchema: z.object({}),
      execute: async () => {
        const result = await api.listWorldbuildingSettings()
        if (!result.ok) return { error: errText(result, ctx.locale) }
        return { worldbuildingSettings: result.value }
      },
    }),

    get_worldbuilding_setting: tool({
      description: desc('get_worldbuilding_setting', ctx.locale),
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const result = await api.listWorldbuildingSettings()
        if (!result.ok) return { error: errText(result, ctx.locale) }
        return { worldbuildingSetting: result.value.find((item) => item.id === id) ?? null }
      },
    }),

    upsert_worldbuilding_setting: tool({
      description: desc('upsert_worldbuilding_setting', ctx.locale),
      inputSchema: worldbuildingSettingInputSchema,
      execute: async (rawInput) => {
        const input = worldbuildingSettingInputSchema.parse(rawInput)
        const listed = await api.listWorldbuildingSettings()
        if (!listed.ok) return { error: errText(listed, ctx.locale) }
        const id = input.id ?? createId('world')
        const prior = listed.value.find((item) => item.id === id)
        const maxOrder = listed.value.reduce((max, item) => Math.max(max, item.sortOrder), -1)
        const worldbuildingSetting: WorldbuildingSetting = WorldbuildingSettingSchema.parse({
          id,
          name: input.name ?? prior?.name,
          content: input.content ?? prior?.content ?? '',
          sortOrder: input.sortOrder ?? prior?.sortOrder ?? maxOrder + 1,
          createdAt: prior?.createdAt ?? Date.now(),
        })
        const written = await api.upsertWorldbuildingSetting(worldbuildingSetting)
        if (!written.ok) return { error: errText(written, ctx.locale) }
        return { worldbuildingSetting }
      },
    }),

    delete_worldbuilding_setting: tool({
      description: desc('delete_worldbuilding_setting', ctx.locale),
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const listed = await api.listWorldbuildingSettings()
        if (!listed.ok) return { error: errText(listed, ctx.locale) }
        if (!listed.value.some((item) => item.id === id)) return { deleted: false }
        const result = await api.deleteWorldbuildingSetting(id)
        if (!result.ok) return { error: errText(result, ctx.locale) }
        return { deleted: true }
      },
    }),
  }
}
