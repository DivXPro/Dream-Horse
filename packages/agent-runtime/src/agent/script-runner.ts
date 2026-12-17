import {
  bytesToBase64,
  createId,
  createMemoryEntityDictionary,
  diffBlockIndex,
  indexDramaBlocks,
  restoreDrama,
} from '@dreamloom/script-core'
import type { Character, DramaSession, EpisodeId, Prop, Set, UpdateRow } from '@dreamloom/script-core'
import type { AgentLocale } from '../i18n/locale.js'
import { serialByKey } from '../serial-by-key.js'
import { pick } from '../i18n/localized.js'
import { executeInteractiveCommand } from './interactive-script-commands.js'
import { executeScriptCommand, ScriptCommandError } from './script-commands.js'
import { apiValue } from './tools/api.js'
import type { AgentApi, EpisodeOutline } from './tools/api.js'
import { isInteractiveToolName } from './tools/interactive.js'
import type { AssetCatalog } from './tools/registry.js'
import { isScriptOutlineToolName } from './tools/script.js'
import type { ScriptOutlineToolName, ScriptToolExecutor } from './tools/script.js'

export function createScriptRunner() {
  const run = serialByKey()

  return function bindScriptTools(context: {
    dramaId: string
    agentApi: AgentApi
    listAssets?: AssetCatalog
    locale: AgentLocale
    agentMessageId: string
    instruction?: string
    offeredImageRevisions?: ReadonlySet<string>
    onHistoryError: (error: unknown) => void
  }): ScriptToolExecutor {
    const { dramaId, agentApi, listAssets, locale, agentMessageId, instruction, offeredImageRevisions, onHistoryError } = context
    return (name, input) => run(dramaId, async () => {
      const episodeOperation = name === 'create_episode' || name === 'update_episode' || name === 'delete_episode'
      const interactiveOperation = isInteractiveToolName(name)
      const outlineOperation = isScriptOutlineToolName(name)
      const medium = episodeOperation || outlineOperation || interactiveOperation
        ? apiValue(await agentApi.getDramaMedium(), locale)
        : undefined
      if (interactiveOperation && medium !== 'interactive') {
        throw new ScriptCommandError(pick({
          'zh-CN': '剧情流程工具仅适用于互动影游项目。',
          en: 'Story-flow tools are available only in interactive film projects.',
        }, locale))
      }
      if (!interactiveOperation && (medium === 'film' || medium === 'interactive')) {
        throw new ScriptCommandError(pick(medium === 'interactive' ? {
          'zh-CN': '交互剧本使用一份连续稿，没有剧集和分集大纲。',
          en: 'Interactive screenplays use one continuous draft without episodes or episode outlines.',
        } : {
          'zh-CN': episodeOperation
            ? '电影剧目不支持新增、修改或删除剧集。'
            : '电影剧目没有分集大纲。',
          en: episodeOperation
            ? 'Film projects do not support adding, updating, or deleting episodes.'
            : 'Film projects do not have episode outlines.',
        }, locale))
      }
      const needsCharacters = name === 'read_script' || name === 'append_blocks' || name === 'create_character_cue'
        || name === 'create_storyboard_shots' || name === 'create_production_shots' || name === 'update_storyboard_shot'
        || name === 'update_production_shot'
      let recoveryUpdate: Uint8Array | undefined
      const [session, characters, sets, props] = await Promise.all([
        restoreDrama(agentApi.scriptStore, dramaId, (bytes) => { recoveryUpdate = bytes }),
        needsCharacters ? agentApi.listCharacters().then((result) => apiValue(result, locale)) : [],
        name === 'create_scene' ? agentApi.listSets().then((result) => apiValue(result, locale)) : [],
        name === 'read_script' ? agentApi.listProps().then((result) => apiValue(result, locale)) : [],
      ])
      const dictionary = createMemoryEntityDictionary({
        characters: byId(characters),
        sets: byId(sets),
        props: byId(props),
      })
      const commandContext = { session, dictionary, locale, ...(offeredImageRevisions ? { offeredImageRevisions } : {}) }
      const interactiveContext = { session, agentApi, listAssets, locale }
      if (outlineOperation) {
        return executeOutlineCommand(name, input, { session, agentApi, locale })
      }
      if (name === 'read_interactive_flow' || name === 'prepare_interactive_trial') {
        return executeInteractiveCommand(interactiveContext, name, input)
      }
      if (name === 'read_script' || name === 'get_shots_by_scene' || name === 'get_production_rolls_by_scene'
        || name === 'check_production_stage' || name === 'prepare_production_shot_image') {
        return executeScriptCommand(commandContext, name, input)
      }
      if (name === 'update_production_shot' || name === 'update_storyboard_shot') {
        const { imageAssetId, stageReferenceAssetId } = input as { imageAssetId?: string; stageReferenceAssetId?: string | null }
        const assetIds = new Set([name === 'update_production_shot' ? imageAssetId : undefined, stageReferenceAssetId])
        for (const assetId of assetIds) {
          if (assetId == null) continue
          const assets = await listAssets?.({ id: assetId })
          if (!assets?.some(({ id, mimeType }) => id === assetId && mimeType.startsWith('image/'))) {
            throw new ScriptCommandError(pick({
              'zh-CN': `找不到当前剧目的图片资产 ${assetId}，请用 list_assets 核对。`,
              en: `Image asset ${assetId} was not found in this drama. Verify it with list_assets.`,
            }, locale))
          }
        }
      }

      const before = episodeOperation || interactiveOperation ? undefined : indexDramaBlocks(session)
      const baseVersion = session.getVersionBytes()
      const startedAt = Date.now()
      const output = interactiveOperation
        ? await executeInteractiveCommand(interactiveContext, name, input)
        : executeScriptCommand(commandContext, name, input)
      for (const character of dictionary.getCharacters()) {
        if (!characters.some(({ id }) => id === character.id)) {
          apiValue(await agentApi.upsertCharacter(character), locale)
        }
      }
      for (const set of dictionary.getSets()) {
        if (!sets.some(({ id }) => id === set.id)) {
          apiValue(await agentApi.upsertSet(set), locale)
        }
      }

      const version = bytesToBase64(session.getVersionBytes())
      const encodedBaseVersion = bytesToBase64(baseVersion)
      if (version === encodedBaseVersion) return output
      const finishedAt = Date.now()
      const updates: UpdateRow[] = [
        { dramaId, sequence: 0, bytes: session.exportUpdateFrom(baseVersion), createdAt: finishedAt },
      ]
      if (recoveryUpdate) {
        updates.unshift({ dramaId, sequence: 0, bytes: recoveryUpdate, createdAt: startedAt })
      }
      await agentApi.scriptStore.appendUpdates(dramaId, updates)
      if (name === 'delete_episode') {
        await agentApi.deleteEpisodeOutline((output as { episodeId: string }).episodeId).catch(() => undefined)
      }
      if (!before) return output

      const batches = [...indexDramaBlocks(session)].flatMap(([episodeId, after]) => {
        const edits = diffBlockIndex(before.get(episodeId) ?? new Map(), after)
        return edits.length === 0 ? [] : [{
          id: createId('batch'),
          episodeId,
          source: 'agent',
          agentMessageId,
          instruction,
          toolName: name,
          baseVersion: encodedBaseVersion,
          version,
          startedAt,
          finishedAt,
          complete: true,
          events: edits.map((edit, sequence) => ({
            id: createId('event'),
            blockId: edit.blockId,
            sceneId: edit.after?.sceneId ?? edit.before?.sceneId ?? null,
            kind: edit.kind,
            beforeJson: edit.before ? JSON.stringify(edit.before) : null,
            afterJson: edit.after ? JSON.stringify(edit.after) : null,
            sequence,
          })),
        }]
      })
      if (batches.length > 0) {
        try {
          apiValue(await agentApi.postScriptHistory(batches), locale)
        } catch (error) {
          onHistoryError(error)
        }
      }
      return output
    })
  }
}

