import { and, eq } from 'drizzle-orm'
import { composeCharacterAvatarPrompt, entityImageJobCommand, setImageFields } from '@dreamloom/script-core'
import type { SetImageKind } from '@dreamloom/script-core'
import { composePromptLanguage, STORYBOARD_PROMPT_TEXT } from '@dreamloom/agent-runtime/i18n/content-prompt'
import type { Db } from '../db/index.js'
import { resolveGenerationArtStyle } from '../art-styles.js'
import { assets, characters, imageGenJobs, props, sets } from '../db/schema.js'
import { parseEntityImageBinding } from './binding.js'
import { ImageGenError } from './errors.js'
import type { ImageGenService } from './service.js'

const setComposition = {
  'zh-CN': {
    scout: '布景堪景空镜。输出单张宽景堪景图，完整展示布景空间与关键环境，无拼图、俯视平面布局或其他画格。',
    top_view: '布景俯视布局图。正俯视完整展示平面结构、出入口、动线与关键陈设位置，按真实比例准确呈现各区域与陈设的尺寸关系，室内使用无顶俯视，保持堪景主图的材质与布局；不添加文字、尺寸标注、比例尺、图例或其他辅助信息。',
    multi_view: '布景多视角堪景空镜（全景、正面、侧面、俯视）。分别展示同一布景，保持同一布景的空间布局、建筑风格、材质、光照与关键道具一致。',
    empty: '画面中不出现任何角色，布局简洁清晰，避免繁复陈设和遮挡。',
  },
  en: {
    scout: 'Location scout image. Produce one wide view that shows the set and its surroundings clearly. Use a single frame with no collage, overhead floor plan, or alternate panels.',
    top_view: 'Overhead floor plan. Look directly down to show the layout, entrances, paths, and key furnishings at correct real-world proportions, preserving accurate size relationships between areas and objects. Remove roofs from interiors and preserve the scout image materials and layout. Do not add text, dimension annotations, scale bars, legends, or other typographic aids.',
    multi_view: 'Multi-view scout sheet with wide, front, side, and overhead views of the same set. Preserve its layout, architecture, materials, lighting, and key props across views.',
    empty: 'Keep the set empty of people and characters. Show a simple, readable layout with minimal clutter or obstruction.',
  },
} as const

export function composeSetImagePrompt(
  set: Pick<typeof sets.$inferSelect, 'name' | 'description'>,
  kind: SetImageKind,
  artStyle: string | undefined,
  chinese: boolean,
) {
  const composition = setComposition[chinese ? 'zh-CN' : 'en']
  return [
    set.name, composition[kind], composition.empty, set.description?.trim(),
    artStyle && (chinese ? `${artStyle}风格` : `Art style: ${artStyle}`),
  ].filter(Boolean).join('\n')
}

// The UI can start a multi-view job as soon as its top-view job succeeds,
// even while the worker is finishing the entity update.
async function completedTopView(
  db: Db, dramaId: string, jobId: string, setId: string, scoutId: string,
): Promise<string | undefined> {
  const [job] = await db.select().from(imageGenJobs).where(and(
    eq(imageGenJobs.id, jobId), eq(imageGenJobs.dramaId, dramaId), eq(imageGenJobs.status, 'succeeded'),
  ))
  if (!job) return undefined
  const request = job.requestJson as { binding?: unknown; referenceAssetIds?: string[] }
  const binding = parseEntityImageBinding(request.binding)
  if (binding?.entity === 'set' && binding.entityId === setId && binding.field === 'topViewAssetId'
    && request.referenceAssetIds?.[0] === scoutId && Array.isArray(job.assetIdsJson)) {
    return job.assetIdsJson[0] as string | undefined
  }
  return undefined
}

