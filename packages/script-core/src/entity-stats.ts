import type { WorkspaceSession } from './workspace.js'
import type { CharacterId, EpisodeId, LocationId, SceneId } from './schema.js'

/** A single scene appearance of a character or location. */
export type EntitySceneRef = { sceneId: SceneId; order: number; headingText: string }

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

/**
 * Derives per-character and per-location statistics from an episode's blocks
 * in a single O(n) pass. Pure: no caching, no persistence, no side effects.
 *
 * Counting rules (口径):
 * - Scenes are delimited by `sceneHeading` blocks; blocks before the first
 *   heading are ignored. `order` is the 0-based scene ordinal, matching the
 *   scene ordering used by `getEpisodeProjection`.
 * - A `characterCue` counts its `characterId` into the current scene
 *   (deduped per scene); a cue with a null `characterId` counts for nobody
 *   and clears the current speaker.
 * - A `dialogue` block adds one line to the most recent cue's character;
 *   dialogue before any cue counts for nobody.
 * - A heading with a `locationId` counts the scene for that location; every
 *   character appearing in the scene merges into the location's deduped
 *   character set. Headings without a `locationId` produce no location entry.
 */
export function computeEntityStats(session: WorkspaceSession, episodeId: EpisodeId): EntityStats {
  const characterScenes = new Map<CharacterId, EntitySceneRef[]>()
  const characterLines = new Map<CharacterId, number>()
  const locationScenes = new Map<LocationId, EntitySceneRef[]>()
  const locationCharacters = new Map<LocationId, Set<CharacterId>>()

  let sceneOrder = 0
  let currentScene: EntitySceneRef | null = null
  let currentLocationId: LocationId | null = null
  let currentSpeaker: CharacterId | null = null

  for (const block of session.getEpisodeBlocks(episodeId)) {
    if (block.type === 'sceneHeading') {
      currentScene = { sceneId: block.sceneId, order: sceneOrder, headingText: block.text }
      sceneOrder += 1
      currentLocationId = block.locationId
      currentSpeaker = null
      if (block.locationId !== null) {
        const refs = locationScenes.get(block.locationId)
        if (refs) {
          refs.push(currentScene)
        } else {
          locationScenes.set(block.locationId, [currentScene])
        }
      }
    } else if (currentScene !== null && block.type === 'characterCue') {
      currentSpeaker = block.characterId
      if (block.characterId !== null) {
        const refs = characterScenes.get(block.characterId)
        if (refs) {
          // Multiple cues in the same scene count as one appearance.
          if (refs[refs.length - 1]?.sceneId !== currentScene.sceneId) {
            refs.push(currentScene)
          }
        } else {
          characterScenes.set(block.characterId, [currentScene])
        }
        if (currentLocationId !== null) {
          const present = locationCharacters.get(currentLocationId)
          if (present) {
            present.add(block.characterId)
          } else {
            locationCharacters.set(currentLocationId, new Set([block.characterId]))
          }
        }
      }
    } else if (currentScene !== null && block.type === 'dialogue') {
      if (currentSpeaker !== null) {
        characterLines.set(currentSpeaker, (characterLines.get(currentSpeaker) ?? 0) + 1)
      }
    }
  }

  const characters = new Map<CharacterId, CharacterStats>()
  for (const [characterId, scenes] of characterScenes) {
    characters.set(characterId, {
      sceneCount: scenes.length,
      lineCount: characterLines.get(characterId) ?? 0,
      scenes,
    })
  }
  const locations = new Map<LocationId, LocationStats>()
  for (const [locationId, scenes] of locationScenes) {
    locations.set(locationId, {
      sceneCount: scenes.length,
      characterCount: locationCharacters.get(locationId)?.size ?? 0,
      scenes,
    })
  }
  return { characters, locations }
}
