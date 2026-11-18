import { tool } from 'ai'
import type { Tool } from 'ai'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { characters, locations, props } from '../../db/schema.js'
import { ImageGenService } from '../../imagegen/service.js'
import { VideoGenService } from '../../videogen/service.js'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import {
  CHARACTER_PROFILE_LABELS,
  STORYBOARD_PROMPT_TEXT,
  composePromptLanguage,
} from '../../i18n/content-prompt.js'
import { readDefaultLook, readDefaultLooks } from '../../entities/looks.js'
import type { AgentToolContext } from './registry.js'


/** 各生成工具的双语 description(zh-CN 为迁移前原文,逐字保留)。 */
const DESCRIPTIONS = {
  list_image_providers: {
    'zh-CN': '列出已配置的生图 provider 及其能力(模式/尺寸/参考图上限)',
    en: 'List the configured image-generation providers and their capabilities (modes/sizes/reference limits).',
  },
  generate_character_image: {
    'zh-CN':
      '为角色生成或重新生成形象图(slot=avatar)或定妆照/三视图(slot=styling)。' +
      '任务完成后服务端自动替换角色的对应图片字段并回收旧图,无需再调用任何回填/更新工具。' +
      'avatar 只使用当次画面提示词,不自动携带服化道;styling 以既有形象图为参考图,自动携带角色已保存的形象描述与服化道描述(image-to-image),需角色已有形象图。',
    en:
      'Generate or regenerate a character portrait (slot=avatar) or a styling/three-view sheet (slot=styling). ' +
      'When the job finishes the server automatically replaces the corresponding character image field and reclaims the old image — no backfill/update tool calls needed. ' +
      'avatar uses only the given prompt and does not carry styling info; styling uses the existing portrait as the reference image and automatically carries the saved appearance and styling descriptions (image-to-image), so the character must already have a portrait.',
  },
  generate_location_image: {
    'zh-CN':
      '为场地生成或重新生成场景图。prompt 必须使用无角色空镜，完整展示场地空间，布局简洁清晰，避免角色遮挡与复杂陈设。' +
      '任务完成后服务端自动替换场地的 imageAssetId 并回收旧图,无需再调用任何回填/更新工具。',
    en:
      'Generate or regenerate a location image. The prompt must describe an empty scene with no people, fully showing the space with a clean, simple layout, avoiding figure occlusion and cluttered set dressing. ' +
      'When the job finishes the server automatically replaces the location imageAssetId and reclaims the old image — no backfill/update tool calls needed.',
  },
  generate_prop_image: {
    'zh-CN':
      '为道具生成或重新生成设定图。任务完成后服务端自动替换道具的 imageAssetId 并回收旧图,无需再调用任何回填/更新工具。',
    en:
      'Generate or regenerate a prop concept image. When the job finishes the server automatically replaces the prop imageAssetId and reclaims the old image — no backfill/update tool calls needed.',
  },
  generate_storyboard_image: {
    'zh-CN':
      '为一个分镜镜头生成画面图:以场地堪景主图/多视角图/俯视布局图与出场角色形象/定妆照为参考(image_to_image),不是纯文本生成。' +
      'characterIds 取自镜头描述的 @角色 引用(get_shots_by_scene 回执的 mentions),locationId 取自场景绑定;' +
      'prompt 按剧情、场地和时间完整保留主要角色及背景角色，背景路人只写入画面描述、不加入 characterIds；明确无人的镜头不强行加人。' +
      '完成后自动回填该镜头的图片,无需再调用任何回填工具。',
    en:
      'Generate the frame image for a storyboard shot: it runs image_to_image against the location scouting image/multi-view/top-view layout and the cast portraits/styling sheets as references, not pure text-to-image. ' +
      'Take characterIds from the @character mentions in the shot description (the mentions field of get_shots_by_scene output) and locationId from the scene binding; ' +
      'keep main and background characters in the prompt per the plot, location, and time of day — background passers-by go only into the prompt text, never into characterIds, and do not force people into shots that are explicitly empty. ' +
      'The shot image is backfilled automatically when done — no further tool calls needed.',
  },
  list_video_providers: {
    'zh-CN': '列出已配置的生视频 provider 及其能力',
    en: 'List the configured video-generation providers and their capabilities.',
  },
  create_video_job: {
    'zh-CN': '发起视频生成任务(异步 job)。以参考资产(如分镜图)为输入;refId 通常为 sceneId。',
    en: 'Start a video-generation job (async). Takes reference assets (e.g. storyboard images) as input; refId is usually the sceneId.',
  },
  get_job_status: {
    'zh-CN': '查询生图/生视频任务状态与结果资产(读时推进异步任务)',
    en: 'Query an image/video job status and its result assets (reading also advances the async task).',
  },
} satisfies Record<string, LocalizedText>

