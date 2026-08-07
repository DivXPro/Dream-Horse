import type {
  EpisodeSnapshot,
  IntExt,
  LocationId,
  SceneHeadingAttrs,
  ScreenplayFormat,
  ScriptFormatConfig,
} from '@dreamloom/screenplay-core'

export type SceneRef = { intExt: IntExt; locationId: LocationId | null }

export type HeadingFields = { intExt: IntExt; location: string; timeOfDay: string }

const HEADING_FIELDS = /^(内景|外景|内外景)[.．。\s]*(.+?)[\s]*[-－—/／][\s]*(.+)$/

/** Parse a standard scene heading's raw text into structured fields. */
export function parseHeadingFields(rawText: string): HeadingFields | null {
  const match = HEADING_FIELDS.exec(rawText.trim())
  if (!match) return null
  const intExt = match[1] === '外景' ? 'EXT' : match[1] === '内外景' ? 'INT_EXT' : 'INT'
  const location = match[2]?.trim() ?? ''
  const timeOfDay = match[3]?.trim() ?? ''
  if (!location || !timeOfDay) return null
  return { intExt, location, timeOfDay }
}

/**
 * Render the heading text for a presentation format by reordering the parsed
 * fields (laper.ai behavior). Falls back to the raw text when parsing fails.
 * Hollywood: `INT. {location} - {time}`. Asian: `{location} {time} {内|外|内外}`.
 */
export function renderSceneHeadingText(rawText: string, format: ScreenplayFormat): string {
  const fields = parseHeadingFields(rawText)
  if (!fields) return rawText
  if (format === 'hollywood') {
    return `${hollywoodIntExt(fields.intExt)}. ${fields.location} - ${fields.timeOfDay}`
  }
  return `${fields.location} ${fields.timeOfDay} ${asianShortIntExt(fields.intExt)}`
}

function asianShortIntExt(value: IntExt): string {
  return value === 'EXT' ? '外' : value === 'INT_EXT' ? '内外' : '内'
}

/** Asian format appends a full-width colon to character cues. */
export function renderCharacterCueText(text: string, format: ScreenplayFormat): string {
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
  format: ScreenplayFormat,
  config: ScriptFormatConfig,
  sceneNumber: number | null,
): string {
  if (attrs.status === 'omitted') return config.omittedText
  const heading = renderSceneHeadingText(rawText, format)
  if (sceneNumber === null || config.minimal || !config.showSceneNumbers) return heading
  const label = config.numberingStyle === 'asian' ? `第${sceneNumber}场` : `${sceneNumber}.`
  return config.sceneNumberPosition === 'right' ? `${heading} ${label}` : `${label} ${heading}`
}

function hollywoodIntExt(value: SceneHeadingAttrs['intExt']): string {
  return value === 'EXT' ? 'EXT' : value === 'INT_EXT' ? 'INT/EXT' : 'INT'
}

/** Plain-text screenplay export preview (display-only derivation). */
export function renderEpisodeText(
  episode: EpisodeSnapshot,
  format: ScreenplayFormat,
  config: ScriptFormatConfig,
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
      lines.push(renderCharacterCueText(block.text, format))
    } else {
      lines.push(block.text)
    }
  }
  return lines.join('\n')
}

/** CSS class applied to the shared semantic DOM for a presentation format. */
export function formatClassName(format: ScreenplayFormat): string {
  return format === 'hollywood' ? 'dl-format-hollywood' : 'dl-format-asian'
}
