import type {
  EpisodeSnapshot,
  IntExt,
  LocationId,
  SceneHeadingAttrs,
  ScreenplayFormat,
  ScriptFormatConfig,
} from '@dreamloom/screenplay-core'

export type SceneRef = { intExt: IntExt; locationId: LocationId | null }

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
  attrs: SceneHeadingAttrs,
  format: ScreenplayFormat,
  config: ScriptFormatConfig,
  sceneNumber: number | null,
): string {
  if (attrs.status === 'omitted') return config.omittedText
  const intExt = format === 'hollywood' ? hollywoodIntExt(attrs.intExt) : asianIntExt(attrs.intExt)
  const location = attrs.locationId ?? ''
  const heading = `${intExt}. ${location} - ${attrs.timeOfDay}`
  if (sceneNumber === null || config.minimal || !config.showSceneNumbers) return heading
  const label = config.numberingStyle === 'asian' ? `第${sceneNumber}场` : `${sceneNumber}.`
  return config.sceneNumberPosition === 'right' ? `${heading} ${label}` : `${label} ${heading}`
}

function hollywoodIntExt(value: SceneHeadingAttrs['intExt']): string {
  return value === 'EXT' ? 'EXT' : value === 'INT_EXT' ? 'INT/EXT' : 'INT'
}

function asianIntExt(value: SceneHeadingAttrs['intExt']): string {
  return value === 'EXT' ? '外景' : value === 'INT_EXT' ? '内外景' : '内景'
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
