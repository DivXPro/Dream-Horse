import {
  bytesToBase64,
  createId,
  createMemoryEntityDictionary,
  diffBlockIndex,
  indexDramaBlocks,
  restoreDrama,
} from '@dreamloom/script-core'
import type { Character, Prop, Set, UpdateRow } from '@dreamloom/script-core'
import type { AgentLocale } from '../i18n/locale.js'
import { serialByKey } from '../serial-by-key.js'
import { executeScriptCommand } from './script-commands.js'
import { apiValue } from './tools/api.js'
import type { AgentApi } from './tools/api.js'
import type { ScriptToolExecutor } from './tools/script.js'

export function createScriptRunner() {
  const run = serialByKey()

  return function bindScriptTools(context: {
    dramaId: string
    agentApi: AgentApi
    locale: AgentLocale
    agentMessageId: string
    instruction?: string
    onHistoryError: (error: unknown) => void
  }): ScriptToolExecutor {
    const { dramaId, agentApi, locale, agentMessageId, instruction, onHistoryError } = context
    return (name, input) => run(dramaId, async () => {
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
      const commandContext = { session, dictionary, locale }
      if (name === 'read_script' || name === 'get_shots_by_scene' || name === 'get_production_rolls_by_scene' || name === 'check_production_stage') {
        return executeScriptCommand(commandContext, name, input)
      }

      const before = indexDramaBlocks(session)
      const baseVersion = session.getVersionBytes()
      const startedAt = Date.now()
      const output = executeScriptCommand(commandContext, name, input)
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
