import {
  appendBlocks,
  createCharacterAndAssignCue,
  createId,
  createScene,
  deleteBlock,
  moveBlock,
  parseMentionMarkers,
  pickCharacterColor,
  ROLL_MAX_SEC,
  setSceneOmitted,
  updateBlockText,
  updateBlockTextRange,
} from '@dreamloom/script-core'
import type {
  AppendBlockInput,
  BlockId,
  EpisodeId,
  EntityDictionary,
  InlineMention,
  IntExt,
  ProductionShot,
  SceneId,
  Shot,
  ShotId,
} from '@dreamloom/script-core'
import type { AppRuntime } from '../runtime.js'
import type { TFunction } from 'i18next'
import { errorText, UiError } from '@/i18n/ui-error.js'
import { displayBlockText } from '../lib/script-block-text.js'
import { canonicalShotSetting } from '../components/shot-settings-labels.js'

type Ctx = { session: AppRuntime['session']; dictionary: EntityDictionary }

/**
 * Names of the client-executed script tools (declared schema-only on the
 * server in apps/server/src/agent/tools/script.ts). ChatPanel uses this set
 * to tell client tools apart from server-executed ones: ai v7's onToolCall
 * fires for BOTH, and only these names may be dispatched locally.
 */
export const CLIENT_TOOL_NAMES: ReadonlySet<string> = new Set([
  'read_script',
  'create_scene',
  'append_blocks',
  'update_block',
  'update_block_range',
  'delete_block',
  'create_character_cue',
  'set_scene_omitted',
  'move_block',
  'get_shots_by_scene',
  'create_storyboard_shots',
  'create_production_shots',
  'update_storyboard_shot',
  'delete_storyboard_shot',
  'delete_storyboard_shots',
])

/**
 * Shot descriptions carry `@真名` markers for character mentions. Parse them
 * into zero-width mention atoms; unknown names are rejected (先建后用) so the
 * agent creates the character first instead of writing a dangling reference.
 * The message is a UiError: it lands in the chat transcript (ToolCard renders
 * the tool error), so the copy resolves at render time in the active UI
 * language via errorText().
 */
function parseShotDescription(ctx: Ctx, description: string): { text: string; mentions: InlineMention[] } {
  const parsed = parseMentionMarkers(description, ctx.dictionary.getCharacters())
  if (parsed.unknownNames.length > 0) {
    throw new UiError('agent.toolError.unknownMention', { names: parsed.unknownNames })
  }
  return { text: parsed.text, mentions: parsed.mentions }
}

/** Structured projection of the script for the LLM (read_script output). */
function readScript(ctx: Ctx, episodeId?: string) {
  const episodeIds = (episodeId ? [episodeId as EpisodeId] : ctx.session.getEpisodeIds())
    .filter((id) => ctx.session.getEpisodeTitle(id) !== undefined)
  return {
    episodes: episodeIds.map((id) => ({
      episodeId: id,
      title: ctx.session.getEpisodeTitle(id) ?? '',
      scenes: projectScenes(ctx, id),
    })),
  }
}

type SceneDigest = {
  sceneId: string
  heading: string
  omitted: boolean
  blocks: { blockId: string; type: string; text: string }[]
}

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

