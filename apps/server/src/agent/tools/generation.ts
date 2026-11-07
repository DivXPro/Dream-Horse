import { tool } from 'ai'
import type { Tool } from 'ai'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { characters, locations, props } from '../../db/schema.js'
import { ImageGenService } from '../../imagegen/service.js'
import { VideoGenService } from '../../videogen/service.js'
import type { AgentToolContext } from './registry.js'

const sizeInput = {
  width: z.number().int().min(256).max(4096).optional(),
  height: z.number().int().min(256).max(4096).optional(),
}

export function generationTools(ctx: AgentToolContext): Record<string, Tool> {
  const imageService = new ImageGenService({
    db: ctx.db,
    storage: ctx.storage,
    config: ctx.imageGen,
    ...(ctx.events ? { events: ctx.events } : {}),
  })
  const videoService = new VideoGenService({ db: ctx.db, storage: ctx.storage, config: ctx.videoGen })

  return {
    list_image_providers: tool({
      description: '列出已配置的生图 provider 及其能力(模式/尺寸/参考图上限)',
      inputSchema: z.object({}),
      execute: async () => ({
        providers: [...ctx.imageGen.providers.values()].map((p) => ({ id: p.id, capabilities: p.capabilities })),
        defaultProvider: ctx.imageGen.defaultProvider ?? null,
      }),
    }),

    // 实体形象图只许走业务工具(生图 + 服务端自动回填字段);裸 create_image_job
    // 已被本工具取代——只生成文件不回填,会产生无人引用的孤儿资产。
    generate_character_image: tool({
      description:
        '为角色生成或重新生成形象图(slot=avatar)或定妆照/三视图(slot=styling)。' +
        '任务完成后服务端自动替换角色的对应图片字段并回收旧图,无需再调用任何回填/更新工具。' +
        'avatar 只使用当次画面提示词,不自动携带服化道;styling 以既有形象图为参考图,自动携带角色已保存的形象描述与服化道描述(image-to-image),需角色已有形象图。',
      inputSchema: z.object({
        characterId: z.string().min(1).max(100),
        slot: z.enum(['avatar', 'styling']),
        prompt: z.string().min(1).max(4000).describe('画面提示词;styling 可写构图/视角或临时造型补充,已保存的形象与服化道由系统自动携带'),
        provider: z.string().optional(),
        model: z.string().optional(),
        ...sizeInput,
      }),
      execute: async (input) => {
        const row = (
          await ctx.db
            .select({
              id: characters.id,
              avatarAssetId: characters.avatarAssetId,
              appearance: characters.appearance,
              stylingNote: characters.stylingNote,
            })
            .from(characters)
            .where(and(eq(characters.id, input.characterId), eq(characters.dramaId, ctx.dramaId)))
        )[0]
        if (!row) throw new Error(`character not found: ${input.characterId}(先用 list_characters 确认 id)`)
        const isAvatar = input.slot === 'avatar'
        if (!isAvatar && !row.avatarAssetId) {
          throw new Error(`character ${input.characterId} 还没有形象图,请先生成或设置 avatar 再生成定妆照`)
        }
        // 定妆照以形象图锚定容貌,并携带形象与服化道文本;形象图不拼接这些资料。
        const appearance = row.appearance?.trim()
        const stylingNote = row.stylingNote?.trim()
        const prompt = isAvatar
          ? input.prompt
          : [
              ...(appearance ? [`形象描述:${appearance}`] : []),
              ...(stylingNote ? [`服化道描述:${stylingNote}`] : []),
              input.prompt,
            ].join('\n')
        if (prompt.length > 4000) {
          throw new Error(`形象描述 + 服化道描述 + prompt 超过 4000 字上限(当前 ${prompt.length}),请精简 prompt 或角色资料`)
        }
        const job = await imageService.createJob(ctx.dramaId, {
          prompt,
          targetAssetType: isAvatar ? 'character_avatar' : 'character_styling',
          mode: isAvatar ? 'text_to_image' : 'image_to_image',
          ...(isAvatar ? {} : { referenceAssetIds: [row.avatarAssetId] }),
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.model ? { model: input.model } : {}),
          refId: isAvatar ? input.characterId : `${input.characterId}:styling`,
          binding: {
            entity: 'character',
            entityId: input.characterId,
            field: isAvatar ? 'avatarAssetId' : 'stylingAssetId',
          },
          size: { width: input.width ?? 1024, height: input.height ?? 1024 },
        })
        return {
          jobId: job.id,
          status: job.status,
          applied: job.status === 'succeeded',
          note: job.status === 'succeeded'
            ? '图片已生成并自动替换到角色字段'
            : '任务已提交,完成后服务端自动替换角色图片字段,无需再操作',
        }
      },
    }),

    generate_location_image: tool({
      description:
        '为场地生成或重新生成场景图。prompt 必须使用无人物空镜，完整展示场地空间，布局简洁清晰，避免人物遮挡与复杂陈设。' +
        '任务完成后服务端自动替换场地的 imageAssetId 并回收旧图,无需再调用任何回填/更新工具。',
      inputSchema: z.object({
        locationId: z.string().min(1).max(100),
        prompt: z.string().min(1).max(4000),
        provider: z.string().optional(),
        model: z.string().optional(),
        ...sizeInput,
      }),
      execute: async (input) => {
        const row = (
          await ctx.db
            .select({ id: locations.id })
            .from(locations)
            .where(and(eq(locations.id, input.locationId), eq(locations.dramaId, ctx.dramaId)))
        )[0]
        if (!row) throw new Error(`location not found: ${input.locationId}(先用 list_locations 确认 id)`)
        const job = await imageService.createJob(ctx.dramaId, {
          prompt: input.prompt,
          targetAssetType: 'location_image',
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.model ? { model: input.model } : {}),
          refId: input.locationId,
          binding: { entity: 'location', entityId: input.locationId, field: 'imageAssetId' },
          size: { width: input.width ?? 1024, height: input.height ?? 1024 },
        })
        return {
          jobId: job.id,
          status: job.status,
          applied: job.status === 'succeeded',
          note: job.status === 'succeeded'
            ? '图片已生成并自动替换到场地字段'
            : '任务已提交,完成后服务端自动替换场地图片字段,无需再操作',
        }
      },
    }),

    generate_prop_image: tool({
      description:
        '为道具生成或重新生成设定图。任务完成后服务端自动替换道具的 imageAssetId 并回收旧图,无需再调用任何回填/更新工具。',
      inputSchema: z.object({
        propId: z.string().min(1).max(100),
        prompt: z.string().min(1).max(4000),
        provider: z.string().optional(),
        model: z.string().optional(),
        ...sizeInput,
      }),
      execute: async (input) => {
        const row = (
          await ctx.db
            .select({ id: props.id })
            .from(props)
            .where(and(eq(props.id, input.propId), eq(props.dramaId, ctx.dramaId)))
        )[0]
        if (!row) throw new Error(`prop not found: ${input.propId}(先用 list_props 确认 id)`)
        const job = await imageService.createJob(ctx.dramaId, {
          prompt: input.prompt,
          targetAssetType: 'prop_image',
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.model ? { model: input.model } : {}),
          refId: input.propId,
          binding: { entity: 'prop', entityId: input.propId, field: 'imageAssetId' },
          size: { width: input.width ?? 1024, height: input.height ?? 1024 },
        })
        return {
          jobId: job.id,
          status: job.status,
          applied: job.status === 'succeeded',
          note: job.status === 'succeeded'
            ? '图片已生成并自动替换到道具字段'
            : '任务已提交,完成后服务端自动替换道具图片字段,无需再操作',
        }
      },
    }),

    // 分镜镜头图:参考图(场地 + 出场人物形象/定妆)由服务端按实体 id 解析,
    // 不是纯文本提交;参考说明写进 brief,让模型把参考图和名字对上号。
    generate_storyboard_image: tool({
      description:
        '为一个分镜镜头生成画面图:以场地堪景主图/多视角图/俯视布局图与出场人物形象/定妆照为参考(image_to_image),不是纯文本生成。' +
        'characterIds 取自镜头描述的 @人物 引用(get_shots_by_scene 回执的 mentions),locationId 取自场景绑定;' +
        'prompt 按剧情、场地和时间完整保留主要人物及背景人物，背景路人只写入画面描述、不加入 characterIds；明确无人的镜头不强行加人。' +
        '完成后自动回填该镜头的图片,无需再调用任何回填工具。',
      inputSchema: z.object({
        shotId: z.string().min(1).max(100),
        sceneId: z.string().min(1).max(100),
        prompt: z.string().min(1).max(4000).describe('画面描述:把镜头描述里的人物真名写全(mentions 是零宽引用,文本里可能缺主语)'),
        characterIds: z.array(z.string().min(1).max(100)).max(8).describe('出场人物 id,按 mentions 顺序'),
        locationId: z.string().min(1).max(100).optional(),
        provider: z.string().optional(),
        model: z.string().optional(),
        ...sizeInput,
      }),
      execute: async (input) => {
        const location = input.locationId
          ? ((
              await ctx.db
                .select()
                .from(locations)
                .where(and(eq(locations.id, input.locationId), eq(locations.dramaId, ctx.dramaId)))
            )[0] ?? null)
          : null
        if (input.locationId && !location) {
          throw new Error(`location not found: ${input.locationId}(先用 list_locations 确认 id)`)
        }
        const cast: (typeof characters.$inferSelect)[] = []
        for (const characterId of input.characterIds) {
          const row = (
            await ctx.db
              .select()
              .from(characters)
              .where(and(eq(characters.id, characterId), eq(characters.dramaId, ctx.dramaId)))
          )[0]
          if (!row) throw new Error(`character not found: ${characterId}(先用 list_characters 确认 id)`)
          cast.push(row)
        }
        // 参考收集与 web 同优先级:场地主图 → 多视角 → 俯视布局 → 各角色形象 → 定妆;超出 provider
        // 参考上限的按优先级截断(说明标签同步截断,保持同序)。
        const providerId = input.provider ?? ctx.imageGen.defaultProvider
        const maxRefs = providerId
          ? (ctx.imageGen.providers.get(providerId)?.capabilities.maxReferences ?? Number.POSITIVE_INFINITY)
          : Number.POSITIVE_INFINITY
        const referenceAssetIds: string[] = []
        const labels: string[] = []
        const push = (assetId: string | null, label: string) => {
          if (!assetId || referenceAssetIds.length >= maxRefs) return
          referenceAssetIds.push(assetId)
          labels.push(label)
        }
        if (location) push(location.imageAssetId, `场地「${location.name}」堪景图`)
        let hasMultiViewReference = false
        if (location) {
          const previousCount = referenceAssetIds.length
          push(location.multiViewAssetId, `场地「${location.name}」多视角图(空间结构与机位关系参考)`)
          hasMultiViewReference = referenceAssetIds.length > previousCount
        }
        if (location) push(location.topViewAssetId, `场地「${location.name}」俯视布局图(平面结构与动线参考)`)
        for (const character of cast) {
          push(character.avatarAssetId, `角色「${character.name}」形象图`)
          push(character.stylingAssetId, `角色「${character.name}」定妆照`)
        }
        const job = await imageService.createJob(ctx.dramaId, {
          prompt: input.prompt,
          targetAssetType: 'storyboard_shot',
          ...(referenceAssetIds.length > 0 ? { mode: 'image_to_image' as const, referenceAssetIds } : {}),
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.model ? { model: input.model } : {}),
          refId: input.shotId,
          binding: { entity: 'shot', entityId: input.shotId, sceneId: input.sceneId },
          brief: {
            ...(location ? { location: location.name } : {}),
            ...(cast.length > 0 ? { characters: cast.map((c) => c.name) } : {}),
            ...(labels.length > 0 ? { references: labels } : {}),
            ...(hasMultiViewReference
              ? { note: '场地多视角图仅作空间参考；输出一个单一镜头画面，不要生成多宫格或多视角拼图。' }
              : {}),
          },
          size: { width: input.width ?? 1920, height: input.height ?? 1080 },
        })
        return {
          jobId: job.id,
          status: job.status,
          applied: job.status === 'succeeded',
          note: job.status === 'succeeded'
            ? '画面已生成并回填到镜头'
            : '任务已提交,完成后自动回填镜头图片(打开分镜视图即可看到),无需再操作',
        }
      },
    }),

    list_video_providers: tool({
      description: '列出已配置的生视频 provider 及其能力',
      inputSchema: z.object({}),
      execute: async () => ({
        providers: [...ctx.videoGen.providers.values()].map((p) => ({ id: p.id, capabilities: p.capabilities })),
        defaultProvider: ctx.videoGen.defaultProvider ?? null,
      }),
    }),

    create_video_job: tool({
      description: '发起视频生成任务(异步 job)。以参考资产(如分镜图)为输入;refId 通常为 sceneId。',
      inputSchema: z.object({
        prompt: z.string().min(1).max(2500),
        provider: z.string().optional(),
        model: z.string().optional(),
        refId: z.string().max(100).optional(),
        /** 兼容旧调用:最多 2 个,按首帧/尾帧使用。 */
        referenceAssetIds: z.array(z.string()).max(4).optional(),
        /** 有序关键帧(优先于 referenceAssetIds)。 */
        keyframeAssetIds: z.array(z.string()).max(10).optional(),
        autoReferences: z.boolean().optional(),
        referenceImageAssetIds: z.array(z.string()).max(10).optional(),
        referenceVideoAssetIds: z.array(z.string()).max(10).optional(),
        referenceAudioAssetIds: z.array(z.string()).max(10).optional(),
        baseVideoAssetId: z.string().max(100).optional(),
        videoOperation: z.enum(['generate', 'edit', 'extend']).optional(),
        subjectIds: z.array(z.string()).max(7).optional(),
        voiceIds: z.array(z.string()).max(3).optional(),
        durationSeconds: z.number().min(1).max(60).optional(),
      }),
      execute: async (input) => {
        // VideoGenService body vocabulary (see videogen/service.ts): duration
        // is `durationSec`, and reference inputs are the first/last frame
        // asset ids (mode flips to image_to_video when frames are present).
        const frames = input.referenceAssetIds ?? []
        if (frames.length > 2) {
          throw new Error('referenceAssetIds supports at most 2 entries (first/last frame)')
        }
        const keyframes = input.keyframeAssetIds ?? []
        const job = await videoService.createJob(ctx.dramaId, {
          prompt: input.prompt,
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.model ? { model: input.model } : {}),
          ...(input.refId ? { sceneId: input.refId } : {}),
          ...(keyframes.length > 0 || frames.length > 0 ? { mode: 'image_to_video' } : {}),
          ...(keyframes.length > 0 ? { keyframeAssetIds: keyframes } : {}),
          ...(frames[0] ? { firstFrameAssetId: frames[0] } : {}),
          ...(frames[1] ? { lastFrameAssetId: frames[1] } : {}),
          ...(input.autoReferences !== undefined ? { autoReferences: input.autoReferences } : {}),
          ...(input.referenceImageAssetIds ? { referenceImageAssetIds: input.referenceImageAssetIds } : {}),
          ...(input.referenceVideoAssetIds ? { referenceVideoAssetIds: input.referenceVideoAssetIds } : {}),
          ...(input.referenceAudioAssetIds ? { referenceAudioAssetIds: input.referenceAudioAssetIds } : {}),
          ...(input.baseVideoAssetId ? { baseVideoAssetId: input.baseVideoAssetId } : {}),
          ...(input.videoOperation ? { videoOperation: input.videoOperation } : {}),
          ...(input.subjectIds ? { subjectIds: input.subjectIds } : {}),
          ...(input.voiceIds ? { voiceIds: input.voiceIds } : {}),
          ...(input.durationSeconds !== undefined ? { durationSec: input.durationSeconds } : {}),
        })
        return { jobId: job.id, status: job.status, assetIds: job.assetIds }
      },
    }),

    get_job_status: tool({
      description: '查询生图/生视频任务状态与结果资产(读时推进异步任务)',
      inputSchema: z.object({ kind: z.enum(['image', 'video']), jobId: z.string() }),
      execute: async ({ kind, jobId }) => {
        const job = kind === 'image'
          ? await imageService.getJob(ctx.dramaId, jobId)
          : await videoService.getJob(ctx.dramaId, jobId)
        if (!job) return { found: false }
        return { found: true, status: job.status, assetIds: job.assetIds, error: job.error }
      },
    }),
  }
}
