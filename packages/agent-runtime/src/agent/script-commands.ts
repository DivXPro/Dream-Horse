import {
  appendBlocks,
  appendProductionMedia,
  CameraAgentError,
  canonicalShotSetting,
  createCharacterAndAssignCue,
  createEpisode,
  createId,
  createProductionShotOpeningImage,
  createScene,
  deleteBlock,
  deleteEpisode,
  DEFAULT_ROLL_BUDGET_SEC,
  displayBlockText,
  MAX_PRODUCTION_SHOTS_PER_ROLL,
  moveBlock,
  parseMentionMarkers,
  pickCharacterColor,
  productionShotImageState,
  productionShotReferenceFrames,
  productionShotStageOpening,
  renameEpisode,
  ROLL_MAX_SEC,
  setSceneOmitted,
  updateBlockText,
  updateBlockTextRange,
} from '@dreamloom/script-core'
import type {
  AppendBlockInput,
  BlockId,
  CameraProductionDestination,
  CameraProductionReceipt,
  DramaSession,
  EpisodeId,
  EntityDictionary,
  InlineMention,
  IntExt,
  ProductionRoll,
  ProductionRollId,
  ProductionShot,
  ProductionShotId,
  SceneId,
  Shot,
  ShotId,
} from '@dreamloom/script-core'
import type { AgentLocale } from '../i18n/locale.js'
import { pick } from '../i18n/localized.js'
import { planProductionShotImage, productionShotImageConfirmation, wiredOpeningAssetId } from './production-shot-image.js'
import type { ProductionShotImagePreparation } from './production-shot-image.js'
import type { ScriptCommandName } from './tools/script.js'

type Ctx = {
  session: DramaSession
  dictionary: EntityDictionary
  locale: AgentLocale
  offeredImageRevisions?: ReadonlySet<string>
}

type ProductionShotUpdate = {
  shotId: string
  rollId?: string
  description?: string
  imageAssetId?: string
  stageReferenceAssetId?: string | null
  openingImageSource?: ProductionShot['openingImageSource']
  confirmedImageRevision?: string
}

export class ScriptCommandError extends Error {}

function parseShotDescription(ctx: Ctx, description: string): { text: string; mentions: InlineMention[] } {
  const parsed = parseMentionMarkers(description, ctx.dictionary.getCharacters())
  if (parsed.unknownNames.length > 0) {
    const names = parsed.unknownNames
    throw new ScriptCommandError(pick({
      'zh-CN': `分镜描述里 @${names.join('、@')} 不在角色字典中——先用 append_blocks / create_character_cue 或 upsert_character 建好角色再写(先建后用)`,
      en: `Shot description mentions @${names.join(', @')}, which is not in the character dictionary — create the character first with append_blocks / create_character_cue or upsert_character (create before use)`,
      ja: `カット説明の @${names.join('、@')} がキャラクター辞書にありません。先に append_blocks / create_character_cue か upsert_character でキャラクターを作成してから書いてください（先に作成、あとで使用）`,
      ru: `В описании кадра @${names.join(', @')} отсутствует в словаре персонажей — сначала создайте персонажа через append_blocks / create_character_cue или upsert_character, затем пишите (сначала создать, потом использовать)`,
    }, ctx.locale))
  }
  return { text: parsed.text, mentions: parsed.mentions }
}

function shotNotFound(toolName: string, locale: AgentLocale): Error {
  return new ScriptCommandError(pick({
    'zh-CN': `${toolName} failed: shot not found(先用 get_shots_by_scene 确认 shotId)`,
    en: `${toolName} failed: shot not found (use get_shots_by_scene to confirm shotId)`,
    ja: `${toolName} failed: shot not found（先に get_shots_by_scene で shotId を確認してください）`,
    ru: `${toolName} failed: shot not found (сначала уточните shotId через get_shots_by_scene)`,
  }, locale))
}

function productionShotRouteError(locale: AgentLocale): Error {
  return new ScriptCommandError(pick({
    'zh-CN': 'pshot_ 是制片胶片分镜，本更新入口只改文本。请用 update_production_shot，或只给 update_storyboard_shot 传 description。',
    en: 'pshot_ identifies a production-roll shot; this update path changes text only. Use update_production_shot, or pass only description to update_storyboard_shot.',
    ja: 'pshot_ は制作ロールのカットです。この更新経路ではテキストだけを変更できます。update_production_shot を使うか、update_storyboard_shot には description だけを渡してください。',
    ru: 'pshot_ обозначает кадр производственного ролика; этот путь обновления меняет только текст. Используйте update_production_shot или передайте в update_storyboard_shot только description.',
  }, locale))
}

