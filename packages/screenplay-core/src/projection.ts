import type { WorkspaceSession } from './workspace.js'
import type {
  BlockId,
  EpisodeId,
  IntExt,
  LocationId,
  SceneId,
  SceneStatus,
  ScreenplayFormat,
} from './schema.js'

/**
 * Derived query views. Projections are rebuilt by scanning confirmed node
 * attributes (`sceneId`, `locationId`, `characterId`, ...) and are never an
 * independently authoritative mutable table.
 */
export type ProjectionWarning =
  | { code: 'MISSING_LOCATION'; sceneId: SceneId; locationId: LocationId }

export type SceneProjection = {
  sceneId: SceneId
  episodeId: EpisodeId
  headingBlockId: BlockId
  headingText: string
  order: number
  intExt: IntExt
  locationId: LocationId | null
  locationName: string | null
  timeOfDay: string
  blockIds: BlockId[]
  status: SceneStatus
  warnings: ProjectionWarning[]
}

export type EpisodeProjection = {
  episodeId: EpisodeId
  title: string
  scenes: SceneProjection[]
  locations: { id: LocationId; name: string }[]
  warnings: ProjectionWarning[]
  stats: WorkspaceStats
}

export type WorkspaceStats = {
  scenes: number
  characters: number
  locations: number
  props: number
  blocks: number
}

export function getWorkspaceStats(session: WorkspaceSession): WorkspaceStats {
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
    characters: session.getCharacters().length,
    locations: session.getLocations().length,
    props: session.getProps().length,
    blocks,
  }
}

export function getEpisodeProjection(
  session: WorkspaceSession,
  episodeId: EpisodeId,
): EpisodeProjection {
  const blocks = session.getEpisodeBlocks(episodeId)
  const locations = new Map(session.getLocations().map((item) => [item.id, item.name]))
  const locationIds = new Set(session.getLocations().map((item) => item.id))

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
        locationId: block.locationId,
        locationName: block.locationId ? (locations.get(block.locationId) ?? null) : null,
        timeOfDay: block.timeOfDay,
        blockIds: [],
        status: block.status,
        warnings: [],
      }
      order += 1
      if (block.locationId && !locationIds.has(block.locationId)) {
        const warning: ProjectionWarning = {
          code: 'MISSING_LOCATION',
          sceneId: block.sceneId,
          locationId: block.locationId,
        }
        scene.warnings.push(warning)
        warnings.push(warning)
      }
      scenes.push(scene)
      current = scene
    } else if (current) {
      current.blockIds.push(block.blockId)
    }
  }

  return {
    episodeId,
    title: session.getEpisodeTitle(episodeId) ?? '',
    scenes,
    locations: session.getLocations().map((item) => ({ id: item.id, name: item.name })),
    warnings,
    stats: getWorkspaceStats(session),
  }
}

export function getSceneProjection(
  session: WorkspaceSession,
  sceneId: SceneId,
): SceneProjection | undefined {
  for (const episodeId of session.getEpisodeIds()) {
    const episode = getEpisodeProjection(session, episodeId)
    const scene = episode.scenes.find((item) => item.sceneId === sceneId)
    if (scene) return scene
  }
  return undefined
}

export function setPreferredFormat(session: WorkspaceSession, format: ScreenplayFormat): void {
  session.setPreferredFormat(format)
}
