import { resolveInlineMentionText, stripCharacterPresentationLine } from '@dreamloom/script-core'
import type { Character, EntityStore, Set, ProductionSettings, SceneProjection, Shot } from '@dreamloom/script-core'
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
  durationSec?: number
  shotId?: string
}

export type VideoBrief = {
  shotDescription: string
  camera: { framing?: string; angle?: string; movement?: string; lens?: string }
  characters: VideoBriefCharacter[]
  set: { name: string; description?: string; imageAssetId?: string } | null
  /** 美术风格 (production-level). */
  artStyle?: string
  /** Roll-level shot timeline; present for 胶片级 jobs, absent for per-shot. */
  shots?: VideoBriefShot[]
  /** 与 referenceImageAssetIds 同序的外观参考说明。 */
  references?: string[]
  /** Agent 选择说明或缺参考/能力降级原因。 */
  note?: string
}

/** Mirrors the server's `BRIEF_LONG_MAX` validation for structured brief text. */
export const VIDEO_BRIEF_TEXT_MAX = 500

function compactBriefText(text: string): string {
  if (text.length <= VIDEO_BRIEF_TEXT_MAX) return text
  return `${text.slice(0, VIDEO_BRIEF_TEXT_MAX - 1)}…`
}

function briefCharacter(character: Character): VideoBriefCharacter {
  const appearance = stripCharacterPresentationLine(character.appearance)
  return {
    characterId: character.id,
    name: character.name,
    ...(appearance ? { appearance: compactBriefText(appearance) } : {}),
    ...(character.bio ? { bio: compactBriefText(character.bio) } : {}),
    ...(character.gender ? { gender: character.gender } : {}),
    ...(character.age !== undefined ? { age: character.age } : {}),
    ...(character.occupation ? { occupation: character.occupation } : {}),
    ...(character.avatarAssetId ? { avatarAssetId: character.avatarAssetId } : {}),
    ...(characterLookAssetId(character, 'reference') ? {
      look: {
        ...(character.look?.stylingNote ? { stylingNote: compactBriefText(character.look.stylingNote) } : {}),
        assets: [{ assetId: characterLookAssetId(character, 'reference')!, role: 'reference', sortOrder: 0 }],
      },
    } : character.look?.stylingNote
      ? { look: { stylingNote: compactBriefText(character.look.stylingNote) } }
      : {}),
  }
}

function briefSet(set: Set): NonNullable<VideoBrief['set']> {
  return {
    name: set.name,
    ...(set.description ? { description: compactBriefText(set.description) } : {}),
    ...(set.imageAssetId ? { imageAssetId: set.imageAssetId } : {}),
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
 * - set comes from the scene heading's setId, when it resolves
 * - camera terms are the shot's framing/angle/movement/lens, omitted when unset
 */
export function assembleVideoBrief(
  shot: Shot,
  sceneSetId: string | null | undefined,
  entityStore: EntityStore,
): VideoBrief {
  const camera: VideoBrief['camera'] = {
    ...(shot.framing ? { framing: shot.framing } : {}),
    ...(shot.angle ? { angle: shot.angle } : {}),
    ...(shot.movement ? { movement: shot.movement } : {}),
    ...(shot.lens ? { lens: shot.lens } : {}),
  }

  const characters = collectMentionedCharacters([shot], entityStore)

  const setEntity = sceneSetId ? entityStore.getSet(sceneSetId) : undefined
  const set: VideoBrief['set'] = setEntity ? briefSet(setEntity) : null

  const shotDescription = resolveInlineMentionText(shot.description, shot.mentions, entityStore, {
    missingCharacter: 'skip',
  })
  return { shotDescription, camera, characters, set }
}

/**
 * Build the brief for a whole roll (胶片级整条视频, one scene = one roll):
 * - characters are the union of every shot's @-mentions, deduped in
 *   first-occurrence order across the ordered shot list
 * - set comes from the scene heading's setId, when it resolves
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

  const setEntity = scene.setId ? entityStore.getSet(scene.setId) : undefined
  const set: VideoBrief['set'] = setEntity ? briefSet(setEntity) : null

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
    set,
    ...(settings.artStyle ? { artStyle: settings.artStyle } : {}),
    shots: timeline,
  }
}

/**
 * Build the brief for a production roll from 制片分镜 (independent of the
 * script shots): characters are the scene-level cast passed in (first-
 * occurrence order), set resolves from the caller, shots = the
 * production timeline. Same server-composer contract as assembleRollBrief.
 */
export function assembleSceneRollBrief(input: {
  scene: SceneProjection
  characters: Character[]
  set: Set | null
  settings: ProductionSettings
  timeline: VideoBriefShot[]
}): VideoBrief {
  return {
    shotDescription: input.scene.headingText,
    camera: {},
    characters: input.characters.map(briefCharacter),
    set: input.set ? briefSet(input.set) : null,
    ...(input.settings.artStyle ? { artStyle: input.settings.artStyle } : {}),
    shots: input.timeline,
  }
}