function updateProductionShotInPlace(
  ctx: Ctx,
  input: ProductionShotUpdate,
) {
  const shot = ctx.session.getProductionShot(input.shotId as ProductionShotId)
  const roll = shot?.rollId === undefined ? undefined : ctx.session.getProductionRoll(shot.rollId)
  if (!shot || !roll || (input.rollId !== undefined && roll.id !== input.rollId)) {
    throw new ScriptCommandError('update_production_shot failed: shot not found in roll')
  }
  const { description, imageAssetId, confirmedImageRevision, stageReferenceAssetId, openingImageSource } = input
  if (description === undefined && imageAssetId === undefined && stageReferenceAssetId === undefined && openingImageSource === undefined) {
    throw new ScriptCommandError('update_production_shot requires description, imageAssetId, stageReferenceAssetId, or openingImageSource')
  }
  const parsed = description === undefined ? undefined : parseShotDescription(ctx, description)
  const nextStageReference = stageReferenceAssetId === undefined ? shot.stageReferenceAssetId : stageReferenceAssetId
  if (openingImageSource === 'stage' && !nextStageReference) {
    throw new ScriptCommandError(pick({
      'zh-CN': '请先为该分镜绑定 3D 截图。',
      en: 'Bind a 3D still to the shot before selecting it as the opening image.',
    }, ctx.locale))
  }
  if (imageAssetId !== undefined && wiredOpeningAssetId(ctx.session, shot) !== imageAssetId) {
    const { confirmation } = planProductionShotImage(
      ctx.session, shot, ['asset', imageAssetId, ...(stageReferenceAssetId !== undefined || openingImageSource !== undefined
        ? [stageReferenceAssetId, openingImageSource] : [])], confirmedImageRevision, ctx.offeredImageRevisions,
    )
    if (confirmation) return productionShotImageConfirmation(roll.id, [{ ...confirmation, imageAssetId }], ctx.locale)
    const replacement = createProductionShotOpeningImage({ ...shot, ...parsed }, imageAssetId)
    ctx.session.upsertProductionShotReferenceImages(roll.id, [replacement])
  } else if (parsed) {
    ctx.session.upsertProductionShot({ ...shot, ...parsed })
  }
  if (stageReferenceAssetId !== undefined || openingImageSource !== undefined) {
    ctx.session.setShotStageReference(shot.id, {
      ...(stageReferenceAssetId !== undefined ? { stageReferenceAssetId } : {}),
      openingImageSource,
    })
  }
  return {
    updated: true as const, shotId: shot.id, ...(imageAssetId !== undefined ? { imageAssetId } : {}),
    ...(stageReferenceAssetId !== undefined ? { stageReferenceAssetId } : {}),
    ...(openingImageSource !== undefined ? { openingImageSource } : {}),
  }
}

function isEmptyProductionShot(session: DramaSession, shot: ProductionShot): boolean {
  return !shot.text.trim() && !shot.mentions?.length && !shot.sourceShotId && !shot.stageReferenceAssetId &&
    !productionShotImageState(session, shot).configured
}

function productionShotProjection(session: DramaSession, shot: ProductionShot) {
  const renderedImageAssetId = productionShotImageState(session, shot).assetId ?? null
  const nodes = shot.rollId ? session.getProductionRoll(shot.rollId)?.imageNodes : undefined
  const orderedFrameAssetIds = productionShotReferenceFrames(shot, nodes ?? [], session).map(({ assetId }) => assetId)
  return {
    ...shot, renderedImageAssetId, openingImageAssetId: productionShotStageOpening(shot) ?? renderedImageAssetId,
    ...(orderedFrameAssetIds.length ? { orderedFrameAssetIds } : {}),
  }
}

function productionRollProjection(session: DramaSession, roll: ProductionRoll) {
  return {
    rollId: roll.id,
    name: roll.name,
    order: roll.order,
    budgetSec: roll.budgetSec ?? DEFAULT_ROLL_BUDGET_SEC,
    ...(roll.stageNodes?.length ? { stageNodes: roll.stageNodes } : {}),
    ...(roll.imageNodes?.some((node) => node.sourceStageId && node.imageAssetId) ? {
      stageStills: roll.imageNodes.flatMap(({ sourceStageId, imageAssetId, name }) =>
        sourceStageId && imageAssetId ? [{ sceneId: sourceStageId, assetId: imageAssetId, name }] : []),
    } : {}),
    shots: session.getProductionShotsByRoll(roll.id).map((shot) => productionShotProjection(session, shot)),
  }
}

function productionBoundaryShot(session: DramaSession, rollId: ProductionRollId, edge: 'first' | 'last') {
  const shots = session.getProductionShotsByRoll(rollId)
    .filter((shot) => !isEmptyProductionShot(session, shot))
  const shot = edge === 'first' ? shots[0] : shots.at(-1)
  return shot ? productionShotProjection(session, shot) : null
}

