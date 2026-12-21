import { tool } from 'ai'
import type { Tool } from 'ai'
import {
  characterLookImageKinds,
  collectStoryboardReferences,
  composeCharacterAvatarPrompt,
  imageGenerationDescriptionMaxLength,
  replaceEntityImageCommand,
  setImageKinds,
} from '@dreamloom/script-core'
import { z } from 'zod'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import type { ProductionShotImagePreparation } from '../production-shot-image.js'
import type { AgentToolContext } from './registry.js'
import { apiValue } from './api.js'

const MAX_STORYBOARD_REFERENCES = 16

/** 各生成工具的双语 description(zh-CN 为迁移前原文,逐字保留)。 */
const DESCRIPTIONS = {
  list_image_providers: {
    'zh-CN': '列出已配置的生图 provider 及其能力(模式/尺寸/参考图上限)',
    en: 'List the configured image-generation providers and their capabilities (modes/sizes/reference limits).',
  },
  generate_character_image: {
    'zh-CN':
      '为角色生成或重新生成图片。avatar 只用已保存的形象描述生成形象图，不读取服化道描述，也不要传 prompt。' +
      '生成定妆照用 three_view。以已有形象图和已保存的服化道描述生成一张包含正面、侧面、背面的定妆照，完成后自动回填。' +
      'styling 是 three_view 的兼容别名。',
    en:
      'Generate or regenerate an image for a character. Avatar uses only the saved appearance description, never the costume and styling note; do not pass a prompt. ' +
      'Use three_view for the character styling photo. The server uses the existing portrait and saved styling notes to generate and apply an image with front, side, and back views in one job. ' +
      'The legacy styling slot is an alias for three_view.',
  },
  generate_set_image: {
    'zh-CN':
      '生成布景图片。scout（默认）生成单张堪景主图，构图为无角色空镜、布局简洁清晰；重生成主图会清除旧派生图。' +
      'top_view 从主图生成俯视布局图；multi_view 从主图与俯视布局图生成多视角图。' +
      '用户只要求制作布景且未说明先图后 3D 还是先 3D 后图时，先询问采用哪一种流程，不要直接提交。' +
      '先 3D 后图时，先按 camera-studio-production 搭建场景，再把导出的场景静帧或指定参考图传入 referenceAssetIds。' +
      '若需先生成参考图，等任务成功并回填再提交下一步。服务端自动构图及回填对应位置。',
    en:
      'Generate a set image. The default scout slot creates one wide, unoccupied scout image and clears older derived images when it replaces the main image. ' +
      'top_view derives an overhead layout from the scout; multi_view derives a sheet from both images. ' +
      'When the user only asks to make a set and has not chosen image first then 3D or 3D first then image, ask which workflow to use before submitting anything. ' +
      'For 3D first then image, build the scene with camera-studio-production and pass the exported scene still or another designated reference in referenceAssetIds. ' +
      'Wait for prerequisite jobs to finish and apply before submitting the next one. The server composes and applies each image.',
  },
  generate_prop_image: {
    'zh-CN':
      '按已保存的道具资料生成单件道具设定图。服务端固定使用单视角和纯色背景，完成后自动回填。',
    en:
      'Generate a single-view concept image of one prop on a solid background. The server uses the saved prop profile and applies the result.',
  },
  replace_entity_image: {
    'zh-CN': '将当前剧目的已有图片资产设为指定实体图片。用 list_assets 确认 assetId，再选择形象图、定妆照（character_three_view）、布景主图/俯视图/多视角图或道具设定图的位置。character_styling 仅用于兼容旧版单人定妆照。此操作直接替换图片。替换布景母图时按上传规则清理对应派生图。',
    en: 'Apply an existing image asset from the current drama to the specified character, set, or prop slot. Resolve assetId with list_assets. Use `character_three_view` for the current styling photo. `character_styling` is only for the legacy single-view styling photo. Replacement is immediate. Replacing a set source image follows the upload rules for clearing derived images.',
  },
  generate_storyboard_image: {
    'zh-CN':
      '为指定分镜镜头生成一张画面并自动回填。用户提供图片作参考时，把消息里的附件 ID（或用 list_session_attachments 查询）传入 attachmentReferences。' +
      '需要保持画面连续性时，主动选上一镜或素材库里的相关图片，在 assetReferences 传入图片资产 ID。剧本分镜取 assetId，制片分镜取 openingImageAssetId。刚生成的上一镜可从成功的 get_job_status 取 assetIds。素材库用 list_assets 查询。' +
      '每张选中的图注明参考用途，如构图、角色外观或光线。选中的图优先，剩余名额自动补充布景主图、多视角、俯视布局及出场角色形象和定妆照。' +
      '已绑定的 stageReferenceAssetId 自动参与生图。让截图确定机位、构图、位置、姿态和遮挡，prompt 聚焦人偶对应角色、表情、造型、材质和光线。只在用户明确要求改变空间关系时描述具体变化。' +
      'characterIds 取自镜头描述的 @角色 引用(get_shots_by_scene 回执的 mentions),setId 取自场景绑定;' +
      'prompt 按剧情、布景和时间完整保留主要角色及背景角色，背景路人只写入画面描述、不加入 characterIds；明确无人的镜头不强行加人。' +
      '制片分镜传入 pshot_ ID，从 get_production_rolls_by_scene 回执取角色。已有图片时会返回 confirmation_required。先询问用户，得到明确同意后以相同参数重试，把回执的 imageRevision 作为 confirmedImageRevision 传入。' +
      '完成后自动回填该镜头的图片,无需再调用任何回填工具。',
    en:
      'Generate one image for the target storyboard card and automatically apply it. When the user supplies a reference image, pass its attachment ID from the message or list_session_attachments in attachmentReferences. ' +
      'When helpful for continuity, select images from the preceding shot or project library and pass their IDs in assetReferences. Use assetId for screenplay shots, openingImageAssetId for production shots, assetIds from a successful get_job_status for a just-generated shot, or list_assets for the library. ' +
      'Specify what to borrow from each selected image, such as composition, appearance, or lighting. Selected images take priority; remaining slots use automatic set and cast references. ' +
      'A bound stageReferenceAssetId is included automatically. Follow that still for camera, framing, placement, pose and occlusion. Use the prompt to identify stand-ins and add expressions, styling, materials and lighting. Describe changes to spatial relationships only when explicitly requested. ' +
      'Take characterIds from the @character mentions in the shot description (the mentions field of get_shots_by_scene output) and setId from the scene binding; ' +
      'keep main and background characters in the prompt per the plot, set, and time of day — background passers-by go only into the prompt text, never into characterIds, and do not force people into shots that are explicitly empty. ' +
      'For a production shot, pass a pshot_ ID and use the cast from get_production_rolls_by_scene. If an image is already configured, the tool returns confirmation_required. Ask the user and wait for explicit approval, then retry with the same inputs and pass the returned imageRevision as confirmedImageRevision. ' +
      'The shot image is backfilled automatically when done — no further tool calls needed.',
  },
  list_video_providers: {
    'zh-CN': '列出已配置的视频生成服务和模型能力，包括各模型支持的时长范围。',
    en: 'List the configured video providers and model capabilities, including supported duration ranges.',
  },
  create_video_job: {
    'zh-CN': '发起异步视频生成任务，可传入分镜图等参考资产。refId 通常为 sceneId。指定时长前用 list_video_providers 确认所选模型的 durationRange，再传入范围内的整数秒。省略时使用服务端默认时长。',
    en: "Start an async video-generation job with optional reference assets such as storyboard images. refId is usually the sceneId. Before specifying a duration, check the selected model's durationRange with list_video_providers and choose a whole number of seconds within that range. Omit the duration to use the server default.",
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
    threeViewNeedsAvatar: (id: string) =>
      locale !== 'zh-CN'
        ? `Generate or set a portrait for character ${id} before creating its styling photo.`
        : `请先为角色 ${id} 生成或设置形象图，再生成定妆照。`,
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
      'zh-CN': '任务已提交，完成后自动回填镜头图片。需要验收新图时，等回填后再验收。',
      en: 'Job submitted. The new shot image backfills automatically. If the task includes review, verify the new image after backfill.',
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
          const character = apiValue(await api.listCharacters(), locale).find(({ id }) => id === input.characterId)
          if (!character) throw new Error(msg.characterNotFound(input.characterId))
          result = await api.createImageJob({
            ...options,
            prompt: composeCharacterAvatarPrompt(character),
            targetAssetType: 'character_avatar',
            mode: 'text_to_image',
            refId: input.characterId,
            binding: { entity: 'character', entityId: input.characterId, field: 'avatarAssetId' },
            size: { width: input.width ?? 1024, height: input.height ?? 1024 },
          })
        } else {
          result = await api.createCharacterLookJob({ ...options, characterId: input.characterId, kind: 'three_view' })
          if (!result.ok && result.code === 'REFERENCE_REQUIRED') {
            throw new Error(msg.threeViewNeedsAvatar(input.characterId))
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
        description: z.string().trim().min(1).max(imageGenerationDescriptionMaxLength).optional().describe(pick({
          'zh-CN': '本次生图使用的画面描述；省略时使用已保存的布景描述。',
          en: 'Visual description for this generation; omit to use the saved set description.',
        }, locale)),
        referenceAssetIds: z.array(z.string().min(1).max(100)).max(16).optional().describe(pick({
          'zh-CN': '参考图片资产 ID，例如先 3D 后图时导出的 3D 场景静帧或用户指定的布景参考图。',
          en: 'Reference image asset IDs, such as an exported 3D scene still for the 3D-first workflow or a user-designated set reference.',
        }, locale)),
        prompt: z.string().max(4000).optional().describe(pick({
          'zh-CN': '兼容旧调用。构图由服务端按 slot 与 description 决定。',
          en: 'Legacy input. The server composes the image from the selected slot and description.',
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
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.referenceAssetIds?.length ? { referenceAssetIds: input.referenceAssetIds } : {}),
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
        attachmentReferences: z.array(z.object({
          attachmentId: z.string().min(1).max(100),
          purpose: z.string().trim().min(1).max(100),
        })).max(MAX_STORYBOARD_REFERENCES).optional(),
        assetReferences: z.array(z.object({
          assetId: z.string().min(1).max(100),
          purpose: z.string().trim().min(1).max(100),
        })).max(MAX_STORYBOARD_REFERENCES).optional(),
        confirmedImageRevision: z.string().min(1).optional().describe(pick({
          'zh-CN': '替换既有制片分镜图时，用户确认后传入上次回执的 imageRevision。',
          en: 'For a production shot replacement, pass the previous imageRevision after the user confirms.',
        }, locale)),
        provider: z.string().optional(),
        model: z.string().optional(),
        ...sizeInput,
      }),
      execute: async (input) => {
        const attachments = new Map(input.attachmentReferences?.map(({ attachmentId, purpose }) => [attachmentId, purpose]))
        const selectedAssets = new Map(input.assetReferences?.map(({ assetId, purpose }) => [assetId, purpose]))
        const explicitCount = attachments.size + selectedAssets.size
        if (attachments.size > 0 && !ctx.sessionId) {
          throw new Error(pick({
            'zh-CN': '只有在 Agent 会话中才能使用聊天图片附件。',
            en: 'Chat image attachments require an Agent session.',
          }, locale))
        }
        if (explicitCount > MAX_STORYBOARD_REFERENCES) {
          throw new Error(pick({
            'zh-CN': `每张分镜最多可指定 ${MAX_STORYBOARD_REFERENCES} 张参考图，实际数量还受所选模型限制。`,
            en: `Each shot accepts up to ${MAX_STORYBOARD_REFERENCES} selected references, subject to the image model limit.`,
          }, locale))
        }
        let expectedImageRevision: string | undefined
        if (input.shotId.startsWith('pshot_')) {
          if (!ctx.executeScript) throw new Error(pick({
            'zh-CN': '需要访问制片胶片才能为这个分镜生成图片。',
            en: 'Generating an image for this shot requires access to its production roll.',
          }, locale))
          const productionImage = await ctx.executeScript('prepare_production_shot_image', {
            shotId: input.shotId,
            sceneId: input.sceneId,
            confirmedImageRevision: input.confirmedImageRevision,
            intent: ['generate', input.prompt, input.characterIds, input.setId, input.provider, input.model,
              input.width ?? 1920, input.height ?? 1080,
              ...(explicitCount > 0 ? [[...attachments], [...selectedAssets]] : [])],
          }) as ProductionShotImagePreparation
          if (productionImage.status === 'confirmation_required') return productionImage
          expectedImageRevision = productionImage.expectedImageRevision
        }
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
        const catalog = apiValue(await api.listImageProviders(), locale)
        const defaultModel = explicitCount > 0 && !input.provider && !input.model
          ? catalog.modelDefaults?.generation
          : undefined
        const providerId = input.provider ?? defaultModel?.provider ?? catalog.defaultProvider
        const provider = catalog.providers.find(({ id }) => id === providerId)
        const modelId = input.model ?? defaultModel?.model
        const modelLimit = provider?.models?.find(({ id }) => id === modelId)?.capabilities.maxReferences
          ?? provider?.capabilities.maxReferences ?? MAX_STORYBOARD_REFERENCES
        const automaticLimit = Math.max(0, Math.min(modelLimit, MAX_STORYBOARD_REFERENCES) - explicitCount)
        const automatic = collectStoryboardReferences(
          set, cast, automaticLimit, contentLanguage, new Set(selectedAssets.keys()),
        )
        const referenceAssetIds = [...selectedAssets.keys(), ...automatic.ids]
        const labels = [...attachments.values(), ...selectedAssets.values(), ...automatic.labels]
        const job = apiValue(await api.createImageJob({
          prompt: input.prompt,
          ...(contentLanguage ? { contentLanguage } : {}),
          targetAssetType: expectedImageRevision !== undefined ? 'production_shot' : 'storyboard_shot',
          ...(labels.length > 0 ? { mode: 'image_to_image' as const, referenceAssetIds } : {}),
          ...(attachments.size > 0 ? { referenceAttachmentIds: [...attachments.keys()] } : {}),
          ...(input.provider ? { provider: input.provider } : {}),
          ...(input.model ? { model: input.model } : {}),
          refId: input.shotId,
          binding: expectedImageRevision !== undefined
            ? {
                entity: 'productionShot', entityId: input.shotId, sceneId: input.sceneId,
                expectedImageRevision,
              }
            : { entity: 'shot', entityId: input.shotId, sceneId: input.sceneId },
          brief: {
            ...(set ? { set: set.name } : {}),
            ...(cast.length > 0 ? { characters: cast.map((c) => c.name) } : {}),
            ...(labels.length > 0 ? { references: labels } : {}),
            ...(automatic.note ? { note: automatic.note } : {}),
          },
          size: { width: input.width ?? 1920, height: input.height ?? 1080 },
        }, attachments.size > 0 ? ctx.sessionId : undefined), locale)
        const applied = expectedImageRevision === undefined && job.status === 'succeeded'
        return {
          jobId: job.id,
          status: job.status,
          applied,
          note: applied ? msg.shotApplied : msg.shotQueued,
        }
      },
    }),

    list_video_providers: tool({
      description: desc('list_video_providers', locale),
      inputSchema: z.object({}),
      execute: async () => {
        return apiValue(await api.listVideoProviders(), locale)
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
        durationSeconds: z.number().int().min(1).max(60).optional(),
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