export async function createEntityImageJob(
  db: Db, imageGen: Pick<ImageGenService, 'createJob'>, dramaId: string, body: unknown,
) {
  const parsed = entityImageJobCommand.safeParse(body)
  if (!parsed.success) throw new ImageGenError('INVALID_REQUEST', parsed.error.issues[0]!.message)
  const { entityId, kind, contentLanguage, provider, model, width, height, topViewJobId, description } = parsed.data
  const userReferences = [...new Set(parsed.data.referenceAssetIds)]
  const entityGeneration = description === undefined ? {} : { entityGeneration: { description, referenceAssetIds: userReferences } }
  const options = { contentLanguage, provider, model, refId: entityId, size: { width: width ?? 1024, height: height ?? 1024 } }
  const withUserReferences = userReferences.length > 0 ? { mode: 'image_to_image', referenceAssetIds: userReferences } : {}
  const language = composePromptLanguage(contentLanguage)
  const chinese = language === 'zh-CN'

  if (kind === 'avatar') {
    const [character] = await db.select().from(characters)
      .where(and(eq(characters.id, entityId), eq(characters.dramaId, dramaId)))
    if (!character) throw new ImageGenError('INVALID_REQUEST', `character not found: ${entityId}`)
    return imageGen.createJob(dramaId, {
      ...options, ...withUserReferences,
      prompt: composeCharacterAvatarPrompt({ ...character, appearance: description ?? character.appearance }),
      targetAssetType: 'character_avatar',
      binding: { entity: 'character', entityId, field: 'avatarAssetId' },
    }, entityGeneration)
  }

  if (kind === 'prop') {
    const [prop] = await db.select().from(props).where(and(eq(props.id, entityId), eq(props.dramaId, dramaId)))
    if (!prop) throw new ImageGenError('INVALID_REQUEST', `prop not found: ${entityId}`)
    const prompt = [
      prop.name,
      chinese
        ? '道具设定图。只展示一个完整的单个道具，纯色背景，画面为单张单视角，无多角度拼图、重复物件或人物。'
        : 'Prop concept image. Show one complete object in a single view on a solid background, with no collage, duplicate objects, or people.',
      prop.category && `${chinese ? '分类' : 'Category'}:${prop.category}`,
      description ?? prop.description?.trim(),
    ].filter(Boolean).join('\n')
    return imageGen.createJob(dramaId, {
      ...options, ...withUserReferences, prompt, targetAssetType: 'prop_image',
      binding: { entity: 'prop', entityId, field: 'imageAssetId' },
    }, entityGeneration)
  }

  const [set] = await db.select().from(sets).where(and(eq(sets.id, entityId), eq(sets.dramaId, dramaId)))
  if (!set) throw new ImageGenError('INVALID_REQUEST', `set not found: ${entityId}`)
  const referenceAssetIds: string[] = []
  const labels = STORYBOARD_PROMPT_TEXT[language]
  const references: string[] = []
  if (kind !== 'scout') {
    const scout = set.imageAssetId
    if (!scout) {
      throw new ImageGenError('REFERENCE_REQUIRED', chinese ? '请先生成或上传堪景主图。' : 'Generate or upload the main scout image first.')
    }
    referenceAssetIds.push(scout)
    references.push(labels.set(set.name))
    if (kind === 'multi_view') {
      const topView = set.topViewAssetId ?? (topViewJobId && await completedTopView(db, dramaId, topViewJobId, entityId, scout))
      if (!topView) {
        throw new ImageGenError('REFERENCE_REQUIRED', chinese ? '请先生成或上传俯视布局图。' : 'Generate or upload the overhead layout first.')
      }
      referenceAssetIds.push(topView)
      references.push(labels.topViewSimple(set.name))
    }
    for (const id of referenceAssetIds) {
      const [asset] = await db.select({ id: assets.id }).from(assets)
        .where(and(eq(assets.dramaId, dramaId), eq(assets.id, id)))
      if (!asset) throw new ImageGenError('REFERENCE_REQUIRED', chinese ? '布景参考图已失效。' : 'A set reference image is missing.')
    }
  }

  const artStyle = await resolveGenerationArtStyle(db, dramaId, 'image', { language: contentLanguage })
  const combinedReferences = [...new Set([...referenceAssetIds, ...userReferences])]
  return imageGen.createJob(dramaId, {
    ...options,
    prompt: composeSetImagePrompt({ ...set, description: description ?? set.description }, kind, artStyle?.name, chinese),
    targetAssetType: 'set_image',
    binding: { entity: 'set', entityId, field: setImageFields[kind] },
    ...(combinedReferences.length > 0 ? { mode: 'image_to_image', referenceAssetIds: combinedReferences } : {}),
    ...(references.length > 0 ? { brief: { references } } : {}),
  }, { setImageStyle: artStyle ?? null, ...entityGeneration })
}
