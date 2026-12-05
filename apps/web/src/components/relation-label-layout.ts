import type { Point } from './graph-viewport.js'

export type RelationLabelNodeSize = { width: number; height: number }

export type RelationLabelEdge = {
  id: string
  fromId: string
  toId: string
  label: string
}

export type RelationLabelOptions = {
  fontSize?: number
  lineHeight?: number
  maxTextWidth?: number
  maxLines?: number
  paddingX?: number
  paddingY?: number
  nodePadding?: number
}

export type RelationLabelPlacement = {
  id: string
  lines: string[]
  truncated: boolean
  rect: Rect
  anchor: Point
  leader: { from: Point; to: Point } | null
}

type Rect = { x: number; y: number; width: number; height: number }

export const RELATION_LABEL_FONT_SIZE = 11
export const RELATION_LABEL_LINE_HEIGHT = 14
export const RELATION_LABEL_PADDING_Y = 4

const DEFAULTS = {
  fontSize: RELATION_LABEL_FONT_SIZE,
  lineHeight: RELATION_LABEL_LINE_HEIGHT,
  maxTextWidth: 96,
  maxLines: 1,
  paddingX: 6,
  paddingY: RELATION_LABEL_PADDING_Y,
  nodePadding: 4,
} as const

/**
 * Enough for CJK punctuation/full-width forms and common emoji. Content is
 * expected to be prose, so this deliberately favors readability over exact
 * font metrics.
 */
const FULL_WIDTH_CHAR =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\u{1f000}-\u{1faff}]/u

