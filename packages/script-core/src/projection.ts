import type { DramaSession } from './drama.js'
import type { EntityDictionary } from './entity-dictionary.js'
import type {
  BlockId,
  EpisodeId,
  IntExt,
  SetId,
  SceneId,
  ScriptFormat,
} from './schema.js'

/**
 * Derived query views. Projections are rebuilt by scanning confirmed node
 * attributes (`sceneId`, `setId`, `characterId`, ...) and are never an
 * independently authoritative mutable table.
 */
export type ProjectionWarning =
  | { code: 'MISSING_SET'; sceneId: SceneId; setId: SetId }

export type SceneProjection = {
  sceneId: SceneId
  episodeId: EpisodeId
  headingBlockId: BlockId
  headingText: string
  order: number
  intExt: IntExt
  setId: SetId | null
  setName: string | null
  timeOfDay: string
  blockIds: BlockId[]
  choiceGroupCount?: number
  omitted: boolean
  warnings: ProjectionWarning[]
}

export type EpisodeProjection = {
  episodeId: EpisodeId
  title: string
  scenes: SceneProjection[]
  sets: { id: SetId; name: string }[]
  warnings: ProjectionWarning[]
  stats: DramaStats
}

export type DramaStats = {
  scenes: number
  characters: number
  sets: number
  props: number
  blocks: number
}

export function getDramaStats(
  session: DramaSession,
  dictionary: EntityDictionary,
): DramaStats {
  let scenes = 0
  let blocks = 0
  for (const episodeId of session.getEpisodeIds()) {
    for (const block of session.getEpisodeBlocks(episodeId)) {
      blocks += 1
      if (block.type === 'sceneHeading') scenes += 1
    }
  }
  return {
    scenes,
    characters: dictionary.getCharacters().length,
    sets: dictionary.getSets().length,
    props: dictionary.getProps().length,
    blocks,
  }
}

export function getEpisodeProjection(
  session: DramaSession,
  dictionary: EntityDictionary,
  episodeId: EpisodeId,
): EpisodeProjection {
  const blocks = session.getEpisodeBlocks(episodeId)
  const sets = new Map(dictionary.getSets().map((item) => [item.id, item.name]))
  const setIds = new Set(dictionary.getSets().map((item) => item.id))

  const scenes: SceneProjection[] = []
  const warnings: ProjectionWarning[] = []
  let current: SceneProjection | null = null
  let order = 0

  for (const block of blocks) {
    if (block.type === 'sceneHeading') {
      const scene: SceneProjection = {
        sceneId: block.sceneId,
        episodeId,
        headingBlockId: block.blockId,
        headingText: block.text,
        order,
        intExt: block.intExt,
        setId: block.setId,
        setName: block.setId ? (sets.get(block.setId) ?? null) : null,
        timeOfDay: block.timeOfDay,
        blockIds: [],
        omitted: block.omitted,
        warnings: [],
      }
      order += 1
      if (block.setId && !setIds.has(block.setId)) {
        const warning: ProjectionWarning = {
          code: 'MISSING_SET',
          sceneId: block.sceneId,
          setId: block.setId,
        }
        scene.warnings.push(warning)
        warnings.push(warning)
      }
      scenes.push(scene)
      current = scene
    } else if (current) {
      current.blockIds.push(block.blockId)
      if (block.type === 'choiceGroup') {
        current.choiceGroupCount = (current.choiceGroupCount ?? 0) + 1
      }
    }
  }

  return {
    episodeId,
    title: session.getEpisodeTitle(episodeId) ?? '',
    scenes,
    sets: dictionary.getSets().map((item) => ({ id: item.id, name: item.name })),
    warnings,
    stats: getDramaStats(session, dictionary),
  }
}

export function getSceneProjection(
  session: DramaSession,
  dictionary: EntityDictionary,
  sceneId: SceneId,
): SceneProjection | undefined {
  for (const episodeId of session.getEpisodeIds()) {
    const episode = getEpisodeProjection(session, dictionary, episodeId)
    const scene = episode.scenes.find((item) => item.sceneId === sceneId)
    if (scene) return scene
  }
  return undefined
}

export function setPreferredFormat(session: DramaSession, format: ScriptFormat): void {
  session.setPreferredFormat(format)
}