const desc = (name: keyof typeof DESCRIPTIONS, locale: AgentLocale) => pick(DESCRIPTIONS[name], locale)


const sizeInput = {
  width: z.number().int().min(256).max(4096).optional(),
  height: z.number().int().min(256).max(4096).optional(),
}

export function generationTools(ctx: AgentToolContext): Record<string, Tool> {
  const locale = ctx.locale
  const contentLanguage = ctx.contentLanguage
  const promptLanguage = composePromptLanguage(contentLanguage)
  const storyboardText = STORYBOARD_PROMPT_TEXT[promptLanguage]
  // 抛回给模型的校验/状态文案(双语;zh-CN 为迁移前原文,逐字保留)。
  const msg = {
    characterNotFound: (id: string) =>
      locale !== 'zh-CN'
        ? `character not found: ${id} (confirm the id with list_characters)`
        : `character not found: ${id}(先用 list_characters 确认 id)`,
    locationNotFound: (id: string) =>
      locale !== 'zh-CN'
        ? `location not found: ${id} (confirm the id with list_locations)`
        : `location not found: ${id}(先用 list_locations 确认 id)`,
    propNotFound: (id: string) =>
      locale !== 'zh-CN'
        ? `prop not found: ${id} (confirm the id with list_props)`
        : `prop not found: ${id}(先用 list_props 确认 id)`,
    stylingNeedsAvatar: (id: string) =>
      locale !== 'zh-CN'
        ? `character ${id} has no portrait yet; generate or set an avatar before creating a styling sheet`
        : `character ${id} 还没有形象图,请先生成或设置 avatar 再生成定妆照`,
    promptTooLong: (length: number) =>
      locale !== 'zh-CN'
        ? `appearance + look.stylingNote + prompt exceeds the 4000-character limit (currently ${length}); shorten the prompt or the character profile`
        : `形象描述 + 服化道描述 + prompt 超过 4000 字上限(当前 ${length}),请精简 prompt 或角色资料`,
    imageApplied: pick({
      'zh-CN': '图片已生成并自动替换到角色字段',
      en: 'Image generated and automatically applied to the character field.',
    }, locale),
    imageQueued: pick({
      'zh-CN': '任务已提交,完成后服务端自动替换角色图片字段,无需再操作',
      en: 'Job submitted; the server applies it to the character image field when done — no further action needed.',
    }, locale),
    locationApplied: pick({
      'zh-CN': '图片已生成并自动替换到场地字段',
      en: 'Image generated and automatically applied to the location field.',
    }, locale),
    locationQueued: pick({
      'zh-CN': '任务已提交,完成后服务端自动替换场地图片字段,无需再操作',
      en: 'Job submitted; the server applies it to the location image field when done — no further action needed.',
    }, locale),
    propApplied: pick({
      'zh-CN': '图片已生成并自动替换到道具字段',
      en: 'Image generated and automatically applied to the prop field.',
    }, locale),
    propQueued: pick({
      'zh-CN': '任务已提交,完成后服务端自动替换道具图片字段,无需再操作',
      en: 'Job submitted; the server applies it to the prop image field when done — no further action needed.',
    }, locale),
    shotApplied: pick({
      'zh-CN': '画面已生成并回填到镜头',
      en: 'Frame generated and backfilled into the shot.',
    }, locale),
    shotQueued: pick({
      'zh-CN': '任务已提交,完成后自动回填镜头图片(打开分镜视图即可看到),无需再操作',
      en: 'Job submitted; the shot image is backfilled automatically when done (visible in the storyboard view) — no further action needed.',
    }, locale),
  }
  const imageService = new ImageGenService({
    db: ctx.db,
    storage: ctx.storage,
    config: ctx.imageGen,
    ...(ctx.events ? { events: ctx.events } : {}),
  })
  const videoService = new VideoGenService({ db: ctx.db, storage: ctx.storage, config: ctx.videoGen })

  return {
    list_image_providers: tool({
      description: desc('list_image_providers', locale),
      inputSchema: z.object({}),
      execute: async () => ({
        providers: [...ctx.imageGen.providers.values()].map((p) => ({ id: p.id, capabilities: p.capabilities })),
        defaultProvider: ctx.imageGen.defaultProvider ?? null,
      }),
    }),

    // 实体形象图只许走业务工具(生图 + 服务端自动回填字段);裸 create_image_job
    // 已被本工具取代——只生成文件不回填,会产生无人引用的孤儿资产。
    generate_character_image: tool({
      description: desc('generate_character_image', locale),
      inputSchema: z.object({
        characterId: z.string().min(1).max(100),
        slot: z.enum(['avatar', 'styling']),
        prompt: z.string().min(1).max(4000).describe(pick({
          'zh-CN': '画面提示词;styling 可写构图/视角或临时造型补充,已保存的形象与服化道由系统自动携带',
          en: 'Visual prompt; for styling you may add composition/viewpoint or temporary styling notes — the saved appearance and styling descriptions are carried automatically.',
        }, locale)),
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
            })
            .from(characters)
            .where(and(eq(characters.id, input.characterId), eq(characters.dramaId, ctx.dramaId)))
        )[0]
        if (!row) throw new Error(msg.characterNotFound(input.characterId))
        const isAvatar = input.slot === 'avatar'
        if (!isAvatar && !row.avatarAssetId) {
          throw new Error(msg.stylingNeedsAvatar(input.characterId))
        }
        // 定妆照以形象图锚定容貌,并携带形象与服化道文本;形象图不拼接这些资料。
        const appearance = row.appearance?.trim()
        const look = isAvatar ? undefined : await readDefaultLook(ctx.db, ctx.dramaId, input.characterId)
        const stylingNote = look?.stylingNote?.trim()
        const prompt = isAvatar
          ? input.prompt
          : [
              ...(appearance ? [`${CHARACTER_PROFILE_LABELS[promptLanguage].appearance}:${appearance}`] : []),
              ...(stylingNote ? [`${CHARACTER_PROFILE_LABELS[promptLanguage].styling}:${stylingNote}`] : []),
              input.prompt,
            ].join('\n')
        if (prompt.length > 4000) {
          throw new Error(msg.promptTooLong(prompt.length))
        }
        const job = await imageService.createJob(ctx.dramaId, {
          prompt,
          ...(contentLanguage ? { contentLanguage } : {}),
          targetAssetType: isAvatar ? 'character_avatar' : 'character_styling',
          mode: isAvatar ? 'text_to_image' : 'image_to_image',
          ...(isAvatar ? {} : { referenceAssetIds: [row.avatarAssetId] }),
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.model ? { model: input.model } : {}),
          refId: isAvatar ? input.characterId : `${input.characterId}:styling`,
          binding: {
            entity: 'character',
            entityId: input.characterId,
            ...(isAvatar
              ? { field: 'avatarAssetId' as const }
              : { field: 'lookAsset' as const, lookAssetRole: 'reference' as const }),
          },
          size: { width: input.width ?? 1024, height: input.height ?? 1024 },
        })
        return {
          jobId: job.id,
          status: job.status,
          applied: job.status === 'succeeded',
          note: job.status === 'succeeded' ? msg.imageApplied : msg.imageQueued,
        }
      },
    }),

    generate_location_image: tool({
      description: desc('generate_location_image', locale),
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
        if (!row) throw new Error(msg.locationNotFound(input.locationId))
        const job = await imageService.createJob(ctx.dramaId, {
          prompt: input.prompt,
          ...(contentLanguage ? { contentLanguage } : {}),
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
          note: job.status === 'succeeded' ? msg.locationApplied : msg.locationQueued,
        }
      },
    }),

    generate_prop_image: tool({
      description: desc('generate_prop_image', locale),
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
        if (!row) throw new Error(msg.propNotFound(input.propId))
        const job = await imageService.createJob(ctx.dramaId, {
          prompt: input.prompt,
          ...(contentLanguage ? { contentLanguage } : {}),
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
          note: job.status === 'succeeded' ? msg.propApplied : msg.propQueued,
        }
      },
    }),

    // 分镜镜头图:参考图(场地 + 出场角色形象/定妆)由服务端按实体 id 解析,
    // 不是纯文本提交;参考说明写进 brief,让模型把参考图和名字对上号。
    generate_storyboard_image: tool({
      description: desc('generate_storyboard_image', locale),
      inputSchema: z.object({
        shotId: z.string().min(1).max(100),
        sceneId: z.string().min(1).max(100),
        prompt: z.string().min(1).max(4000).describe(pick({
          'zh-CN': '画面描述:把镜头描述里的角色真名写全(mentions 是零宽引用,文本里可能缺主语)',
          en: 'Visual description: write out the full real names of the people mentioned (mentions are zero-width references, so the text may lack subjects).',
        }, locale)),
        characterIds: z.array(z.string().min(1).max(100)).max(8).describe(pick({
          'zh-CN': '出场角色 id,按 mentions 顺序',
          en: 'Ids of the appearing characters, in mentions order.',
        }, locale)),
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
          throw new Error(msg.locationNotFound(input.locationId))
        }
        const cast: (typeof characters.$inferSelect)[] = []
        for (const characterId of input.characterIds) {
          const row = (
            await ctx.db
              .select()
              .from(characters)
              .where(and(eq(characters.id, characterId), eq(characters.dramaId, ctx.dramaId)))
          )[0]
          if (!row) throw new Error(msg.characterNotFound(characterId))
          cast.push(row)
        }
        const defaultLooks = await readDefaultLooks(ctx.db, ctx.dramaId, input.characterIds)
        // 参考收集与 web 同优先级:场地主图 → 多视角 → 俯视布局 → 各角色形象 → 定妆;超出 provider
        // 参考上限的按优先级截断(说明标签同步截断,保持同序)。
        const providerId = input.provider ?? ctx.imageGen.defaultProvider
        const maxRefs = providerId
          ? (ctx.imageGen.providers.get(providerId)?.capabilities.maxReferences ?? Number.POSITIVE_INFINITY)
          : Number.POSITIVE_INFINITY
        const referenceAssetIds: string[] = []
        const labels: string[] = []
        const push = (assetId: string | null | undefined, label: string) => {
          if (!assetId || referenceAssetIds.length >= maxRefs) return
          referenceAssetIds.push(assetId)
          labels.push(label)
        }
        if (location) push(location.imageAssetId, storyboardText.location(location.name))
        let hasMultiViewReference = false
        if (location) {
          const previousCount = referenceAssetIds.length
          push(location.multiViewAssetId, storyboardText.multiView(location.name))
          hasMultiViewReference = referenceAssetIds.length > previousCount
        }
        if (location) push(location.topViewAssetId, storyboardText.topView(location.name))
        for (const character of cast) {
          push(character.avatarAssetId, storyboardText.avatar(character.name))
          push(
            defaultLooks.get(character.id)?.assets.find((asset) => asset.role === 'reference')?.assetId,
            storyboardText.styling(character.name),
          )
        }
        const job = await imageService.createJob(ctx.dramaId, {
          prompt: input.prompt,
          ...(contentLanguage ? { contentLanguage } : {}),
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
              ? { note: storyboardText.multiViewNote }
              : {}),
          },
          size: { width: input.width ?? 1920, height: input.height ?? 1080 },
        })
        return {
          jobId: job.id,
          status: job.status,
          applied: job.status === 'succeeded',
          note: job.status === 'succeeded' ? msg.shotApplied : msg.shotQueued,
        }
      },
    }),

    list_video_providers: tool({
      description: desc('list_video_providers', locale),
      inputSchema: z.object({}),
      execute: async () => ({
        providers: [...ctx.videoGen.providers.values()].map((p) => ({ id: p.id, capabilities: p.capabilities })),
        defaultProvider: ctx.videoGen.defaultProvider ?? null,
      }),
    }),

    create_video_job: tool({
      description: desc('create_video_job', locale),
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
          ...(contentLanguage ? { contentLanguage } : {}),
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
      description: desc('get_job_status', locale),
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
