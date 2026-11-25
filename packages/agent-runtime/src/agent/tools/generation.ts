import { tool } from 'ai'
import type { Tool } from 'ai'
import { characterLookImageKinds, replaceEntityImageCommand, setImageKinds } from '@dreamloom/script-core'
import { z } from 'zod'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import {
  STORYBOARD_PROMPT_TEXT,
  composePromptLanguage,
} from '../../i18n/content-prompt.js'
import type { AgentToolContext } from './registry.js'
import { apiValue } from './api.js'


/** 各生成工具的双语 description(zh-CN 为迁移前原文,逐字保留)。 */
const DESCRIPTIONS = {
  list_image_providers: {
    'zh-CN': '列出已配置的生图 provider 及其能力(模式/尺寸/参考图上限)',
    en: 'List the configured image-generation providers and their capabilities (modes/sizes/reference limits).',
  },
  generate_character_image: {
    'zh-CN':
      '为角色生成或重新生成图片。avatar 生成形象图，须提供 prompt。' +
      'styling 生成单人正面全身定妆照，需已有形象图；用户要求服化道图片时默认用 styling。' +
      'three_view 仅用于明确要求三视图时，需已有定妆照。' +
      '定妆照和三视图由服务端使用已保存的角色资料构图，完成后自动回填各自的图片位置。',
    en:
      'Generate or regenerate an image for a character. Use avatar with a prompt for a portrait. ' +
      'Use styling for a single front-facing full-body costume reference; it requires a portrait and is the default for wardrobe or makeup images. ' +
      'Use three_view for an explicit three-view request; it requires an existing front costume reference. ' +
      'The server uses the saved character profile to compose each look image and automatically writes the result to its designated slot.',
  },
  generate_set_image: {
    'zh-CN':
      '生成布景图片。scout（默认）生成单张堪景主图，构图为无角色空镜、布局简洁清晰；重生成主图会清除旧派生图。' +
      'top_view 从主图生成俯视布局图；multi_view 从主图与俯视布局图生成多视角图。若需先生成参考图，等任务成功并回填再提交下一步。服务端自动构图及回填对应位置。',
    en:
      'Generate a set image. The default scout slot creates one wide, unoccupied scout image and clears older derived images when it replaces the main image. ' +
      'top_view derives an overhead layout from the scout; multi_view derives a sheet from both images. Wait for prerequisite jobs to finish and apply before submitting the next one. The server composes and applies each image.',
  },
  generate_prop_image: {
    'zh-CN':
      '按已保存的道具资料生成单件道具设定图。服务端固定使用单视角和纯色背景，完成后自动回填。',
    en:
      'Generate a single-view concept image of one prop on a solid background. The server uses the saved prop profile and applies the result.',
  },
  replace_entity_image: {
    'zh-CN': '将当前剧目的已有图片资产设为指定实体图片。用 list_assets 确认 assetId，再选择形象图、定妆照、三视图、布景主图/俯视图/多视角图或道具设定图的位置。此操作直接替换图片。替换定妆照或布景母图时按上传规则清理对应派生图。',
    en: 'Apply an existing image asset from the current drama to the specified character, set, or prop slot. Resolve assetId with list_assets. Replacement is immediate. Replacing a costume reference or a set source image follows the upload rules for clearing derived images.',
  },
  generate_storyboard_image: {
    'zh-CN':
      '为一个分镜镜头生成画面图:以布景堪景主图/多视角图/俯视布局图与出场角色形象/定妆照为参考(image_to_image),不是纯文本生成。' +
      'characterIds 取自镜头描述的 @角色 引用(get_shots_by_scene 回执的 mentions),setId 取自场景绑定;' +
      'prompt 按剧情、布景和时间完整保留主要角色及背景角色，背景路人只写入画面描述、不加入 characterIds；明确无人的镜头不强行加人。' +
      '完成后自动回填该镜头的图片,无需再调用任何回填工具。',
    en:
      'Generate the frame image for a storyboard shot: it runs image_to_image against the set scouting image/multi-view/top-view layout and the cast portraits/styling sheets as references, not pure text-to-image. ' +
      'Take characterIds from the @character mentions in the shot description (the mentions field of get_shots_by_scene output) and setId from the scene binding; ' +
      'keep main and background characters in the prompt per the plot, set, and time of day — background passers-by go only into the prompt text, never into characterIds, and do not force people into shots that are explicitly empty. ' +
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
  const api = ctx.agentApi
  const contentLanguage = ctx.contentLanguage
  const promptLanguage = composePromptLanguage(contentLanguage)
  const storyboardText = STORYBOARD_PROMPT_TEXT[promptLanguage]
  // 抛回给模型的校验/状态文案(双语;zh-CN 为迁移前原文,逐字保留)。
  const msg = {
    characterNotFound: (id: string) =>
      locale !== 'zh-CN'
        ? `character not found: ${id} (confirm the id with list_characters)`
        : `character not found: ${id}(先用 list_characters 确认 id)`,
    setNotFound: (id: string) =>
      locale !== 'zh-CN'
        ? `set not found: ${id} (confirm the id with list_sets)`
        : `set not found: ${id}(先用 list_sets 确认 id)`,
    stylingNeedsAvatar: (id: string) =>
      locale !== 'zh-CN'
        ? `character ${id} has no portrait yet; generate or set an avatar before creating a styling sheet`
        : `character ${id} 还没有形象图,请先生成或设置 avatar 再生成定妆照`,
    threeViewNeedsStyling: (id: string) =>
      locale !== 'zh-CN'
        ? `character ${id} needs a front costume reference before generating a three-view sheet`
        : `角色 ${id} 需要先有正面定妆照，才能生成三视图`,
    imageApplied: pick({
      'zh-CN': '图片已生成并自动替换到角色字段',
      en: 'Image generated and automatically applied to the character field.',
    }, locale),
    imageQueued: pick({
      'zh-CN': '任务已提交,完成后服务端自动替换角色图片字段,无需再操作',
      en: 'Job submitted; the server applies it to the character image field when done — no further action needed.',
    }, locale),
    setApplied: pick({
      'zh-CN': '图片已生成并自动替换到布景字段',
      en: 'Image generated and automatically applied to the set field.',
    }, locale),
    setQueued: pick({
      'zh-CN': '任务已提交,完成后服务端自动替换布景图片字段,无需再操作',
      en: 'Job submitted; the server applies it to the set image field when done — no further action needed.',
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
  return {
    list_image_providers: tool({
      description: desc('list_image_providers', locale),
      inputSchema: z.object({}),
      execute: async () => apiValue(await api.listImageProviders(), locale),
    }),

    // 实体形象图只许走业务工具(生图 + 服务端自动回填字段);裸 create_image_job
    // 已被本工具取代——只生成文件不回填,会产生无人引用的孤儿资产。
    generate_character_image: tool({
      description: desc('generate_character_image', locale),
      inputSchema: z.object({
        characterId: z.string().min(1).max(100),
        slot: z.enum(['avatar', ...characterLookImageKinds]),
        prompt: z.string().min(1).max(4000).optional().describe(pick({
          'zh-CN': '仅 avatar 使用的形象图提示词',
          en: 'Portrait prompt for avatar only.',
        }, locale)),
        provider: z.string().optional(),
        model: z.string().optional(),
        width: sizeInput.width.describe(pick({ 'zh-CN': '仅 avatar 使用的宽度', en: 'Width for avatar only.' }, locale)),
        height: sizeInput.height.describe(pick({ 'zh-CN': '仅 avatar 使用的高度', en: 'Height for avatar only.' }, locale)),
      }),
      execute: async (input) => {
        const options = {
          ...(contentLanguage ? { contentLanguage } : {}),
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.model ? { model: input.model } : {}),
        }
        let result
        if (input.slot === 'avatar') {
          if (!input.prompt) {
            throw new Error(pick({ 'zh-CN': '生成形象图需要 prompt', en: 'A portrait requires a prompt.' }, locale))
          }
          const character = apiValue(await api.listCharacters(), locale).find(({ id }) => id === input.characterId)
          if (!character) throw new Error(msg.characterNotFound(input.characterId))
          result = await api.createImageJob({
            ...options,
            prompt: input.prompt,
            targetAssetType: 'character_avatar',
            mode: 'text_to_image',
            refId: input.characterId,
            binding: { entity: 'character', entityId: input.characterId, field: 'avatarAssetId' },
            size: { width: input.width ?? 1024, height: input.height ?? 1024 },
          })
        } else {
          result = await api.createCharacterLookJob({ ...options, characterId: input.characterId, kind: input.slot })
          if (!result.ok && result.code === 'REFERENCE_REQUIRED') {
            throw new Error(input.slot === 'three_view'
              ? msg.threeViewNeedsStyling(input.characterId)
              : msg.stylingNeedsAvatar(input.characterId))
          }
        }
        const job = apiValue(result, locale)
        return {
          jobId: job.id,
          status: job.status,
          applied: job.status === 'succeeded',
          note: job.status === 'succeeded' ? msg.imageApplied : msg.imageQueued,
        }
      },
    }),

    generate_set_image: tool({
      description: desc('generate_set_image', locale),
      inputSchema: z.object({
        setId: z.string().min(1).max(100),
        slot: z.enum(setImageKinds).optional(),
        prompt: z.string().max(4000).optional().describe(pick({
          'zh-CN': '兼容旧调用。构图由服务端按 slot 决定。',
          en: 'Legacy input. The server composes the image from the selected slot.',
        }, locale)),
        provider: z.string().optional(),
        model: z.string().optional(),
        ...sizeInput,
      }),
      execute: async (input) => {
        const job = apiValue(await api.createEntityImageJob({
          entityId: input.setId,
          kind: input.slot ?? 'scout',
          contentLanguage,
          provider: input.provider,
          model: input.model,
          width: input.width,
          height: input.height,
        }), locale)
        return {
          jobId: job.id,
          status: job.status,
          applied: job.status === 'succeeded',
          note: job.status === 'succeeded' ? msg.setApplied : msg.setQueued,
        }
      },
    }),

    generate_prop_image: tool({
      description: desc('generate_prop_image', locale),
      inputSchema: z.object({
        propId: z.string().min(1).max(100),
        prompt: z.string().max(4000).optional().describe(pick({
          'zh-CN': '兼容旧调用。构图及道具资料由服务端提供。',
          en: 'Legacy input. The server composes the image from the saved prop profile.',
        }, locale)),
        provider: z.string().optional(),
        model: z.string().optional(),
        ...sizeInput,
      }),
      execute: async (input) => {
        const job = apiValue(await api.createEntityImageJob({
          entityId: input.propId,
          kind: 'prop',
          contentLanguage,
          provider: input.provider,
          model: input.model,
          width: input.width,
          height: input.height,
        }), locale)
        return {
          jobId: job.id,
          status: job.status,
          applied: job.status === 'succeeded',
          note: job.status === 'succeeded' ? msg.propApplied : msg.propQueued,
        }
      },
    }),

    replace_entity_image: tool({
      description: desc('replace_entity_image', locale),
      inputSchema: replaceEntityImageCommand,
      execute: async (input) => apiValue(await api.replaceEntityImage(input), locale),
    }),

    // 分镜镜头图:参考图(布景 + 出场角色形象/定妆)由服务端按实体 id 解析,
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
        setId: z.string().min(1).max(100).optional(),
        provider: z.string().optional(),
        model: z.string().optional(),
        ...sizeInput,
      }),
      execute: async (input) => {
        const set = input.setId
          ? apiValue(await api.listSets(), locale).find(({ id }) => id === input.setId)
          : undefined
        if (input.setId && !set) {
          throw new Error(msg.setNotFound(input.setId))
        }
        const characters = input.characterIds.length > 0 ? apiValue(await api.listCharacters(), locale) : []
        const cast = input.characterIds.map((characterId) => {
          const character = characters.find(({ id }) => id === characterId)
          if (!character) throw new Error(msg.characterNotFound(characterId))
          return character
        })
        // 参考收集与 web 同优先级:布景主图 → 多视角 → 俯视布局 → 各角色形象 → 定妆;超出 provider
        // 参考上限的按优先级截断(说明标签同步截断,保持同序)。
        const catalog = apiValue(await api.listImageProviders(), locale)
        const providerId = input.provider ?? catalog.defaultProvider
        const maxRefs = catalog.providers.find(({ id }) => id === providerId)?.capabilities.maxReferences
          ?? Number.POSITIVE_INFINITY
        const referenceAssetIds: string[] = []
        const labels: string[] = []
        const push = (assetId: string | null | undefined, label: string) => {
          if (!assetId || referenceAssetIds.length >= maxRefs) return
          referenceAssetIds.push(assetId)
          labels.push(label)
        }
        if (set) push(set.imageAssetId, storyboardText.set(set.name))
        let hasMultiViewReference = false
        if (set) {
          const previousCount = referenceAssetIds.length
          push(set.multiViewAssetId, storyboardText.multiView(set.name))
          hasMultiViewReference = referenceAssetIds.length > previousCount
        }
        if (set) push(set.topViewAssetId, storyboardText.topView(set.name))
        for (const character of cast) {
          push(character.avatarAssetId, storyboardText.avatar(character.name))
          push(
            character.look?.assets.find((asset) => asset.role === 'reference')?.assetId,
            storyboardText.styling(character.name),
          )
        }
        const job = apiValue(await api.createImageJob({
          prompt: input.prompt,
          ...(contentLanguage ? { contentLanguage } : {}),
          targetAssetType: 'storyboard_shot',
          ...(referenceAssetIds.length > 0 ? { mode: 'image_to_image' as const, referenceAssetIds } : {}),
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.model ? { model: input.model } : {}),
          refId: input.shotId,
          binding: { entity: 'shot', entityId: input.shotId, sceneId: input.sceneId },
          brief: {
            ...(set ? { set: set.name } : {}),
            ...(cast.length > 0 ? { characters: cast.map((c) => c.name) } : {}),
            ...(labels.length > 0 ? { references: labels } : {}),
            ...(hasMultiViewReference
              ? { note: storyboardText.multiViewNote }
              : {}),
          },
          size: { width: input.width ?? 1920, height: input.height ?? 1080 },
        }), locale)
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
      execute: async () => {
        const { providers, defaultProvider } = apiValue(await api.listVideoProviders(), locale)
        return { providers: providers.map(({ id, capabilities }) => ({ id, capabilities })), defaultProvider }
      },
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
        const job = apiValue(await api.createVideoJob({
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
        }), locale)
        return { jobId: job.id, status: job.status, assetIds: job.assetIds }
      },
    }),

    get_job_status: tool({
      description: desc('get_job_status', locale),
      inputSchema: z.object({ kind: z.enum(['image', 'video']), jobId: z.string() }),
      execute: async ({ kind, jobId }) => {
        if (jobId === '') return { found: false }
        const result = kind === 'image' ? await api.getImageJob(jobId) : await api.getVideoJob(jobId)
        if (!result.ok && result.status === 404 && result.code === 'JOB_NOT_FOUND') return { found: false }
        const job = apiValue(result, locale)
        return { found: true, status: job.status, assetIds: job.assetIds, error: job.error }
      },
    }),
  }
}