/** Structured projection of the script for the LLM (read_script output). */
function readScript(ctx: Ctx, { episodeId, sceneId }: { episodeId?: string; sceneId?: string }) {
  if (sceneId !== undefined) {
    const scene = ctx.session.getScene(sceneId)
    if (!scene || (episodeId !== undefined && scene.episodeId !== episodeId)) {
      throw new ScriptCommandError(pick({
        'zh-CN': `找不到指定场次 ${sceneId}。`,
        en: `Scene ${sceneId} not found in the requested script.`,
      }, ctx.locale))
    }
    episodeId = scene.episodeId
  }
  const episodeIds = (episodeId ? [episodeId as EpisodeId] : ctx.session.getEpisodeIds())
    .filter((id) => ctx.session.getEpisodeTitle(id) !== undefined)
  return {
    episodes: episodeIds.map((id) => ({
      episodeId: id,
      title: ctx.session.getEpisodeTitle(id) ?? '',
      scenes: projectScenes(ctx, id).filter((scene) => sceneId === undefined || scene.sceneId === sceneId),
    })),
  }
}

type SceneDigest = {
  sceneId: string
  heading: string
  omitted: boolean
  blocks: { blockId: string; type: string; text: string }[]
}

export type ReadScriptResult = ReturnType<typeof readScript>

function projectScenes(ctx: Ctx, episodeId: EpisodeId): SceneDigest[] {
  const scenes: SceneDigest[] = []
  for (const node of ctx.session.getEpisodeBlocks(episodeId)) {
    if (node.type === 'sceneHeading') {
      scenes.push({
        sceneId: node.sceneId,
        heading: `${node.intExt} ${node.text} ${node.timeOfDay}`.trim(),
        omitted: node.omitted,
        blocks: [],
      })
    } else {
      scenes.at(-1)?.blocks.push({
        blockId: node.blockId,
        type: node.type,
        text: displayBlockText(node, ctx.dictionary),
      })
    }
  }
  return scenes
}

type StoryboardShotInput = {
  description: string
  framing?: string
  angle?: string
  movement?: string
  lens?: string
  durationMs?: number
}

const PRODUCTION_SHOT_MIN_MS = 1000
const PRODUCTION_SHOT_MAX_MS = ROLL_MAX_SEC * 1000

function productionRoll(ctx: Pick<Ctx, 'session'>, rollId: ProductionRollId) {
  const roll = ctx.session.getProductionRoll(rollId)
  if (!roll || ctx.session.getScene(roll.sceneId)?.episodeId !== roll.episodeId) {
    throw new CameraAgentError('PRODUCTION_DESTINATION_UNAVAILABLE')
  }
  return roll
}

function linkedProductionRoll(ctx: Pick<Ctx, 'session'>, target: CameraProductionDestination) {
  const roll = productionRoll(ctx, target.rollId)
  if (roll.episodeId !== target.episodeId || roll.sceneId !== target.scriptSceneId ||
      !roll.stageNodes?.some((stage) => stage.id === target.sceneId)) {
    throw new CameraAgentError('PRODUCTION_DESTINATION_UNAVAILABLE')
  }
  return roll
}

export function appendCameraProductionExport(session: DramaSession, input: {
  target: CameraProductionDestination; kind: 'image' | 'video'; assetId: string; name: string; signal: AbortSignal
}): CameraProductionReceipt {
  if (input.signal.aborted) throw new CameraAgentError('ABORTED')
  const roll = linkedProductionRoll({ session }, input.target)
  return {
    rollId: roll.id, assetId: input.assetId,
    nodeId: appendProductionMedia(session, roll, { ...input, sourceStageId: input.target.sceneId }),
  }
}

