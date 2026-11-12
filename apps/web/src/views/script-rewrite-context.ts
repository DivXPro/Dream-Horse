import type { DramaSession, EntityDictionary, EpisodeId, ScriptNode } from '@dreamloom/script-core'
import { displayBlockText } from '../lib/script-block-text.js'
import type { RewriteCharacter, RewriteContext } from '../agent/history/rewrite-client.js'

/** Neighbour blocks on each side of the rewrite target. */
const CONTEXT_BLOCKS = 3

function isSceneHeading(block: ScriptNode): block is Extract<ScriptNode, { type: 'sceneHeading' }> {
  return block.type === 'sceneHeading'
}

function isCharacterCue(block: ScriptNode): block is Extract<ScriptNode, { type: 'characterCue' }> {
  return block.type === 'characterCue'
}

/** Blocks of the scene holding `index`: back to its heading, forward to the next one. */
function sceneBounds(blocks: ScriptNode[], index: number): { start: number; end: number } {
  let start = 0
  for (let cursor = index; cursor >= 0; cursor -= 1) {
    if (isSceneHeading(blocks[cursor]!)) {
      start = cursor
      break
    }
  }
  const nextHeading = blocks.findIndex((block, cursor) => cursor > start && isSceneHeading(block))
  return { start, end: nextHeading === -1 ? blocks.length : nextHeading }
}

/**
 * Characters on stage in the scene: the cue blocks' linked characters, in first
 * appearance order, with the dictionary's current name and short bio.
 */
function sceneCharacters(
  blocks: ScriptNode[],
  dictionary: EntityDictionary,
): RewriteCharacter[] {
  const seen = new Set<string>()
  const characters: RewriteCharacter[] = []
  for (const block of blocks) {
    if (!isCharacterCue(block) || block.characterId === null) continue
    const character = dictionary.getCharacter(block.characterId)
    if (!character || seen.has(character.id)) continue
    seen.add(character.id)
    characters.push(
      character.bio ? { name: character.name, description: character.bio } : { name: character.name },
    )
  }
  return characters
}

/**
 * The screenplay context one rewrite request carries: the episode title, the
 * scene's heading, up to three neighbour blocks on each side *inside that
 * scene*, and the scene's characters.
 *
 * Neighbours are scene-scoped on purpose: a block from the next scene says
 * nothing about how this line should read, and the endpoint truncates the
 * whole prompt anyway.
 */
export function buildRewriteContext(options: {
  session: DramaSession
  dictionary: EntityDictionary
  episodeId: EpisodeId
  blockId: string
}): RewriteContext {
  const { session, dictionary, episodeId, blockId } = options
  const blocks = session.getEpisodeBlocks(episodeId)
  const index = blocks.findIndex((block) => block.blockId === blockId)
  const empty: RewriteContext = {
    episodeTitle: session.getEpisodeTitle(episodeId) ?? '',
    sceneHeading: '',
    prevBlocks: [],
    nextBlocks: [],
    characters: [],
  }
  // The block left the document (episode switch, undo): the request would be
  // rejected by the server anyway, so send nothing that pretends otherwise.
  if (index === -1) return empty

  const { start, end } = sceneBounds(blocks, index)
  const heading = blocks[start]!
  const sceneHeading = isSceneHeading(heading) ? heading : undefined
  const text = (block: ScriptNode) => displayBlockText(block, dictionary)
  // Headings travel as `sceneHeading`; repeating them as neighbours would only
  // spend prompt space. Empty blocks carry nothing either.
  const neighbour = (block: ScriptNode): string | null => {
    if (isSceneHeading(block)) return null
    const line = displayBlockText(block, dictionary)
    return line.trim() === '' ? null : line
  }
  const before: string[] = []
  for (let cursor = index - 1; cursor >= start && before.length < CONTEXT_BLOCKS; cursor -= 1) {
    const line = neighbour(blocks[cursor]!)
    if (line !== null) before.unshift(line)
  }
  const after: string[] = []
  for (let cursor = index + 1; cursor < end && after.length < CONTEXT_BLOCKS; cursor += 1) {
    const line = neighbour(blocks[cursor]!)
    if (line !== null) after.push(line)
  }

  return {
    episodeTitle: empty.episodeTitle,
    sceneHeading: sceneHeading ? text(sceneHeading) : '',
    prevBlocks: before,
    nextBlocks: after,
    characters: sceneCharacters(blocks.slice(start, end), dictionary),
  }
}
