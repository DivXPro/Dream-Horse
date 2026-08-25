import type {
  BlockId,
  CharacterId,
  EpisodeId,
  IntExt,
  LocationId,
  SceneId,
  SceneStatus,
} from './schema.js'
import { DEFAULT_CHARACTER_COLOR, createId } from './schema.js'
import type { EntityDictionary } from './entity-dictionary.js'
import type { WorkspaceSession } from './workspace.js'

export type CommandResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: 'NOT_FOUND' | 'INVALID_INPUT' }

export class CommandError extends Error {
  constructor(
    readonly code: 'NOT_FOUND' | 'INVALID_INPUT',
    message: string,
  ) {
    super(message)
    this.name = 'CommandError'
  }
}

/**
 * Create a location and associate it with the scene's `sceneHeading` block in
 * one observable Loro change. The dictionary write happens FIRST — if it throws,
 * the command aborts without writing a document reference. Validation happens
 * before any write; a failed validation throws `CommandError` without committing.
 */
export function createLocationAndAssignToScene(
  session: WorkspaceSession,
  dictionary: EntityDictionary,
  input: { sceneId: SceneId; name: string },
): LocationId {
  const name = input.name.trim()
  if (!name) throw new CommandError('INVALID_INPUT', 'location name is required')
  if (!session.getScene(input.sceneId)) {
    throw new CommandError('NOT_FOUND', `scene ${input.sceneId} not found`)
  }

  const locationId = createId('location') as LocationId
  dictionary.upsertLocation({ id: locationId, name, createdAt: Date.now() })
  session.transaction(() => {
    session.setSceneLocationRef(input.sceneId, locationId)
  }, 'createLocationAndAssignToScene')
  return locationId
}

/**
 * Create a character and assign it to an existing `characterCue` block in one
 * observable Loro change. The dictionary write happens FIRST — if it throws,
 * the command aborts without writing a document reference.
 */
export function createCharacterAndAssignCue(
  session: WorkspaceSession,
  dictionary: EntityDictionary,
  input: { blockId: BlockId; name: string },
): CommandResult<CharacterId> {
  const name = input.name.trim()
  if (!name) {
    return { ok: false, code: 'INVALID_INPUT' }
  }
  const block = session.getBlockNodeName(input.blockId)
  if (!block) {
    return { ok: false, code: 'NOT_FOUND' }
  }

  const characterId = createId('character') as CharacterId
  dictionary.upsertCharacter({ id: characterId, name, color: DEFAULT_CHARACTER_COLOR, createdAt: Date.now() })
  session.transaction(() => {
    // Assign the cue reference only when the target block is a character cue.
    if (block === 'characterCue') {
      session.setBlockCharacterRef(input.blockId, characterId)
    }
  }, 'createCharacterAndAssignCue')
  return { ok: true, value: characterId }
}

/**
 * Insert a new scene after an existing scene in an episode and register its
 * stable `sceneId` in one observable Loro change.
 */
export function createScene(
  session: WorkspaceSession,
  input: {
    episodeId: EpisodeId
    afterSceneId?: SceneId
    heading: { intExt: IntExt; timeOfDay: string; text?: string }
  },
): CommandResult<SceneId> {
  if (!session.getEpisodeIds().includes(input.episodeId)) {
    return { ok: false, code: 'NOT_FOUND' }
  }
  if (input.afterSceneId && !session.getScene(input.afterSceneId)) {
    return { ok: false, code: 'NOT_FOUND' }
  }

  let result: SceneId = '' as SceneId
  session.transaction(() => {
    result = session.insertSceneHeading({
      episodeId: input.episodeId,
      afterSceneId: input.afterSceneId,
      heading: input.heading,
    }).sceneId
  }, 'createScene')
  return { ok: true, value: result }
}

/**
 * Move a non-heading block into another scene. Requires the block to exist and
 * the destination scene to exist; the block keeps its stable `blockId`.
 */
export function moveBlock(
  session: WorkspaceSession,
  input: { blockId: BlockId; fromSceneId: SceneId; toSceneId: SceneId; afterBlockId?: BlockId },
): CommandResult<void> {
  const fromScene = session.getScene(input.fromSceneId)
  if (!fromScene) return { ok: false, code: 'NOT_FOUND' }
  if (!session.getScene(input.toSceneId)) return { ok: false, code: 'NOT_FOUND' }
  const blockType = session.getBlockNodeName(input.blockId)
  if (!blockType) return { ok: false, code: 'NOT_FOUND' }
  if (blockType === 'sceneHeading') return { ok: false, code: 'INVALID_INPUT' }

  session.transaction(() => {
    session.moveBlockNode(input.blockId, input.toSceneId, input.afterBlockId)
  }, 'moveBlock')
  return { ok: true, value: undefined }
}

export function setSceneStatus(
  session: WorkspaceSession,
  input: { sceneId: SceneId; status: SceneStatus },
): CommandResult<void> {
  if (!session.getScene(input.sceneId)) {
    return { ok: false, code: 'NOT_FOUND' }
  }
  session.transaction(() => {
    session.setSceneStatusRef(input.sceneId, input.status)
  }, 'setSceneStatus')
  return { ok: true, value: undefined }
}

/**
 * Create an episode with one blank scene (sceneHeading + empty action block)
 * in one observable Loro change. The episode id is a random-suffix id like
 * every other runtime-created row; the caller owns the default title.
 */
export function createEpisode(
  session: WorkspaceSession,
  input: { title: string },
): EpisodeId {
  const title = input.title.trim()
  if (!title) throw new CommandError('INVALID_INPUT', 'episode title is required')
  let episodeId: EpisodeId = '' as EpisodeId
  session.transaction(() => {
    episodeId = session.createEpisodeTree({ title }).episodeId
  }, 'createEpisode')
  return episodeId
}

/** Rename an episode in one observable Loro change. */
export function renameEpisode(
  session: WorkspaceSession,
  input: { episodeId: EpisodeId; title: string },
): void {
  const title = input.title.trim()
  if (!title) throw new CommandError('INVALID_INPUT', 'episode title is required')
  if (!session.getEpisodeIds().includes(input.episodeId)) {
    throw new CommandError('NOT_FOUND', `episode ${input.episodeId} not found`)
  }
  session.transaction(() => {
    session.renameEpisodeMeta({ episodeId: input.episodeId, title })
  }, 'renameEpisode')
}

/**
 * Delete an episode and all of its blocks in one observable Loro change.
 * Entity rows (characters/locations) are workspace-level and untouched. The
 * last remaining episode cannot be deleted — this guard lives in the command,
 * not the UI.
 */
export function deleteEpisode(
  session: WorkspaceSession,
  input: { episodeId: EpisodeId },
): void {
  if (!session.getEpisodeIds().includes(input.episodeId)) {
    throw new CommandError('NOT_FOUND', `episode ${input.episodeId} not found`)
  }
  if (session.getEpisodeIds().length <= 1) {
    throw new CommandError('INVALID_INPUT', 'cannot delete the last episode')
  }
  session.transaction(() => {
    session.deleteEpisodeTree(input.episodeId)
  }, 'deleteEpisode')
}

export function undo(session: WorkspaceSession): boolean {
  return session.undo()
}

export function redo(session: WorkspaceSession): boolean {
  return session.redo()
}