const executors: Record<ScriptCommandName, (ctx: Ctx, input: never) => unknown> = {
  attach_production_stage: (ctx, { rollId, stage, signal }: {
    rollId: string; stage: { id: string; name: string }; signal?: AbortSignal
  }) => {
    if (signal?.aborted) throw new CameraAgentError('ABORTED')
    const roll = productionRoll(ctx, rollId)
    if (!roll.stageNodes?.some(({ id }) => id === stage.id)) {
      ctx.session.upsertProductionRoll({ ...roll, stageNodes: [...(roll.stageNodes ?? []), { ...stage, createdAt: Date.now() }] })
    }
    return { rollId, episodeId: roll.episodeId, scriptSceneId: roll.sceneId, sceneId: stage.id, name: stage.name }
  },
  check_production_stage: (ctx, target: CameraProductionDestination) => { linkedProductionRoll(ctx, target) },
  append_production_stage_export: (ctx, input) => appendCameraProductionExport(ctx.session, input),
  read_script: (ctx, input: { episodeId?: string; sceneId?: string }) => readScript(ctx, input),

  create_episode: (ctx, input: { title: string }) => {
    const title = input.title.trim()
    const episodeId = createEpisode(ctx.session, { title })
    return { episodeId, title }
  },

  update_episode: (ctx, input: { episodeId: string; title: string }) => {
    const episodeId = input.episodeId as EpisodeId
    if (!ctx.session.getEpisodeIds().includes(episodeId)) {
      throw new ScriptCommandError(pick({
        'zh-CN': '找不到该剧集，请先用 read_script 确认 episodeId。',
        en: 'Episode not found; use read_script to confirm the episodeId.',
      }, ctx.locale))
    }
    const title = input.title.trim()
    if (!title) throw new ScriptCommandError('update_episode failed: title is required')
    renameEpisode(ctx.session, { episodeId, title })
    return { episodeId, title }
  },

  delete_episode: (ctx, input: { episodeId: string }) => {
    const episodeId = input.episodeId as EpisodeId
    const episodeIds = ctx.session.getEpisodeIds()
    if (!episodeIds.includes(episodeId)) {
      throw new ScriptCommandError(pick({
        'zh-CN': '找不到该剧集，请先用 read_script 确认 episodeId。',
        en: 'Episode not found; use read_script to confirm the episodeId.',
      }, ctx.locale))
    }
    if (episodeIds.length <= 1) {
      throw new ScriptCommandError(pick({
        'zh-CN': '不能删除最后一集。',
        en: 'The last remaining episode cannot be deleted.',
      }, ctx.locale))
    }
    const title = ctx.session.getEpisodeTitle(episodeId) ?? ''
    deleteEpisode(ctx.session, { episodeId })
    return { episodeId, title, deleted: true }
  },

  create_scene: (ctx, input: { episodeId: string; afterSceneId?: string; intExt: IntExt; timeOfDay: string; set?: string }) => {
    const result = createScene(ctx.session, {
      episodeId: input.episodeId as EpisodeId,
      reuseEmptyOpening: true,
      ...(input.afterSceneId ? { afterSceneId: input.afterSceneId as SceneId } : {}),
      heading: { intExt: input.intExt, timeOfDay: input.timeOfDay, ...(input.set ? { set: input.set } : {}) },
    }, ctx.dictionary)
    if (!result.ok) throw new ScriptCommandError(`create_scene failed: ${result.code}`)
    return { sceneId: result.value }
  },

  create_character_cue: (ctx, input: { blockId: string; name: string; color?: string }) => {
    const result = createCharacterAndAssignCue(ctx.session, ctx.dictionary, {
      blockId: input.blockId as BlockId,
      name: input.name,
      // 未指定时随机分配一个未被占用的预设色,保证角色卡颜色可区分。
      color: input.color ?? pickCharacterColor(ctx.dictionary.getCharacters().map((c) => c.color)),
    })
    if (!result.ok) throw new ScriptCommandError(`create_character_cue failed: ${result.code}`)
    return { characterId: result.value }
  },

  append_blocks: (ctx, input: { sceneId: string; afterBlockId?: string; blocks: AppendBlockInput[] }) => {
    const result = appendBlocks(ctx.session, ctx.dictionary, {
      sceneId: input.sceneId as SceneId,
      reuseEmptyOpening: true,
      ...(input.afterBlockId ? { afterBlockId: input.afterBlockId as BlockId } : {}),
      blocks: input.blocks,
    })
    if (!result.ok) throw new ScriptCommandError(`append_blocks failed: ${result.code}`)
    return result.value
  },

  update_block: (ctx, input: { blockId: string; text: string }) => {
    const result = updateBlockText(ctx.session, { blockId: input.blockId as BlockId, text: input.text })
    if (!result.ok) throw new ScriptCommandError(`update_block failed: ${result.code}`)
    return { blockId: input.blockId, updated: true }
  },

  update_block_range: (ctx, input: { blockId: string; from: number; to: number; text: string }) => {
    const result = updateBlockTextRange(ctx.session, {
      blockId: input.blockId as BlockId,
      from: input.from,
      to: input.to,
      text: input.text,
    })
    if (!result.ok) throw new ScriptCommandError(`update_block_range failed: ${result.code}`)
    return { blockId: input.blockId, from: input.from, to: input.to, updated: true }
  },

  delete_block: (ctx, input: { blockId: string }) => {
    const result = deleteBlock(ctx.session, input.blockId as BlockId)
    if (!result.ok) throw new ScriptCommandError(`delete_block failed: ${result.code}`)
    return { blockId: input.blockId, deleted: true }
  },

  set_scene_omitted: (ctx, input: { sceneId: string; omitted: boolean }) => {
    const result = setSceneOmitted(ctx.session, { sceneId: input.sceneId as SceneId, omitted: input.omitted })
    if (!result.ok) throw new ScriptCommandError(`set_scene_omitted failed: ${result.code}`)
    return { sceneId: input.sceneId, omitted: input.omitted }
  },

  move_block: (ctx, input: { blockId: string; fromSceneId: string; toSceneId: string; afterBlockId?: string }) => {
    const result = moveBlock(ctx.session, {
      blockId: input.blockId as BlockId,
      fromSceneId: input.fromSceneId as SceneId,
      toSceneId: input.toSceneId as SceneId,
      ...(input.afterBlockId ? { afterBlockId: input.afterBlockId as BlockId } : {}),
    })
    if (!result.ok) throw new ScriptCommandError(`move_block failed: ${result.code}`)
    return { moved: true }
  },

  get_shots_by_scene: (ctx, input: { sceneId: string }) => ({
    shots: ctx.session.getShotsByScene(input.sceneId as SceneId),
  }),

  move_storyboard_shot: (ctx, input: { shotId: string; targetShotId: string; edge: 'before' | 'after' }) => {
    const result = ctx.session.moveShotRelative(input.shotId as ShotId, input.targetShotId as ShotId, input.edge)
    if (!result) {
      throw new ScriptCommandError(pick({
        'zh-CN': '无法移动分镜。请用 get_shots_by_scene 确认要移动的分镜和参照分镜是同一场次的两张剧本分镜卡。',
        en: 'Could not move the shot. Use get_shots_by_scene to confirm that the source and target are distinct screenplay storyboard cards in the same scene.',
      }, ctx.locale))
    }
    return { shotId: input.shotId, ...result }
  },

  create_storyboard_shots: (ctx, input: { episodeId: string; sceneId: string; shots: StoryboardShotInput[] }) => {
    const sceneId = input.sceneId as SceneId
    const scene = ctx.session.getScene(sceneId)
    if (scene?.episodeId !== input.episodeId) throw new ScriptCommandError('create_storyboard_shots failed: scene not found in episode')
    const parsedShots = input.shots.map((shot) => ({ ...shot, parsed: parseShotDescription(ctx, shot.description) }))
    let order = ctx.session.getShotsByScene(sceneId).length
    const shotIds: string[] = []
    for (const { parsed, ...s } of parsedShots) {
      const shot: Shot = {
        id: createId('shot') as ShotId,
        episodeId: input.episodeId as EpisodeId,
        sceneId,
        order: order++,
        description: parsed.text,
        ...(parsed.mentions.length > 0 ? { mentions: parsed.mentions } : {}),
        // The agent passes the short preset names its tool description lists
        // (全景/中景); store the canonical option so the value stays
        // display-translatable and the shot-settings select can show it.
        ...(s.framing ? { framing: canonicalShotSetting('framing', s.framing) } : {}),
        ...(s.angle ? { angle: canonicalShotSetting('angle', s.angle) } : {}),
        ...(s.movement ? { movement: canonicalShotSetting('movement', s.movement) } : {}),
        ...(s.lens ? { lens: canonicalShotSetting('lens', s.lens) } : {}),
        ...(s.durationMs !== undefined ? { durationMs: s.durationMs } : {}),
        createdAt: Date.now(),
      }
      ctx.session.upsertShot(shot)
      shotIds.push(shot.id)
    }
    return { shotIds }
  },

  get_production_rolls_by_scene: (ctx, input: { sceneId: string; rollId?: string }) => {
    const sceneId = input.sceneId as SceneId
    if (!ctx.session.getScene(sceneId)) throw new ScriptCommandError('get_production_rolls_by_scene failed: scene not found')
    const rolls = ctx.session.getProductionRollsByScene(sceneId)
    if (input.rollId !== undefined) {
      const index = rolls.findIndex(({ id }) => id === input.rollId)
      if (index === -1) throw new ScriptCommandError('get_production_rolls_by_scene failed: roll not found in scene')
      const previous = rolls[index - 1]
      const next = rolls[index + 1]
      return {
        rolls: [productionRollProjection(ctx.session, rolls[index]!)],
        continuity: {
          previousRoll: previous ? {
            rollId: previous.id,
            name: previous.name,
            lastShot: productionBoundaryShot(ctx.session, previous.id, 'last'),
          } : null,
          nextRoll: next ? {
            rollId: next.id,
            name: next.name,
            firstShot: productionBoundaryShot(ctx.session, next.id, 'first'),
          } : null,
        },
      }
    }
    return {
      rolls: rolls.map((roll) => productionRollProjection(ctx.session, roll)),
    }
  },

  create_production_roll: (
    ctx,
    { sceneId, ...options }: { sceneId: string } & NonNullable<Parameters<DramaSession['addProductionRoll']>[1]>,
  ) => {
    const roll = ctx.session.addProductionRoll(sceneId as SceneId, options)
    if (!roll) {
      throw new ScriptCommandError(pick({
        'zh-CN': '找不到目标场次或插入位置。请确认 sceneId 和参照胶片属于同一场次。',
        en: 'The scene or insertion target could not be found. Confirm the sceneId and choose an insertion target in that scene.',
      }, ctx.locale))
    }
    return { rollId: roll.id, episodeId: roll.episodeId, sceneId: roll.sceneId, name: roll.name, order: roll.order, budgetSec: DEFAULT_ROLL_BUDGET_SEC }
  },

  create_production_shots: (
    ctx,
    input: { rollId: string; shots: { description: string; durationMs: number }[] },
  ) => {
    const rollId = input.rollId as ProductionRollId
    const roll = ctx.session.getProductionRoll(rollId)
    if (!roll) throw new ScriptCommandError('create_production_shots failed: roll not found')
    if (input.shots.some(({ durationMs }) =>
      !Number.isInteger(durationMs) ||
      durationMs % 1000 !== 0 ||
      durationMs < PRODUCTION_SHOT_MIN_MS ||
      durationMs > PRODUCTION_SHOT_MAX_MS
    )) {
      throw new ScriptCommandError(pick({
        'zh-CN': `create_production_shots failed: 每段时长必须是 ${PRODUCTION_SHOT_MIN_MS / 1000}–${PRODUCTION_SHOT_MAX_MS / 1000}s 的整数秒`,
        en: `create_production_shots failed: each shot duration must be a whole number of seconds from ${PRODUCTION_SHOT_MIN_MS / 1000} to ${PRODUCTION_SHOT_MAX_MS / 1000}s`,
        ja: `create_production_shots failed: 各カットの尺は ${PRODUCTION_SHOT_MIN_MS / 1000}–${PRODUCTION_SHOT_MAX_MS / 1000} 秒の整数で指定してください`,
        ru: `create_production_shots failed: длительность каждого кадра должна быть целым числом секунд от ${PRODUCTION_SHOT_MIN_MS / 1000} до ${PRODUCTION_SHOT_MAX_MS / 1000}`,
      }, ctx.locale))
    }
    // 先完整解析再写入:任一未知 @角色 都不得留下半批分镜或悬空引用。
    const parsedShots = input.shots.map((shot) => parseShotDescription(ctx, shot.description))
    const existingShots = ctx.session.getProductionShotsByRoll(rollId)
    const [firstExisting] = existingShots
    const placeholder = existingShots.length === 1 && firstExisting?.order === 0 &&
      isEmptyProductionShot(ctx.session, firstExisting) ? firstExisting : undefined
    const budgetMs = (roll.budgetSec ?? DEFAULT_ROLL_BUDGET_SEC) * 1000
    const existingMs = placeholder ? 0 : existingShots.reduce((total, shot) => total + (shot.durationMs ?? 0), 0)
    const incomingMs = input.shots.reduce((total, shot) => total + shot.durationMs, 0)
    if (existingMs + incomingMs > budgetMs) {
      const totalSec = (existingMs + incomingMs) / 1000
      const budgetSec = budgetMs / 1000
      throw new ScriptCommandError(pick({
        'zh-CN': `create_production_shots failed: 分镜总时长 ${totalSec}s 超过胶片预算 ${budgetSec}s`,
        en: `create_production_shots failed: total shot duration ${totalSec}s exceeds roll budget ${budgetSec}s`,
        ja: `create_production_shots failed: カットの合計尺 ${totalSec}s がフィルムの上限 ${budgetSec}s を超えています`,
        ru: `create_production_shots failed: суммарная длительность кадров ${totalSec}с превышает бюджет плёнки ${budgetSec}с`,
      }, ctx.locale))
    }
    let order = placeholder ? 0 : existingShots.length
    const shotIds: string[] = []
    input.shots.forEach((shot, index) => {
      const parsed = parsedShots[index]!
      const existing = index === 0 ? placeholder : undefined
      const productionShot: ProductionShot = {
        id: existing?.id ?? (createId('pshot') as ProductionShotId),
        episodeId: roll.episodeId,
        sceneId: roll.sceneId,
        rollId,
        order: order++,
        text: parsed.text,
        ...(parsed.mentions.length > 0 ? { mentions: parsed.mentions } : {}),
        durationMs: shot.durationMs,
        createdAt: existing?.createdAt ?? Date.now(),
      }
      ctx.session.upsertProductionShot(productionShot)
      shotIds.push(productionShot.id)
    })
    return { shotIds }
  },

  move_production_shot: (
    ctx,
    input: { shotId: string; targetShotId: string; edge: 'before' | 'after'; rollId?: string },
  ) => {
    const result = ctx.session.moveProductionShotRelative(
      input.shotId as ProductionShotId,
      input.targetShotId as ProductionShotId,
      input.edge,
      input.rollId as ProductionRollId | undefined,
    )
    if (!result) {
      throw new ScriptCommandError(pick({
        'zh-CN': '无法移动制片分镜。请用 get_production_rolls_by_scene 确认要移动的分镜和参照分镜是同一卷的两张不同分镜，且传入的 rollId 与镜头归属一致。',
        en: 'Could not move the production shot. Use get_production_rolls_by_scene to confirm that the source and target are distinct shots in the same roll and that any supplied rollId matches the shot.',
      }, ctx.locale))
    }
    return { shotId: input.shotId, ...result }
  },

  import_production_sketches: (ctx, input: {
    rollId: string
    sketches: { sourceShotId: string; productionShotId?: string; confirmedImageRevision?: string }[]
  }) => {
    const { session } = ctx
    const roll = session.getProductionRoll(input.rollId as ProductionRollId)
    if (!roll) throw new ScriptCommandError('import_production_sketches: roll not found')

    const existing = session.getProductionShotsByRoll(roll.id)
    const byId = new Map(existing.map((shot) => [shot.id, shot]))
    const updates: { shot: ProductionShot; assetId: string | undefined }[] = []
    const stills = new Map<ProductionShotId, { stageReferenceAssetId: string; openingImageSource?: 'stage' }>()
    const replacements = []
    const targeted = new Set<string>()
    let nextOrder = (existing.at(-1)?.order ?? -1) + 1
    for (const { sourceShotId, productionShotId, confirmedImageRevision } of input.sketches) {
      const source = session.getShot(sourceShotId as ShotId)
      if (source?.sceneId !== roll.sceneId || (!source.assetId && !source.stageReferenceAssetId)) {
        throw new ScriptCommandError(`import_production_sketches: ${sourceShotId} has no sketch in this scene`)
      }
      const target = productionShotId === undefined ? undefined : byId.get(productionShotId as ProductionShotId)
      if (productionShotId !== undefined && !target) {
        throw new ScriptCommandError(`import_production_sketches: shot not found in roll: ${productionShotId}`)
      }
      if (target) {
        if (targeted.has(target.id)) {
          throw new ScriptCommandError(`import_production_sketches: multiple sketches target ${target.id}`)
        }
        targeted.add(target.id)
      }
      const linked = [...byId.values()].find((shot) => shot.sourceShotId === source.id)
      if (linked && source.stageReferenceAssetId && !linked.stageReferenceAssetId) {
        stills.set(linked.id, { stageReferenceAssetId: source.stageReferenceAssetId })
      }
      if (linked && linked.id !== target?.id) {
        if (!target) continue
        throw new ScriptCommandError(`import_production_sketches: ${source.id} is already linked to ${linked.id}`)
      }
      if (target && !source.assetId && (target.stageReferenceAssetId || productionShotImageState(session, target).configured)) {
        if (target.sourceShotId === source.id) continue
        throw new ScriptCommandError('import_production_sketches: use update_production_shot to bind a still to an existing image')
      }
      if (target && source.assetId) {
        if (target.sourceShotId === source.id && (
          wiredOpeningAssetId(session, target) === source.assetId ||
          (target.referenceFrameNodeIds === undefined && target.sketchSource?.kind === 'storyboard' &&
            target.imageAssetId === source.assetId)
        )) continue
        const { confirmation } = planProductionShotImage(
          session, target, ['import', source.id, source.assetId], confirmedImageRevision, ctx.offeredImageRevisions,
        )
        if (confirmation) replacements.push({ ...confirmation, sourceShotId, sourceAssetId: source.assetId })
      }
      if (!target && byId.size >= MAX_PRODUCTION_SHOTS_PER_ROLL) {
        throw new ScriptCommandError(`import_production_sketches: roll limit of ${MAX_PRODUCTION_SHOTS_PER_ROLL} shots reached`)
      }

      const shot: ProductionShot = {
        ...(target ?? {
          id: createId('pshot') as ProductionShotId,
          episodeId: roll.episodeId,
          sceneId: roll.sceneId,
          rollId: roll.id,
          order: nextOrder++,
          text: '',
          createdAt: Date.now(),
        }),
        ...(!target || isEmptyProductionShot(session, target) ? {
          text: source.description,
          ...(source.mentions ? { mentions: source.mentions } : {}),
        } : {}),
        sourceShotId: source.id,
        ...(!source.assetId ? { referenceFrameNodeIds: [] } : {}),
      }
      byId.set(shot.id, shot)
      updates.push({ shot, assetId: source.assetId })
      if (!target?.stageReferenceAssetId && source.stageReferenceAssetId) {
        stills.set(shot.id, {
          stageReferenceAssetId: source.stageReferenceAssetId,
          ...(!source.assetId ? { openingImageSource: 'stage' } : {}),
        })
      }
    }
    if (replacements.length) return productionShotImageConfirmation(roll.id, replacements, ctx.locale)
    const imports = updates.map(({ shot, assetId }) => assetId
      ? createProductionShotOpeningImage(shot, assetId)
      : { shot, nodes: [] })
    session.upsertProductionShotReferenceImages(roll.id, imports)
    for (const [shotId, reference] of stills) session.setShotStageReference(shotId, reference)
    return { rollId: roll.id, shotIds: [...new Set([...imports.map(({ shot }) => shot.id), ...stills.keys()])] }
  },

  update_production_shot: (ctx, input: ProductionShotUpdate) =>
    updateProductionShotInPlace(ctx, input),

  prepare_production_shot_image: (ctx, input: {
    shotId: string
    sceneId: string
    intent: readonly unknown[]
    confirmedImageRevision?: string
  }): ProductionShotImagePreparation => {
    const shot = ctx.session.getProductionShot(input.shotId as ProductionShotId)
    if (!shot?.rollId || shot.sceneId !== input.sceneId || !ctx.session.getProductionRoll(shot.rollId)) {
      throw new ScriptCommandError(pick({
        'zh-CN': '找不到该制片分镜，请用 get_production_rolls_by_scene 确认场次和 shotId。',
        en: 'Production shot not found. Confirm its scene and shotId with get_production_rolls_by_scene.',
      }, ctx.locale))
    }
    const { confirmation, expectedImageRevision } = planProductionShotImage(
      ctx.session, shot, input.intent, input.confirmedImageRevision, ctx.offeredImageRevisions,
    )
    return confirmation
      ? productionShotImageConfirmation(shot.rollId, [confirmation], ctx.locale)
      : { status: 'ready' as const, expectedImageRevision }
  },

  delete_production_shot: (ctx, input: { rollId: string; shotId: string }) => {
    const shot = ctx.session.getProductionShot(input.shotId as ProductionShotId)
    if (!shot || shot.rollId !== input.rollId || !ctx.session.getProductionRoll(shot.rollId)) {
      throw new ScriptCommandError('delete_production_shot failed: shot not found in roll')
    }
    ctx.session.deleteProductionShot(shot.id)
    return { shotId: shot.id, deleted: true }
  },

  update_storyboard_shot: (
    ctx,
    input: { shotId: string; description?: string; framing?: string; angle?: string; movement?: string; lens?: string; durationMs?: number; stageReferenceAssetId?: string | null },
  ) => {
    const shot = ctx.session.getShot(input.shotId as ShotId)
    if (!shot) {
      // 场次分镜与制片分镜都显示为“分镜卡”。模型拿到 pshot_ 时可能先误选
      // 本工具；文本更新语义一致，按 ID 转交制片更新，避免一次可完成的修改
      // 直接以 shot not found 失败。镜头参数只属于场次分镜，不能静默忽略。
      if (ctx.session.getProductionShot(input.shotId as ProductionShotId)) {
        const hasStoryboardOnlyField = input.framing !== undefined || input.angle !== undefined ||
          input.movement !== undefined || input.lens !== undefined || input.durationMs !== undefined ||
          input.stageReferenceAssetId !== undefined
        if (input.description === undefined || hasStoryboardOnlyField) throw productionShotRouteError(ctx.locale)
        return updateProductionShotInPlace(ctx, {
          shotId: input.shotId,
          description: input.description,
        })
      }
      throw shotNotFound('update_storyboard_shot', ctx.locale)
    }
    // 局部更新:assetId/canvas 坐标等未传字段原样保留——重建会丢镜头图。
    // 传了 description 就重解析 @角色 标记并整体替换 mentions。
    const parsed = input.description !== undefined ? parseShotDescription(ctx, input.description) : undefined
    if (parsed || input.framing !== undefined || input.angle !== undefined || input.movement !== undefined ||
        input.lens !== undefined || input.durationMs !== undefined) ctx.session.upsertShot({
      ...shot,
      ...(parsed ? { description: parsed.text, mentions: parsed.mentions } : {}),
      ...(input.framing !== undefined
        ? { framing: canonicalShotSetting('framing', input.framing) }
        : {}),
      ...(input.angle !== undefined ? { angle: canonicalShotSetting('angle', input.angle) } : {}),
      ...(input.movement !== undefined
        ? { movement: canonicalShotSetting('movement', input.movement) }
        : {}),
      ...(input.lens !== undefined ? { lens: canonicalShotSetting('lens', input.lens) } : {}),
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
    })
    if (input.stageReferenceAssetId !== undefined) {
      ctx.session.setShotStageReference(shot.id, { stageReferenceAssetId: input.stageReferenceAssetId })
    }
    return { updated: true, shotId: input.shotId, ...(input.stageReferenceAssetId !== undefined ? { stageReferenceAssetId: input.stageReferenceAssetId } : {}) }
  },

  delete_storyboard_shot: (ctx, input: { shotId: string }) => {
    const shot = ctx.session.getShot(input.shotId as ShotId)
    if (!shot) {
      throw shotNotFound('delete_storyboard_shot', ctx.locale)
    }
    // session.deleteShot 会重排同场景剩余镜头的 order。
    ctx.session.deleteShot(shot.id)
    return { deleted: true }
  },

  delete_storyboard_shots: (ctx, input: { sceneId: string }) => {
    const sceneId = input.sceneId as SceneId
    if (!ctx.session.getScene(sceneId)) throw new ScriptCommandError('delete_storyboard_shots failed: scene not found')
    // 批量清空:一次工具调用删整场,报数以本回执的 deleted 为准。
    const shots = ctx.session.getShotsByScene(sceneId)
    for (const shot of shots) ctx.session.deleteShot(shot.id)
    return { deleted: shots.length }
  },
}

export function executeScriptCommand(ctx: Ctx, name: ScriptCommandName, input: unknown): unknown {
  return executors[name](ctx, input as never)
}
