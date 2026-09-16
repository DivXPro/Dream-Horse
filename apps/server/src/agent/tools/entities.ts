import { and, asc, eq } from 'drizzle-orm'
import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { CharacterSchema, LocationSchema, createId, pickCharacterColor } from '@dreamloom/script-core'
import type { Character, Location } from '@dreamloom/script-core'
import { characterRelations, characters, locationRelations, locations } from '../../db/schema.js'
import { createAssetReaper } from '../../storage/reap.js'
import type { AgentToolContext } from './registry.js'

const genderEnum = z.enum(['male', 'female', 'other'])

const characterInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  color: z.string().optional(),
  bio: z.string().optional(),
  appearance: z.string().optional(),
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

export function entityTools(ctx: AgentToolContext): Record<string, Tool> {
  const { db, workspaceId } = ctx
  const reaper = createAssetReaper(db, ctx.storage)

  return {
    list_characters: tool({
      description: '列出工作区全部人物(含关系图谱边)',
      inputSchema: z.object({}),
      execute: async () => {
        const rows = await db.select().from(characters).where(eq(characters.workspaceId, workspaceId)).orderBy(asc(characters.createdAt))
        const rels = await db
          .select({ id: characterRelations.id, fromId: characterRelations.fromCharacterId, toId: characterRelations.toCharacterId, label: characterRelations.label })
          .from(characterRelations)
          .where(eq(characterRelations.workspaceId, workspaceId))
        return { characters: rows, relations: rels }
      },
    }),

    get_character: tool({
      description: '按 id 查询单个人物详情',
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const row = (await db.select().from(characters).where(and(eq(characters.id, id), eq(characters.workspaceId, workspaceId))))[0]
        return { character: row ?? null }
      },
    }),

    upsert_character: tool({
      description:
        '新建或更新人物。新建时不传 id;更新时传 id 与要覆盖的字段。颜色用预设色名(amber/gold/tangerine/copper/clay/brown/crimson/cherry/rose/pink/magenta/plum/violet/purple/indigo/azure/ocean/cerulean/sky/cyan/teal/emerald/forest/moss/sage/olive/slate/charcoal);省略时自动随机分配一个未占用的颜色。',
      inputSchema: characterInputSchema,
      execute: async (rawInput) => {
        const input = characterInputSchema.parse(rawInput)
        const id = input.id ?? createId('character')
        const prior = (await db.select().from(characters).where(and(eq(characters.id, id), eq(characters.workspaceId, workspaceId))))[0]
        // 新建且未给色:随机分配一个未被工作区占用的预设色,人物卡颜色可区分。
        const color =
          input.color ??
          prior?.color ??
          pickCharacterColor(
            (await db.select({ color: characters.color }).from(characters).where(eq(characters.workspaceId, workspaceId))).map(
              (row) => row.color,
            ),
          )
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
          ...(prior?.stylingNote != null ? { stylingNote: prior.stylingNote } : {}),
          ...(prior?.stylingAssetId != null ? { stylingAssetId: prior.stylingAssetId } : {}),
          createdAt: prior?.createdAt ?? Date.now(),
        })
        const values = {
          id,
          workspaceId,
          name: character.name,
          color: character.color,
          bio: character.bio ?? null,
          appearance: character.appearance ?? null,
          age: character.age ?? null,
          gender: character.gender ?? null,
          occupation: character.occupation ?? null,
          avatarAssetId: character.avatarAssetId ?? null,
          stylingNote: character.stylingNote ?? null,
          stylingAssetId: character.stylingAssetId ?? null,
          createdAt: character.createdAt,
          updatedAt: Date.now(),
        }
        await db.insert(characters).values(values).onConflictDoUpdate({ target: characters.id, set: values })
        return { character }
      },
    }),

    delete_character: tool({
      description: '删除人物并清理其孤儿形象资产',
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const prior = (await db.select().from(characters).where(and(eq(characters.id, id), eq(characters.workspaceId, workspaceId))))[0]
        if (!prior) return { deleted: false }
        await db.delete(characters).where(and(eq(characters.workspaceId, workspaceId), eq(characters.id, id)))
        await reaper(prior.avatarAssetId)
        await reaper(prior.stylingAssetId)
        return { deleted: true }
      },
    }),

    list_locations: tool({
      description: '列出工作区全部场地(含关系图谱边)',
      inputSchema: z.object({}),
      execute: async () => {
        const rows = await db.select().from(locations).where(eq(locations.workspaceId, workspaceId)).orderBy(asc(locations.createdAt))
        const rels = await db
          .select({ id: locationRelations.id, fromId: locationRelations.fromLocationId, toId: locationRelations.toLocationId, label: locationRelations.label })
          .from(locationRelations)
          .where(eq(locationRelations.workspaceId, workspaceId))
        return { locations: rows, relations: rels }
      },
    }),

    upsert_location: tool({
      description: '新建或更新场地。新建时不传 id;更新时传 id 与要覆盖的字段。',
      inputSchema: locationInputSchema,
      execute: async (rawInput) => {
        const input = locationInputSchema.parse(rawInput)
        const id = input.id ?? createId('location')
        const prior = (await db.select().from(locations).where(and(eq(locations.id, id), eq(locations.workspaceId, workspaceId))))[0]
        const location: Location = LocationSchema.parse({
          id,
          name: input.name,
          ...(input.description !== undefined ? { description: input.description } : prior?.description != null ? { description: prior.description } : {}),
          ...(input.groupName !== undefined ? { groupName: input.groupName } : prior?.groupName != null ? { groupName: prior.groupName } : {}),
          ...(prior?.imageAssetId != null ? { imageAssetId: prior.imageAssetId } : {}),
          createdAt: prior?.createdAt ?? Date.now(),
        })
        const values = {
          id,
          workspaceId,
          name: location.name,
          description: location.description ?? null,
          groupName: location.groupName ?? null,
          imageAssetId: location.imageAssetId ?? null,
          createdAt: location.createdAt,
          updatedAt: Date.now(),
        }
        await db.insert(locations).values(values).onConflictDoUpdate({ target: locations.id, set: values })
        return { location }
      },
    }),

    delete_location: tool({
      description: '删除场地并清理其孤儿图片资产',
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const prior = (await db.select().from(locations).where(and(eq(locations.id, id), eq(locations.workspaceId, workspaceId))))[0]
        if (!prior) return { deleted: false }
        await db.delete(locations).where(and(eq(locations.workspaceId, workspaceId), eq(locations.id, id)))
        await reaper(prior.imageAssetId)
        return { deleted: true }
      },
    }),
  }
}