function charWidth(char: string, fontSize: number): number {
  if (/\s/u.test(char)) return fontSize * 0.34
  if (FULL_WIDTH_CHAR.test(char)) return fontSize
  if (/[A-Z0-9]/u.test(char)) return fontSize * 0.62
  if (/[a-z]/u.test(char)) return fontSize * 0.54
  if (/[.,:;'|!]/u.test(char)) return fontSize * 0.32
  return fontSize * 0.58
}

/** Approximate rendered width; adds a small safety margin for font weight. */
export function estimateTextWidth(text: string, fontSize: number): number {
  let width = 0
  for (const char of text) width += charWidth(char, fontSize)
  return width * 1.03
}

function withEllipsis(line: string, maxWidth: number, fontSize: number): string {
  const ellipsis = '…'
  let fitted = line.trimEnd()
  while (fitted !== '' && estimateTextWidth(`${fitted}${ellipsis}`, fontSize) > maxWidth) {
    fitted = Array.from(fitted).slice(0, -1).join('').trimEnd()
  }
  return `${fitted}${ellipsis}`
}

/**
 * Greedy character wrapping with a hard line cap. The last visible line gets
 * an ellipsis when content remains; the full label stays available to the
 * component for a native title tooltip.
 */
export function wrapRelationLabel(
  label: string,
  maxWidth: number,
  fontSize: number,
  maxLines: number,
): { lines: string[]; truncated: boolean } {
  const text = label.trim().replace(/\s+/gu, ' ')
  if (text === '') return { lines: [], truncated: false }

  const lines: string[] = []
  let current = ''
  for (const char of text) {
    const next = current + char
    if (current !== '' && estimateTextWidth(next, fontSize) > maxWidth) {
      lines.push(current.trimEnd())
      current = char.trimStart()
    } else {
      current = next
    }
  }
  if (current !== '') lines.push(current.trimEnd())

  if (lines.length <= maxLines) return { lines, truncated: false }
  const visible = lines.slice(0, maxLines)
  visible[visible.length - 1] = withEllipsis(visible[visible.length - 1]!, maxWidth, fontSize)
  return { lines: visible, truncated: true }
}

function overlapArea(a: Rect, b: Rect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? width * height : 0
}

function outsideArea(rect: Rect, width: number, height: number): number {
  const left = Math.max(0, -rect.x)
  const top = Math.max(0, -rect.y)
  const right = Math.max(0, rect.x + rect.width - width)
  const bottom = Math.max(0, rect.y + rect.height - height)
  return (left + right) * rect.height + (top + bottom) * rect.width
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function nearestPointOnRect(rect: Rect, point: Point): Point {
  return {
    x: clamp(point.x, rect.x, rect.x + rect.width),
    y: clamp(point.y, rect.y, rect.y + rect.height),
  }
}

type Candidate = {
  rect: Rect
  anchor: Point
  score: number
}

function placeLabel(
  from: Point,
  to: Point,
  boxWidth: number,
  boxHeight: number,
  nodeRects: readonly Rect[],
  placedRects: readonly Rect[],
  canvasWidth: number,
  canvasHeight: number,
): Candidate {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  const ux = length === 0 ? 1 : dx / length
  const uy = length === 0 ? 0 : dy / length
  const nx = -uy
  const ny = ux
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }

  const fractions = [0.5, 0.38, 0.62]
  const radii = [0, 22, 42, 68, 104, 150, 204]
  const normalAngle = Math.atan2(ny, nx)
  const directions = Array.from({ length: 8 }, (_, index) => ({
    x: Math.cos(normalAngle + (index * Math.PI) / 4),
    y: Math.sin(normalAngle + (index * Math.PI) / 4),
  }))

  let best: Candidate | null = null
  for (const fraction of fractions) {
    const anchor = { x: from.x + dx * fraction, y: from.y + dy * fraction }
    for (const direction of directions) {
      for (const radius of radii) {
        const center = {
          x: anchor.x + direction.x * radius,
          y: anchor.y + direction.y * radius,
        }
        const rect = {
          x: center.x - boxWidth / 2,
          y: center.y - boxHeight / 2,
          width: boxWidth,
          height: boxHeight,
        }
        const nodeOverlap = nodeRects.reduce((sum, node) => sum + overlapArea(rect, node), 0)
        const labelOverlap = placedRects.reduce((sum, placed) => sum + overlapArea(rect, placed), 0)
        const offCanvas = outsideArea(rect, canvasWidth, canvasHeight)
        const distance = Math.hypot(center.x - mid.x, center.y - mid.y)
        const score = nodeOverlap * 500 + labelOverlap * 800 + offCanvas * 100 + distance * 0.02
        if (best === null || score < best.score) best = { rect, anchor, score }
      }
    }
  }
  return best!
}

/**
 * Deterministic greedy label placement. Short edges are placed first because
 * they have the least room to dodge their endpoint cards; later labels avoid
 * both the cards and every label already committed.
 */
export function layoutRelationLabels(
  nodeIds: readonly string[],
  edges: readonly RelationLabelEdge[],
  positions: ReadonlyMap<string, Point>,
  nodeSize: RelationLabelNodeSize,
  canvas: { width: number; height: number },
  options: RelationLabelOptions = {},
): ReadonlyMap<string, RelationLabelPlacement> {
  const opts = { ...DEFAULTS, ...options }
  const nodeSet = new Set(nodeIds)
  const nodeRects: Rect[] = nodeIds.flatMap((id) => {
    const point = positions.get(id)
    if (!point) return []
    return [
      {
        x: point.x - nodeSize.width / 2 - opts.nodePadding,
        y: point.y - nodeSize.height / 2 - opts.nodePadding,
        width: nodeSize.width + opts.nodePadding * 2,
        height: nodeSize.height + opts.nodePadding * 2,
      },
    ]
  })

  const pending = edges
    .flatMap((edge, index) => {
      if (!nodeSet.has(edge.fromId) || !nodeSet.has(edge.toId)) return []
      const from = positions.get(edge.fromId)
      const to = positions.get(edge.toId)
      if (!from || !to || edge.label.trim() === '') return []
      const length = Math.hypot(to.x - from.x, to.y - from.y)
      const wrapped = wrapRelationLabel(edge.label, opts.maxTextWidth, opts.fontSize, opts.maxLines)
      if (wrapped.lines.length === 0) return []
      const textWidth = Math.max(
        ...wrapped.lines.map((line) => estimateTextWidth(line, opts.fontSize)),
      )
      return [
        {
          edge,
          from,
          to,
          length,
          index,
          wrapped,
          boxWidth: Math.ceil(textWidth + opts.paddingX * 2),
          boxHeight: Math.ceil(wrapped.lines.length * opts.lineHeight + opts.paddingY * 2),
        },
      ]
    })
    .sort((a, b) => a.length - b.length || a.index - b.index)

  const placements = new Map<string, RelationLabelPlacement>()
  const placedRects: Rect[] = []
  for (const item of pending) {
    const candidate = placeLabel(
      item.from,
      item.to,
      item.boxWidth,
      item.boxHeight,
      nodeRects,
      placedRects,
      canvas.width,
      canvas.height,
    )
    const target = nearestPointOnRect(candidate.rect, candidate.anchor)
    const leaderDistance = Math.hypot(target.x - candidate.anchor.x, target.y - candidate.anchor.y)
    placements.set(item.edge.id, {
      id: item.edge.id,
      lines: item.wrapped.lines,
      truncated: item.wrapped.truncated,
      rect: candidate.rect,
      anchor: candidate.anchor,
      leader:
        leaderDistance > 3 ? { from: candidate.anchor, to: target } : null,
    })
    placedRects.push(candidate.rect)
  }
  return placements
}
