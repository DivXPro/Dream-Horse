import type {
  BlockId,
  CharacterId,
  EpisodeId,
  IntExt,
  SetId,
  SceneId,
  ScriptNode,
  TransitionKind,
} from './schema.js'
import { DEFAULT_CHARACTER_COLOR, INTERACTIVE_SCRIPT_ID, createId, pickCharacterColor } from './schema.js'
import type { EntityDictionary } from './entity-dictionary.js'
import type { DramaSession } from './drama.js'
import { isChoiceBoundary } from './choice-groups.js'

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
 * Create a set and associate it with the scene's `sceneHeading` block in
 * one observable Loro change. The dictionary write happens FIRST — if it throws,
 * the command aborts without writing a document reference. Validation happens
 * before any write; a failed validation throws `CommandError` without committing.
 */
export function createSetAndAssignToScene(
  session: DramaSession,
  dictionary: EntityDictionary,
  input: { sceneId: SceneId; name: string },
): SetId {
  const name = input.name.trim()
  if (!name) throw new CommandError('INVALID_INPUT', 'set name is required')
  if (!session.getScene(input.sceneId)) {
    throw new CommandError('NOT_FOUND', `scene ${input.sceneId} not found`)
  }

  const setId = createId('set') as SetId
  dictionary.upsertSet({ id: setId, name, createdAt: Date.now() })
  session.transaction(() => {
    session.setSceneSetRef(input.sceneId, setId)
  }, 'createSetAndAssignToScene')
  return setId
}

/**
 * Create a character and assign it to an existing `characterCue` block in one
 * observable Loro change. The dictionary write happens FIRST — if it throws,
 * the command aborts without writing a document reference.
 */
