import type { SceneHeadingAttrs, ScreenplayFormat } from '@dreamloom/screenplay-core'

/**
 * Render a scene heading for the chosen presentation format. Format switching
 * is display-only; this function never mutates the semantic tree.
 */
export function renderSceneHeading(attrs: SceneHeadingAttrs, format: ScreenplayFormat): string {
  const intExt = format === 'hollywood' ? hollywoodIntExt(attrs.intExt) : asianIntExt(attrs.intExt)
  const location = attrs.locationId ?? ''
  return `${intExt}. ${location} - ${attrs.timeOfDay}`
}

function hollywoodIntExt(value: SceneHeadingAttrs['intExt']): string {
  return value === 'EXT' ? 'EXT' : value === 'INT_EXT' ? 'INT/EXT' : 'INT'
}

function asianIntExt(value: SceneHeadingAttrs['intExt']): string {
  return value === 'EXT' ? '外景' : value === 'INT_EXT' ? '内外景' : '内景'
}

/** CSS class applied to the shared semantic DOM for a presentation format. */
export function formatClassName(format: ScreenplayFormat): string {
  return format === 'hollywood' ? 'dl-format-hollywood' : 'dl-format-asian'
}