const executors: Record<string, (ctx: Ctx, input: never) => unknown> = {
  read_script: (ctx, input: { episodeId?: string }) => readScript(ctx, input.episodeId),

  create_scene: (ctx, input: { episodeId: string; afterSceneId?: string; intExt: IntExt; timeOfDay: string; location?: string }) => {
    const result = createScene(ctx.session, {
      episodeId: input.episodeId as EpisodeId,
      ...(input.afterSceneId ? { afterSceneId: input.afterSceneId as SceneId } : {}),
      heading: { intExt: input.intExt, timeOfDay: input.timeOfDay, ...(input.location ? { location: input.location } : {}) },
    }, ctx.dictionary)
    if (!result.ok) throw new Error(`create_scene failed: ${result.code}`)
    return { sceneId: result.value }
  },

  create_character_cue: (ctx, input: { blockId: string; name: string; color?: string }) => {
    const result = createCharacterAndAssignCue(ctx.session, ctx.dictionary, {
      blockId: input.blockId as BlockId,
      name: input.name,
      // 未指定时随机分配一个未被占用的预设色,保证角色卡颜色可区分。
      color: input.color ?? pickCharacterColor(ctx.dictionary.getCharacters().map((c) => c.color)),
    })
    if (!result.ok) throw new Error(`create_character_cue failed: ${result.code}`)
    return { characterId: result.value }
  },

  append_blocks: (ctx, input: { sceneId: string; afterBlockId?: string; blocks: AppendBlockInput[] }) => {
    const result = appendBlocks(ctx.session, ctx.dictionary, {
      sceneId: input.sceneId as SceneId,
      ...(input.afterBlockId ? { afterBlockId: input.afterBlockId as BlockId } : {}),
      blocks: input.blocks,
    })
    if (!result.ok) throw new Error(`append_blocks failed: ${result.code}`)
    return result.value
  },

  update_block: (ctx, input: { blockId: string; text: string }) => {
    const result = updateBlockText(ctx.session, { blockId: input.blockId as BlockId, text: input.text })
    if (!result.ok) throw new Error(`update_block failed: ${result.code}`)
    return { blockId: input.blockId, updated: true }
  },

  update_block_range: (ctx, input: { blockId: string; from: number; to: number; text: string }) => {
    const result = updateBlockTextRange(ctx.session, {
      blockId: input.blockId as BlockId,
      from: input.from,
      to: input.to,
      text: input.text,
    })
    if (!result.ok) throw new Error(`update_block_range failed: ${result.code}`)
    return { blockId: input.blockId, from: input.from, to: input.to, updated: true }
  },

  delete_block: (ctx, input: { blockId: string }) => {
    const result = deleteBlock(ctx.session, input.blockId as BlockId)
    if (!result.ok) throw new Error(`delete_block failed: ${result.code}`)
    return { blockId: input.blockId, deleted: true }
  },

  set_scene_omitted: (ctx, input: { sceneId: string; omitted: boolean }) => {
    const result = setSceneOmitted(ctx.session, { sceneId: input.sceneId as SceneId, omitted: input.omitted })
    if (!result.ok) throw new Error(`set_scene_omitted failed: ${result.code}`)
    return { sceneId: input.sceneId, omitted: input.omitted }
  },

  move_block: (ctx, input: { blockId: string; fromSceneId: string; toSceneId: string; afterBlockId?: string }) => {
    const result = moveBlock(ctx.session, {
      blockId: input.blockId as BlockId,
      fromSceneId: input.fromSceneId as SceneId,
      toSceneId: input.toSceneId as SceneId,
      ...(input.afterBlockId ? { afterBlockId: input.afterBlockId as BlockId } : {}),
    })
    if (!result.ok) throw new Error(`move_block failed: ${result.code}`)
    return { moved: true }
  },

  get_shots_by_scene: (ctx, input: { sceneId: string }) => ({
    shots: ctx.session.getShotsByScene(input.sceneId as SceneId),
  }),

  create_storyboard_shots: (ctx, input: { episodeId: string; sceneId: string; shots: StoryboardShotInput[] }) => {
    const sceneId = input.sceneId as SceneId
    if (!ctx.session.getScene(sceneId)) throw new Error(`create_storyboard_shots failed: scene not found`)
    let order = ctx.session.getShotsByScene(sceneId).length
    const shotIds: string[] = []
    for (const s of input.shots) {
      const parsed = parseShotDescription(ctx, s.description)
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

  create_production_shots: (
    ctx,
    input: { rollId: string; shots: { description: string; durationMs: number }[] },
  ) => {
    const rollId = input.rollId as NonNullable<ProductionShot['rollId']>
    const roll = ctx.session.getProductionRoll(rollId)
    if (!roll) throw new Error('create_production_shots failed: roll not found')
    // 先完整解析再写入:任一未知 @角色 都不得留下半批分镜或悬空引用。
    const parsedShots = input.shots.map((shot) => parseShotDescription(ctx, shot.description))
    const existingShots = ctx.session.getProductionShotsByRoll(rollId)
    const budgetMs = (roll.budgetSec ?? ROLL_MAX_SEC) * 1000
    const existingMs = existingShots.reduce((total, shot) => total + (shot.durationMs ?? 0), 0)
    const incomingMs = input.shots.reduce((total, shot) => total + shot.durationMs, 0)
    if (existingMs + incomingMs > budgetMs) {
      const totalSec = (existingMs + incomingMs) / 1000
      const budgetSec = budgetMs / 1000
      throw new UiError('agent.toolError.rollBudgetExceeded', { totalSec, budgetSec })
    }
    let order = existingShots.length
    const shotIds: string[] = []
    input.shots.forEach((shot, index) => {
      const parsed = parsedShots[index]!
      const productionShot: ProductionShot = {
        id: createId('pshot') as ProductionShot['id'],
        episodeId: roll.episodeId,
        sceneId: roll.sceneId,
        rollId,
        order: order++,
        text: parsed.text,
        ...(parsed.mentions.length > 0 ? { mentions: parsed.mentions } : {}),
        durationMs: shot.durationMs,
        createdAt: Date.now(),
      }
      ctx.session.upsertProductionShot(productionShot)
      shotIds.push(productionShot.id)
    })
    return { shotIds }
  },

  update_storyboard_shot: (
    ctx,
    input: { shotId: string; description?: string; framing?: string; angle?: string; movement?: string; lens?: string; durationMs?: number },
  ) => {
    const shot = ctx.session.getShot(input.shotId as ShotId)
    if (!shot) {
      throw new UiError('agent.toolError.shotNotFound', { tool: 'update_storyboard_shot' })
    }
    // 局部更新:assetId/canvas 坐标等未传字段原样保留——重建会丢镜头图。
    // 传了 description 就重解析 @角色 标记并整体替换 mentions。
    const parsed = input.description !== undefined ? parseShotDescription(ctx, input.description) : undefined
    ctx.session.upsertShot({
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
    return { updated: true, shotId: input.shotId }
  },

  delete_storyboard_shot: (ctx, input: { shotId: string }) => {
    const shot = ctx.session.getShot(input.shotId as ShotId)
    if (!shot) {
      throw new UiError('agent.toolError.shotNotFound', { tool: 'delete_storyboard_shot' })
    }
    // session.deleteShot 会重排同场景剩余镜头的 order。
    ctx.session.deleteShot(shot.id)
    return { deleted: true }
  },

  delete_storyboard_shots: (ctx, input: { sceneId: string }) => {
    const sceneId = input.sceneId as SceneId
    if (!ctx.session.getScene(sceneId)) throw new Error(`delete_storyboard_shots failed: scene not found`)
    // 批量清空:一次工具调用删整场,报数以本回执的 deleted 为准。
    const shots = ctx.session.getShotsByScene(sceneId)
    for (const shot of shots) ctx.session.deleteShot(shot.id)
    return { deleted: shots.length }
  },
}

/**
 * Execute a client-side (script document) tool against the live drama.
 * All document writes go through DramaSession/commands (session-side Loro
 * writes, not PM transactions). The editor's session-write bridge
 * (script-react script-commands.ts) picks these up by commit origin and
 * rebuilds the mounted editor, so they appear instantly and join the Loro
 * undo stack. User-facing failures throw UiError; the chat surface resolves
 * them with errorText(err, t) so the transcript follows the UI language.
 *
 * `turn` marks the call as agent-authored: the history recorder then tags the
 * batch it produces with the assistant message that asked for it. The turn is
 * closed in `finally` so a failing tool cannot leave it open for the next
 * (manual) write.
 */
export async function dispatchClientToolCall(
  runtime: AppRuntime,
  toolName: string,
  input: unknown,
  turn?: { agentMessageId?: string; instruction?: string },
): Promise<unknown> {
  if (!CLIENT_TOOL_NAMES.has(toolName)) throw new Error(`unknown client tool: ${toolName}`)
  const executor = executors[toolName]
  if (!executor) throw new Error(`unknown client tool: ${toolName}`)
  const history = runtime.history
  const tracked = history && turn ? history : null
  tracked?.beginAgentTurn({
    source: 'agent',
    toolName,
    ...(turn?.agentMessageId ? { agentMessageId: turn.agentMessageId } : {}),
    ...(turn?.instruction ? { instruction: turn.instruction } : {}),
  })
  try {
    return await (executor as (ctx: Ctx, input: never) => Promise<unknown> | unknown)(
      { session: runtime.session, dictionary: runtime.entityStore },
      input as never,
    )
  } finally {
    await tracked?.endAgentTurn()
  }
}

/**
 * Tool-error transcript text for the chat surface: UiError resolves via t(),
 * other errors pass through untouched. Array params (the unknownMention names
 * list) are joined explicitly with the locale separator — i18next array
 * interpolation only joins with a default comma, which lost the zh「、@」/
 * en「, @」semantics.
 */
export function toolErrorText(err: unknown, t: TFunction): string {
  if (err instanceof UiError && err.params && Object.values(err.params).some(Array.isArray)) {
    const joiner = t('agent.toolError.nameJoiner')
    const joined = Object.fromEntries(
      Object.entries(err.params).map(([key, value]) => [
        key,
        Array.isArray(value) ? value.join(joiner) : value,
      ]),
    )
    return t(err.i18nKey, joined)
  }
  return errorText(err, t)
}