export function createCharacterAndAssignCue(
  session: DramaSession,
  dictionary: EntityDictionary,
  input: { blockId: BlockId; name: string; color?: string },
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
  // color 由调用方决定(PI/导入器传随机未占用预设名);缺省回落默认色。
  dictionary.upsertCharacter({
    id: characterId,
    name,
    color: input.color ?? DEFAULT_CHARACTER_COLOR,
    createdAt: Date.now(),
  })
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
 *
 * `heading.set`(配合 `dictionary`)把场景关联到布景字典:精确名匹配
 * 已有布景则复用,否则新建(字典写入先于文档写入);标题文本重写为规范的
 * 可解析形式(`内. 仓库 - 夜`),与编辑器里手动编辑标题的落盘形态一致。
 * 只给 `heading.text` 时保留旧行为:文本原样落盘、不关联布景。
 */
export function createScene(
  session: DramaSession,
  input: {
    episodeId: EpisodeId
    afterSceneId?: SceneId
    reuseEmptyOpening?: boolean
    heading: { intExt: IntExt; timeOfDay: string; text?: string; set?: string }
  },
  dictionary?: EntityDictionary,
): CommandResult<SceneId> {
  if (!session.getEpisodeIds().includes(input.episodeId)) {
    return { ok: false, code: 'NOT_FOUND' }
  }
  if (input.afterSceneId && !session.getScene(input.afterSceneId)) {
    return { ok: false, code: 'NOT_FOUND' }
  }

  let openingScene: Extract<ScriptNode, { type: 'sceneHeading' }> | undefined
  if (input.reuseEmptyOpening && !input.afterSceneId) {
    const nodes = session.getEpisodeBlocks(input.episodeId)
    const [heading, action] = nodes
    if (
      heading?.type === 'sceneHeading' && heading.intExt === 'INT' && !heading.omitted &&
      !heading.setId && !heading.timeOfDay.trim() && !heading.text.trim() &&
      (nodes.length === 1 || (nodes.length === 2 && isEmptyAction(action)))
    ) {
      openingScene = heading
    }
  }
  if (!openingScene && input.episodeId === INTERACTIVE_SCRIPT_ID && session.getInteractiveProject()) {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  let setId: SetId | null = null
  let text = input.heading.text ?? ''
  const setName = input.heading.set?.trim() ?? ''
  if (setName && dictionary) {
    const existing = dictionary.getSets().find((l) => l.name === setName)
    if (existing) {
      setId = existing.id
    } else {
      setId = createId('set') as SetId
      dictionary.upsertSet({ id: setId, name: setName, createdAt: Date.now() })
    }
    text = formatSceneHeadingText(input.heading.intExt, setName, input.heading.timeOfDay)
  } else if (setName) {
    text = setName
  }

  if (openingScene) {
    const heading = openingScene
    session.transaction(() => {
      session.replaceSceneHeading({ ...heading, intExt: input.heading.intExt, timeOfDay: input.heading.timeOfDay, setId, text })
    }, 'createScene')
    return { ok: true, value: heading.sceneId }
  }

  let result: SceneId = '' as SceneId
  session.transaction(() => {
    result = session.insertSceneHeading({
      episodeId: input.episodeId,
      afterSceneId: input.afterSceneId,
      heading: { intExt: input.heading.intExt, timeOfDay: input.heading.timeOfDay, text, setId },
    }).sceneId
  }, 'createScene')
  return { ok: true, value: result }
}

/** 规范标题文本用的短内外景标记(与 script-react 的 shortIntExt 一致)。 */
const INT_EXT_SHORT_MARKER: Record<IntExt, string> = {
  INT: '内',
  EXT: '外',
  INT_EXT: '内外',
  EXT_INT: '外内',
}

export function formatSceneHeadingText(intExt: IntExt, location: string, timeOfDay: string): string {
  return `${INT_EXT_SHORT_MARKER[intExt]}. ${location} - ${timeOfDay}`
}

function isEmptyAction(node: ScriptNode | undefined): node is Extract<ScriptNode, { type: 'action' }> {
  return node?.type === 'action' && !node.text.trim() && !node.mentions?.length
}

/**
 * Move a non-heading block into another scene. Requires the block to exist and
 * the destination scene to exist; the block keeps its stable `blockId`.
 */
export function moveBlock(
  session: DramaSession,
  input: { blockId: BlockId; fromSceneId: SceneId; toSceneId: SceneId; afterBlockId?: BlockId },
): CommandResult<void> {
  const fromScene = session.getScene(input.fromSceneId)
  if (!fromScene) return { ok: false, code: 'NOT_FOUND' }
  if (!session.getScene(input.toSceneId)) return { ok: false, code: 'NOT_FOUND' }
  const blockType = session.getBlockNodeName(input.blockId)
  if (!blockType) return { ok: false, code: 'NOT_FOUND' }
  if (blockType === 'sceneHeading' || isChoiceBoundary(blockType)) {
    return { ok: false, code: 'INVALID_INPUT' }
  }
  if (input.afterBlockId && session.getBlockNodeName(input.afterBlockId) === 'choiceGroup') {
    return { ok: false, code: 'INVALID_INPUT' }
  }

  session.transaction(() => {
    session.moveBlockNode(input.blockId, input.toSceneId, input.afterBlockId)
  }, 'moveBlock')
  return { ok: true, value: undefined }
}

/** Replace an ordinary content block's text while preserving its stable block ID. */
export function updateBlockText(
  session: DramaSession,
  input: { blockId: BlockId; text: string },
): CommandResult<void> {
  const blockType = session.getBlockNodeName(input.blockId)
  if (!blockType) return { ok: false, code: 'NOT_FOUND' }
  if (
    blockType === 'sceneHeading' || blockType === 'characterCue' ||
    blockType === 'choiceJoin' || blockType === 'jump' || input.text.trim().length === 0
  ) {
    return { ok: false, code: 'INVALID_INPUT' }
  }
  session.transaction(() => {
    session.setBlockText(input.blockId, input.text)
  }, 'updateBlockText')
  return { ok: true, value: undefined }
}

/**
 * Replace `[from, to)` of an ordinary content block. The rest of the block is
 * left byte-for-byte intact, including inline mentions outside the range.
 */
export function updateBlockTextRange(
  session: DramaSession,
  input: { blockId: BlockId; from: number; to: number; text: string },
): CommandResult<void> {
  return updateBlockTextRanges(session, [input])
}

export function updateBlockTextRanges(
  session: DramaSession,
  ranges: readonly { blockId: BlockId; from: number; to: number; text: string }[],
): CommandResult<void> {
  const blockIds = new Set<BlockId>()
  for (const { blockId, from, to, text } of ranges) {
    const blockType = session.getBlockNodeName(blockId)
    const blockText = session.getBlockText(blockId)
    if (!blockType || blockText === undefined) return { ok: false, code: 'NOT_FOUND' }
    if (
      blockIds.has(blockId) ||
      blockType === 'sceneHeading' ||
      blockType === 'characterCue' ||
      blockType === 'choiceJoin' ||
      blockType === 'jump' ||
      text.trim().length === 0 ||
      !Number.isInteger(from) ||
      !Number.isInteger(to) ||
      from < 0 ||
      to < from ||
      to > blockText.length
    ) {
      return { ok: false, code: 'INVALID_INPUT' }
    }
    blockIds.add(blockId)
  }
  if (ranges.length > 0) session.replaceBlockTextRanges(ranges)
  return { ok: true, value: undefined }
}

/** Delete an ordinary content block. Scene headings require a separate cascade-aware command. */
export function deleteBlock(session: DramaSession, blockId: BlockId): CommandResult<void> {
  const blockType = session.getBlockNodeName(blockId)
  if (!blockType) return { ok: false, code: 'NOT_FOUND' }
  if (blockType === 'sceneHeading' || isChoiceBoundary(blockType)) {
    return { ok: false, code: 'INVALID_INPUT' }
  }
  session.transaction(() => {
    session.deleteBlockNode(blockId)
  }, 'deleteBlock')
  return { ok: true, value: undefined }
}

/**
 * Content block accepted by `appendBlocks`. `characterCue` takes a character
 * NAME (not an id): the command resolves it against the dictionary, creating
 * the character when absent, and links the cue's `characterId` reference.
 * A `transition` takes a standard `kind` when one maps, otherwise raw `text`.
 */
export type AppendBlockInput =
  | { type: 'action'; text: string }
  | { type: 'characterCue'; character: string }
  | { type: 'parenthetical'; text: string }
  | { type: 'dialogue'; text: string }
  | { type: 'transition'; kind?: TransitionKind; text?: string }

export type AppendBlocksResult = {
  blockIds: BlockId[]
  characters: { characterId: CharacterId; name: string; created: boolean }[]
}

/**
 * Append a batch of content blocks to a scene in one observable Loro change
 * (one undo step). Used by the agent's plain-text script import: the LLM
 * emits document-level blocks and this command lands them with stable ids.
 * Dictionary writes (new cue characters) happen FIRST — if validation fails,
 * nothing is written to either store.
 */
export function appendBlocks(
  session: DramaSession,
  dictionary: EntityDictionary,
  input: { sceneId: SceneId; afterBlockId?: BlockId; reuseEmptyOpening?: boolean; blocks: AppendBlockInput[] },
): CommandResult<AppendBlocksResult> {
  const scene = session.getScene(input.sceneId)
  if (!scene) return { ok: false, code: 'NOT_FOUND' }
  if (input.blocks.length === 0) return { ok: false, code: 'INVALID_INPUT' }

  // afterBlockId must sit inside the target scene's block range.
  const nodes = session.getEpisodeBlocks(scene.episodeId)
  const headingIndex = nodes.findIndex(
    (n) => n.type === 'sceneHeading' && n.sceneId === input.sceneId,
  )
  const nextHeading = nodes.findIndex((n, i) => i > headingIndex && n.type === 'sceneHeading')
  const rangeEnd = nextHeading === -1 ? nodes.length : nextHeading
  if (input.afterBlockId) {
    const at = nodes.findIndex((n) => n.blockId === input.afterBlockId)
    if (at === -1) return { ok: false, code: 'NOT_FOUND' }
    if (at < headingIndex || at >= rangeEnd) return { ok: false, code: 'INVALID_INPUT' }
    if (nodes[at]?.type === 'choiceGroup') return { ok: false, code: 'INVALID_INPUT' }
  }

  // Validate and materialize every block before any write.
  const content: ScriptNode[] = []
  const characters: AppendBlocksResult['characters'] = []
  for (const block of input.blocks) {
    const blockId = createId('block') as BlockId
    switch (block.type) {
      case 'characterCue': {
        const name = block.character.trim()
        if (!name) return { ok: false, code: 'INVALID_INPUT' }
        let character = dictionary.getCharacters().find((c) => c.name === name)
        let created = false
        if (!character) {
          character = {
            id: createId('character') as CharacterId,
            name,
            // 导入/写入路径批量建人:随机分配未占用的预设色,角色卡可区分。
            color: pickCharacterColor(dictionary.getCharacters().map((c) => c.color)),
            createdAt: Date.now(),
          }
          dictionary.upsertCharacter(character)
          created = true
        }
        characters.push({ characterId: character.id, name, created })
        content.push({ type: 'characterCue', blockId, characterId: character.id, text: name })
        break
      }
      case 'transition': {
        if (block.kind) {
          content.push({ type: 'transition', blockId, kind: block.kind, text: '' })
        } else {
          const text = block.text?.trim() ?? ''
          if (!text) return { ok: false, code: 'INVALID_INPUT' }
          content.push({ type: 'transition', blockId, kind: null, text })
        }
        break
      }
      default: {
        const text = block.text.trim()
        if (!text) return { ok: false, code: 'INVALID_INPUT' }
        content.push({ type: block.type, blockId, text })
      }
    }
  }

  const firstExisting = nodes[headingIndex + 1]
  const placeholder = input.reuseEmptyOpening && !input.afterBlockId &&
    rangeEnd === headingIndex + 2 && isEmptyAction(firstExisting) ? firstExisting : undefined
  const firstIncoming = content[0]!
  const reuseAction = placeholder && firstIncoming.type === 'action'
  const result: AppendBlocksResult = { blockIds: content.map((node) => node.blockId), characters }
  session.transaction(() => {
    if (reuseAction) {
      session.setBlockText(placeholder.blockId, firstIncoming.text)
      result.blockIds[0] = placeholder.blockId
    } else if (placeholder) {
      session.deleteBlockNode(placeholder.blockId)
    }
    session.insertContentBlocks({
      episodeId: scene.episodeId,
      sceneId: input.sceneId,
      afterBlockId: input.afterBlockId,
      nodes: reuseAction ? content.slice(1) : content,
    })
  }, 'appendBlocks')
  return { ok: true, value: result }
}

export function setSceneOmitted(
  session: DramaSession,
  input: { sceneId: SceneId; omitted: boolean },
): CommandResult<void> {
  if (!session.getScene(input.sceneId)) {
    return { ok: false, code: 'NOT_FOUND' }
  }
  session.transaction(() => {
    session.setSceneOmittedRef(input.sceneId, input.omitted)
  }, 'setSceneOmitted')
  return { ok: true, value: undefined }
}

/**
 * Create an episode with one blank scene (sceneHeading + empty action block)
 * in one observable Loro change. The episode id is a random-suffix id like
 * every other runtime-created row; the caller owns the default title.
 */
export function createEpisode(
  session: DramaSession,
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
  session: DramaSession,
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
 * Entity rows (characters/sets) are drama-level and untouched. The
 * last remaining episode cannot be deleted — this guard lives in the command,
 * not the UI.
 */
export function deleteEpisode(
  session: DramaSession,
  input: { episodeId: EpisodeId },
): void {
  if (!session.getEpisodeIds().includes(input.episodeId)) {
    throw new CommandError('NOT_FOUND', `episode ${input.episodeId} not found`)
  }
  if (input.episodeId === INTERACTIVE_SCRIPT_ID && session.getInteractiveProject()) {
    throw new CommandError('INVALID_INPUT', 'cannot delete the interactive screenplay')
  }
  if (session.getEpisodeIds().length <= 1) {
    throw new CommandError('INVALID_INPUT', 'cannot delete the last episode')
  }
  session.transaction(() => {
    session.deleteEpisodeTree(input.episodeId)
  }, 'deleteEpisode')
}

export function undo(session: DramaSession): boolean {
  return session.undo()
}

export function redo(session: DramaSession): boolean {
  return session.redo()
}
