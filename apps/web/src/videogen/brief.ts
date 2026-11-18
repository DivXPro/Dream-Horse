import { resolveInlineMentionText } from '@dreamloom/script-core'
import type { Character, EntityStore, Location, ProductionSettings, SceneProjection, Shot } from '@dreamloom/script-core'
import { characterLookAssetId } from '../entities/character-look.js'

/**
 * Structured video-generation materials, assembled from the CRDT drama
 * (the server has no CRDT access — Laper-style, the client ships materials
 * and the server's composer agent synthesizes the final prompt).
 */
export type VideoBriefCharacter = {
  /** Drama character id, used by the server to auto-bind video resources. */
  characterId?: string
  name: string
  appearance?: string
  bio?: string
  look?: { stylingNote?: string; assets?: { assetId: string; role: string; sortOrder: number }[] }
  gender?: string
  age?: number
  occupation?: string
  avatarAssetId?: string
}

/** One entry of the roll's shot timeline (文字分镜). */
export type VideoBriefShot = {
  text: string
  durationSec: number
  shotId?: string
}

export type VideoBrief = {
  shotDescription: string
  camera: { framing?: string; angle?: string; movement?: string; lens?: string }
  characters: VideoBriefCharacter[]
  location: { name: string; description?: string; imageAssetId?: string } | null
  /** 美术风格 (production-level). */
  artStyle?: string
  /** Roll-level shot timeline; present for 胶片级 jobs, absent for per-shot. */
  shots?: VideoBriefShot[]
  /** 与 referenceImageAssetIds 同序的外观参考说明。 */
  references?: string[]
  /** Agent 选择说明或缺参考/能力降级原因。 */
  note?: string
}

function briefCharacter(character: Character): VideoBriefCharacter {
  return {
    characterId: character.id,
    name: character.name,
    ...(character.appearance ? { appearance: character.appearance } : {}),
    ...(character.bio ? { bio: character.bio } : {}),
    ...(character.gender ? { gender: character.gender } : {}),
    ...(character.age !== undefined ? { age: character.age } : {}),
    ...(character.occupation ? { occupation: character.occupation } : {}),
    ...(character.avatarAssetId ? { avatarAssetId: character.avatarAssetId } : {}),
    ...(characterLookAssetId(character, 'reference') ? {
      look: {
        ...(character.look?.stylingNote ? { stylingNote: character.look.stylingNote } : {}),
        assets: [{ assetId: characterLookAssetId(character, 'reference')!, role: 'reference', sortOrder: 0 }],
      },
    } : character.look?.stylingNote ? { look: { stylingNote: character.look.stylingNote } } : {}),
  }
}

function briefLocation(location: Location): NonNullable<VideoBrief['location']> {
  return {
    name: location.name,
    ...(location.description ? { description: location.description } : {}),
    ...(location.imageAssetId ? { imageAssetId: location.imageAssetId } : {}),
  }
}

/**
 * Collect @-mentioned characters across the given mention lists, in mention
 * order (first occurrence wins on duplicates); mentions whose entity was
 * deleted are skipped silently.
 */
function collectMentionedCharacters(
  shots: Shot[],
  entityStore: EntityStore,
): VideoBriefCharacter[] {
  const seen = new Set<string>()
  const characters: VideoBriefCharacter[] = []
  for (const shot of shots) {
    for (const mention of shot.mentions ?? []) {
      if (!('characterId' in mention)) continue
      if (seen.has(mention.characterId)) continue
      seen.add(mention.characterId)
      const character = entityStore.getCharacter(mention.characterId)
      if (!character) continue
      characters.push(briefCharacter(character))
    }
  }
  return characters
}

/**
 * Build the brief for one shot:
 * - characters come from the shot's inline @-mentions, in mention order
 *   (first occurrence wins on duplicates); mentions whose entity was deleted
 *   are skipped silently
 * - location comes from the scene heading's locationId, when it resolves
 * - camera terms are the shot's framing/angle/movement/lens, omitted when unset
 */
export function assembleVideoBrief(
  shot: Shot,
  sceneLocationId: string | null | undefined,
  entityStore: EntityStore,
): VideoBrief {
  const camera: VideoBrief['camera'] = {
    ...(shot.framing ? { framing: shot.framing } : {}),
    ...(shot.angle ? { angle: shot.angle } : {}),
    ...(shot.movement ? { movement: shot.movement } : {}),
    ...(shot.lens ? { lens: shot.lens } : {}),
  }

  const characters = collectMentionedCharacters([shot], entityStore)

  const locationEntity = sceneLocationId ? entityStore.getLocation(sceneLocationId) : undefined
  const location: VideoBrief['location'] = locationEntity ? briefLocation(locationEntity) : null

  const shotDescription = resolveInlineMentionText(shot.description, shot.mentions, entityStore, {
    missingCharacter: 'skip',
  })
  return { shotDescription, camera, characters, location }
}

/**
 * Build the brief for a whole roll (胶片级整条视频, one scene = one roll):
 * - characters are the union of every shot's @-mentions, deduped in
 *   first-occurrence order across the ordered shot list
 * - location comes from the scene heading's locationId, when it resolves
 * - shots = the 文字分镜 timeline (order-sorted text + durationSec per shot)
 * - artStyle comes from the production settings (美术风格), omitted when unset
 * - shotDescription summarizes the scene (the heading text)
 */
export function assembleRollBrief(
  scene: SceneProjection,
  shots: Shot[],
  entityStore: EntityStore,
  settings: ProductionSettings,
): VideoBrief {
  const characters = collectMentionedCharacters(shots, entityStore)

  const locationEntity = scene.locationId ? entityStore.getLocation(scene.locationId) : undefined
  const location: VideoBrief['location'] = locationEntity ? briefLocation(locationEntity) : null

  const timeline: VideoBriefShot[] = shots.map((shot) => ({
    text: resolveInlineMentionText(shot.description, shot.mentions, entityStore, {
      missingCharacter: 'skip',
    }),
    durationSec: (shot.durationMs ?? 0) / 1000,
    shotId: shot.id,
  }))

  return {
    shotDescription: scene.headingText,
    camera: {},
    characters,
    location,
    ...(settings.artStyle ? { artStyle: settings.artStyle } : {}),
    shots: timeline,
  }
}

/**
 * Build the brief for a production roll from 制片分镜 (independent of the
 * script shots): characters are the scene-level cast passed in (first-
 * occurrence order), location resolves from the caller, shots = the
 * production timeline. Same server-composer contract as assembleRollBrief.
 */
export function assembleSceneRollBrief(input: {
  scene: SceneProjection
  characters: Character[]
  location: Location | null
  settings: ProductionSettings
  timeline: VideoBriefShot[]
}): VideoBrief {
  return {
    shotDescription: input.scene.headingText,
    camera: {},
    characters: input.characters.map(briefCharacter),
    location: input.location ? briefLocation(input.location) : null,
    ...(input.settings.artStyle ? { artStyle: input.settings.artStyle } : {}),
    shots: input.timeline,
  }
}
