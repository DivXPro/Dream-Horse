import type {
  EntityDictionary,
  EpisodeSnapshot,
  IntExt,
  LocationId,
  SceneHeadingAttrs,
  ScriptFormat,
  ScriptFormatConfig,
} from '@dreamloom/script-core'
import { resolveInlineMentionText } from '@dreamloom/script-core'
import { resolveCharacterName } from '../extensions/character-name.js'

export type SceneRef = { intExt: IntExt; locationId: LocationId | null }

export type HeadingFields = { intExt: IntExt; location: string; timeOfDay: string }

const HEADING_FIELDS =
  /^(内景|外景|内外景|外内景|内\.|外\.|内外\.|外内\.|INT\.|EXT\.|INT\/EXT\.?|EXT\/INT\.?|内\/外|外\/内)[.．。\s]*(.+)[\s]*[-－—/／][\s]*(.+)$/

/**
 * Parse a standard scene heading's raw text into structured fields. Accepts
 * the Chinese markers (内景|外景|内外景|外内景), their rendered short form
 * (内.|外.|内外.|外内.), or the English markers (INT.|EXT.|INT/EXT|EXT/INT)
 * so a heading typed in any style — including one already rendered by
 * renderSceneHeadingText — parses idempotently to the same fields.
 * The location group is greedy: a location may contain its own separator
 * (a sub-location like "WHITE HOUSE - MASTER BEDROOM"), so the split lands
 * at the LAST separator, leaving the trailing time of day.
 */
export function parseHeadingFields(rawText: string): HeadingFields | null {
  const match = HEADING_FIELDS.exec(rawText.trim())
  if (!match) return null
  const marker = match[1]!
  const intExt =
    marker === '外景' || marker === '外.' || marker === 'EXT.' ? 'EXT'
    : marker === '内外景' ||
        marker === '内外.' ||
        marker === 'INT/EXT.' ||
        marker === 'INT/EXT' ||
        marker === '内/外'
      ? 'INT_EXT'
      : marker === '外内景' ||
          marker === '外内.' ||
          marker === 'EXT/INT.' ||
          marker === 'EXT/INT' ||
          marker === '外/内'
        ? 'EXT_INT'
        : 'INT'
  const location = match[2]?.trim() ?? ''
  const timeOfDay = match[3]?.trim() ?? ''
  if (!location || !timeOfDay) return null
  return { intExt, location, timeOfDay }
}

/**
 * Render the heading text for a presentation format by reordering the parsed
 * fields. Falls back to the raw text when parsing fails.
 * Hollywood: `内. {location} - {time}`. Asian: `{location} {time} {内|外|内外}`.
 */
export function renderSceneHeadingText(rawText: string, format: ScriptFormat): string {
  const fields = parseHeadingFields(rawText)
  if (!fields) return rawText
  if (format === 'hollywood') {
    return `${shortIntExt(fields.intExt)}. ${fields.location} - ${fields.timeOfDay}`
  }
  return `${fields.location} ${fields.timeOfDay} ${shortIntExt(fields.intExt)}`
}

/** The Chinese short I/O marker used by both formats. */
export function shortIntExt(value: IntExt): string {
  return value === 'EXT'
    ? '外'
    : value === 'INT_EXT'
      ? '内外'
      : value === 'EXT_INT'
        ? '外内'
        : '内'
}

/** Asian format appends a full-width colon to character cues. */
export function renderCharacterCueText(text: string, format: ScriptFormat): string {
  return format === 'asian' ? `${text}：` : text
}

/**
 * Derive a scene's display number from document structure + config. A scene
 * whose I/O and location are identical to the previous scene is a continuous
 * scene: with `skipIO` it takes no new number. Numbers are never stored.
 */
export function deriveSceneNumber(
  previous: SceneRef | null,
  current: SceneRef,
  sequence: number,
  config: ScriptFormatConfig,
): number | null {
  if (
    config.skipIO &&
    previous &&
    previous.intExt === current.intExt &&
    previous.locationId === current.locationId
  ) {
    return null
  }
  return sequence + config.startSceneNumber
}

/**
 * Render a scene heading for the chosen presentation format and config. This
 * is display-only and never mutates the semantic tree.
 */
export function renderSceneHeading(
  rawText: string,
  attrs: SceneHeadingAttrs,
  format: ScriptFormat,
  config: ScriptFormatConfig,
  sceneNumber: number | null,
): string {
  if (attrs.status === 'omitted') return config.omittedText
  const heading = renderSceneHeadingText(rawText, format)
  if (sceneNumber === null || config.minimal || !config.showSceneNumbers) return heading
  const label = config.numberingStyle === 'asian' ? `第${sceneNumber}场` : `${sceneNumber}.`
  return config.sceneNumberPosition === 'right' ? `${heading} ${label}` : `${label} ${heading}`
}

/** Plain-text script export preview (display-only derivation). */
export function renderEpisodeText(
  episode: EpisodeSnapshot,
  format: ScriptFormat,
  config: ScriptFormatConfig,
  dictionary: EntityDictionary,
): string {
  const refs: SceneRef[] = []
  const lines: string[] = []
  for (const block of episode.blocks) {
    if (block.type === 'sceneHeading') {
      const ref: SceneRef = { intExt: block.intExt, locationId: block.locationId }
      const previous = refs.length > 0 ? refs[refs.length - 1]! : null
      const number = deriveSceneNumber(previous, ref, refs.length, config)
      refs.push(ref)
      lines.push(
        renderSceneHeading(
          block.text,
          {
            blockId: block.blockId,
            sceneId: block.sceneId,
            intExt: block.intExt,
            locationId: block.locationId,
            timeOfDay: block.timeOfDay,
            status: block.status,
          },
          format,
          config,
          number,
        ),
      )
    } else if (block.type === 'characterCue') {
      const name = block.characterId
        ? resolveCharacterName(dictionary, block.characterId)
        : block.text
      lines.push(renderCharacterCueText(name, format))
    } else {
      // Prose blocks: reinsert the inline mention names (latest dictionary
      // name, snapshot fallback for deleted props) into the zero-width text.
      // (The transition snapshot block is text-only and carries no mentions.)
      const mentions = 'mentions' in block ? block.mentions : undefined
      lines.push(resolveInlineMentionText(block.text, mentions, dictionary))
    }
  }
  return lines.join('\n')
}

/** CSS class applied to the shared semantic DOM for a presentation format. */
export function formatClassName(format: ScriptFormat): string {
  return format === 'hollywood' ? 'dl-format-hollywood' : 'dl-format-asian'
}