function byId<Entity extends Character | Set | Prop>(entities: Entity[]): Record<string, Entity> {
  return Object.fromEntries(entities.map((entity) => [entity.id, entity]))
}

async function executeOutlineCommand(
  name: ScriptOutlineToolName,
  input: unknown,
  context: {
    session: DramaSession
    agentApi: AgentApi
    locale: AgentLocale
  },
) {
  const { session, agentApi, locale } = context
  const outlines = apiValue(await agentApi.listEpisodeOutlines(), locale)
  const byEpisode = new Map(outlines.map((outline) => [outline.episodeId, outline]))
  const episodeIds = session.getEpisodeIds()

  if (name === 'read_episode_outlines') {
    const requested = (input as { episodeId?: string }).episodeId
    if (requested !== undefined && !episodeIds.includes(requested as EpisodeId)) {
      throw episodeNotFound(locale)
    }
    return {
      outlines: (requested ? [requested] : episodeIds).map((episodeId) => ({
        episodeId,
        title: session.getEpisodeTitle(episodeId as EpisodeId) ?? '',
        ...outlineFields(byEpisode.get(episodeId)),
      })),
    }
  }

  const { episodeId } = input as { episodeId: string }
  if (!episodeIds.includes(episodeId as EpisodeId)) throw episodeNotFound(locale)
  const title = session.getEpisodeTitle(episodeId as EpisodeId) ?? ''

  if (name === 'delete_episode_outline') {
    const existed = byEpisode.has(episodeId)
    if (!existed) return { episodeId, title, deleted: false }
    apiValue(await agentApi.deleteEpisodeOutline(episodeId), locale)
    return { episodeId, title, deleted: true }
  }

  const body = input as { episodeId: string; synopsis: string; durationMinutes?: number | null }
  if (typeof body.synopsis !== 'string') throw new ScriptCommandError('update_episode_outline failed: synopsis is required')
  const durationMinutes = body.durationMinutes === undefined
    ? byEpisode.get(episodeId)?.durationMinutes ?? null
    : body.durationMinutes
  apiValue(await agentApi.saveEpisodeOutline(episodeId, { synopsis: body.synopsis, durationMinutes }), locale)
  return {
    episodeId,
    title,
    synopsis: body.synopsis,
    durationMinutes,
    updated: true,
  }
}

function outlineFields(outline: EpisodeOutline | undefined) {
  return {
    synopsis: outline?.synopsis ?? '',
    durationMinutes: outline?.durationMinutes ?? null,
    updatedAt: outline?.updatedAt ?? null,
  }
}

function episodeNotFound(locale: AgentLocale) {
  return new ScriptCommandError(pick({
    'zh-CN': '找不到该剧集，请先用 read_script 确认 episodeId。',
    en: 'Episode not found; use read_script to confirm the episodeId.',
  }, locale))
}
