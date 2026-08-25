import type { WorkspaceSession } from './workspace.js'
import type { CharacterId, EpisodeId, LocationId, SceneId } from './schema.js'

/** A single scene appearance of a character or location. */
export type EntitySceneRef = {
  sceneId: SceneId
  /** 0-based scene ordinal within its episode. */
  order: number
  headingText: string
  episodeId: EpisodeId
}

export type CharacterStats = {
  sceneCount: number
  lineCount: number
  scenes: EntitySceneRef[]
}

export type LocationStats = {
  sceneCount: number
  characterCount: number
  scenes: EntitySceneRef[]
}

export type EntityStats = {
  characters: ReadonlyMap<CharacterId, CharacterStats>
  locations: ReadonlyMap<LocationId, LocationStats>
}

type StatsAccum = {
  characterScenes: Map<CharacterId, EntitySceneRef[]>
  characterLines: Map<CharacterId, number>
  locationScenes: Map<LocationId, EntitySceneRef[]>
  locationCharacters: Map<LocationId, Set<CharacterId>>
}

function newStatsAccum(): StatsAccum {
  return {
    characterScenes: new Map(),
    characterLines: new Map(),
    locationScenes: new Map(),
    locationCharacters: new Map(),
  }
}

/**
 * One O(n) pass over an episode's blocks, merged into `accum`. 口径同原单集实现。
 *
 * Counting rules (口径):
 * - Scenes are delimited by `sceneHeading` blocks; blocks before the first
 *   heading are ignored. `order` is the 0-based scene ordinal within the
 *   episode, matching the scene ordering used by `getEpisodeProjection`.
 * - A `characterCue` counts its `characterId` into the current scene
 *   (deduped per scene); a cue with a null `characterId` counts for nobody
 *   and clears the current speaker.
 * - A `dialogue` block adds one line to the most recent cue's character;
 *   dialogue before any cue counts for nobody.
 * - A heading with a `locationId` counts the scene for that location; every
 *   character appearing in the scene merges into the location's deduped
 *   character set. Headings without a `locationId` produce no location entry.
 */
function accumulateEpisode(
  session: WorkspaceSession,
  episodeId: EpisodeId,
  accum: StatsAccum,
): void {
  let sceneOrder = 0
  let currentScene: EntitySceneRef | null = null
  let currentLocationId: LocationId | null = null
  let currentSpeaker: CharacterId | null = null

  for (const block of session.getEpisodeBlocks(episodeId)) {
    if (block.type === 'sceneHeading') {
      currentScene = {
        sceneId: block.sceneId,
        order: sceneOrder,
        headingText: block.text,
        episodeId,
      }
      sceneOrder += 1
      currentLocationId = block.locationId
      currentSpeaker = null
      if (block.locationId !== null) {
        const refs = accum.locationScenes.get(block.locationId)
        if (refs) refs.push(currentScene)
        else accum.locationScenes.set(block.locationId, [currentScene])
      }
    } else if (currentScene !== null && block.type === 'characterCue') {
      currentSpeaker = block.characterId
      if (block.characterId !== null) {
        const refs = accum.characterScenes.get(block.characterId)
        if (refs) {
          // Multiple cues in the same scene count as one appearance.
          if (refs[refs.length - 1]?.sceneId !== currentScene.sceneId) {
            refs.push(currentScene)
          }
        } else {
          accum.characterScenes.set(block.characterId, [currentScene])
        }
        if (currentLocationId !== null) {
          const present = accum.locationCharacters.get(currentLocationId)
          if (present) present.add(block.characterId)
          else accum.locationCharacters.set(currentLocationId, new Set([block.characterId]))
        }
      }
    } else if (currentScene !== null && block.type === 'dialogue') {
      if (currentSpeaker !== null) {
        accum.characterLines.set(
          currentSpeaker,
          (accum.characterLines.get(currentSpeaker) ?? 0) + 1,
        )
      }
    }
  }
}

function finishStats(accum: StatsAccum): EntityStats {
  const characters = new Map<CharacterId, CharacterStats>()
  for (const [characterId, scenes] of accum.characterScenes) {
    characters.set(characterId, {
      sceneCount: scenes.length,
      lineCount: accum.characterLines.get(characterId) ?? 0,
      scenes,
    })
  }
  const locations = new Map<LocationId, LocationStats>()
  for (const [locationId, scenes] of accum.locationScenes) {
    locations.set(locationId, {
      sceneCount: scenes.length,
      characterCount: accum.locationCharacters.get(locationId)?.size ?? 0,
      scenes,
    })
  }
  return { characters, locations }
}

/**
 * Derives per-character and per-location statistics from an episode's blocks
 * in a single O(n) pass. Pure: no caching, no persistence, no side effects.
 */
export function computeEntityStats(session: WorkspaceSession, episodeId: EpisodeId): EntityStats {
  const accum = newStatsAccum()
  accumulateEpisode(session, episodeId, accum)
  return finishStats(accum)
}

/**
 * Workspace-wide merge of `computeEntityStats`: counts sum across episodes,
 * scene refs concatenate in `getEpisodeIds()` order (sorted at the source; each
 * ref carries its `episodeId` and its per-episode `order`), and a location's
 * `characterCount` is the cross-episode UNION of appearing characters.
 */
export function computeWorkspaceEntityStats(session: WorkspaceSession): EntityStats {
  const accum = newStatsAccum()
  for (const episodeId of session.getEpisodeIds()) {
    accumulateEpisode(session, episodeId, accum)
  }
  return finishStats(accum)
}
