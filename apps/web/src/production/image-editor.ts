import { createId } from '@dreamloom/script-core'
import type {
  ProductionImageEditorBrushLayer,
  ProductionImageEditorDocument,
  ProductionImageEditorImageLayer,
  ProductionImageEditorLayer,
  ProductionImageEditorPoint,
  ProductionImageEditorShape,
  ProductionImageEditorShapeLayer,
  ProductionImageEditorTextLayer,
  ProductionImageEditorVectorLayer,
} from '@dreamloom/script-core'

export const IMAGE_EDITOR_MAX_SIZE = 2048
export const EDITOR_MIN_SIZE = 24

export type EditorBounds = { x: number; y: number; width: number; height: number }

export function editorMarqueeBounds(
  start: ProductionImageEditorPoint,
  end: ProductionImageEditorPoint,
): EditorBounds {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  }
}

export function editorBoundsIntersect(a: EditorBounds, b: EditorBounds): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  )
}

function rotateBoundsPoint(
  point: ProductionImageEditorPoint,
  rotation: number,
): ProductionImageEditorPoint {
  if (rotation === 0) return point
  const radians = rotation * Math.PI / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return {
    x: point.x * cos - point.y * sin,
    y: point.x * sin + point.y * cos,
  }
}

export function editorLayerWorldBounds(layer: ProductionImageEditorLayer): EditorBounds {
  const local = layer.type === 'brush'
    ? editorBrushBounds(layer.strokes)
    : layer.type === 'text'
      ? {
          x: 0,
          y: 0,
          width: Math.max(1, layer.width),
          height: Math.max(
            1,
            layer.height ?? layer.fontSize * (layer.lineHeight ?? 1) *
              Math.max(1, layer.text.split('\n').length),
          ),
        }
      : {
          x: 0,
          y: 0,
          width: Math.max(1, layer.width),
          height: Math.max(1, layer.height),
        }
  const scaleX = layer.type === 'brush' ? layer.scaleX ?? 1 : 1
  const scaleY = layer.type === 'brush' ? layer.scaleY ?? 1 : 1
  const corners = [
    { x: local.x * scaleX, y: local.y * scaleY },
    { x: (local.x + local.width) * scaleX, y: local.y * scaleY },
    { x: local.x * scaleX, y: (local.y + local.height) * scaleY },
    { x: (local.x + local.width) * scaleX, y: (local.y + local.height) * scaleY },
  ].map((point) => rotateBoundsPoint(point, layer.rotation ?? 0))
  const xs = corners.map((point) => point.x + (layer.x ?? 0))
  const ys = corners.map((point) => point.y + (layer.y ?? 0))
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  return {
    x: left,
    y: top,
    width: Math.max(1, Math.max(...xs) - left),
    height: Math.max(1, Math.max(...ys) - top),
  }
}

export function editorSelectionBounds(
  layers: ProductionImageEditorLayer[],
): EditorBounds | null {
  return editorBoundsUnion(layers.map(editorLayerWorldBounds))
}

export function editorBoundsUnion(bounds: EditorBounds[]): EditorBounds | null {
  if (bounds.length === 0) return null
  const left = Math.min(...bounds.map((item) => item.x))
  const top = Math.min(...bounds.map((item) => item.y))
  const right = Math.max(...bounds.map((item) => item.x + item.width))
  const bottom = Math.max(...bounds.map((item) => item.y + item.height))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export function commitEditorLayerTransform(
  layer: ProductionImageEditorLayer,
  pose: ProductionImageEditorPoint & { rotation: number },
  scale: number,
): ProductionImageEditorLayer {
  if (layer.type === 'brush') {
    return {
      ...layer, ...pose,
      scaleX: (layer.scaleX ?? 1) * scale,
      scaleY: (layer.scaleY ?? 1) * scale,
    }
  }
  const width = layer.width * scale
  if (layer.type === 'text') {
    return {
      ...layer, ...pose, width,
      fontSize: layer.fontSize * scale,
      ...(layer.height !== undefined ? { height: layer.height * scale } : {}),
      ...(layer.letterSpacing !== undefined ? { letterSpacing: layer.letterSpacing * scale } : {}),
    }
  }
  const height = layer.height * scale
  if (layer.type === 'vector') {
    return { ...layer, ...pose, width, height, strokeWidth: layer.strokeWidth * scale }
  }
  if (layer.type === 'shape') {
    return {
      ...layer, ...pose, width, height,
      ...(layer.strokeWidth !== undefined ? { strokeWidth: layer.strokeWidth * scale } : {}),
      ...(layer.cornerRadius !== undefined ? { cornerRadius: layer.cornerRadius * scale } : {}),
    }
  }
  return { ...layer, ...pose, width, height }
}

export function editorBrushBounds(strokes: ProductionImageEditorBrushLayer['strokes']): EditorBounds {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const { points, width } of strokes) {
    const radius = width / 2
    for (const point of points) {
      left = Math.min(left, point.x - radius)
      top = Math.min(top, point.y - radius)
      right = Math.max(right, point.x + radius)
      bottom = Math.max(bottom, point.y + radius)
    }
  }
  return Number.isFinite(left)
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : { x: 0, y: 0, width: EDITOR_MIN_SIZE, height: EDITOR_MIN_SIZE }
}

function vectorLayerRawPoints(layer: ProductionImageEditorVectorLayer): ProductionImageEditorPoint[] {
  return layer.points.map((point) => ({
    x: point.x * layer.width,
    y: point.y * layer.height,
  }))
}

function rotateVectorPoint(
  point: ProductionImageEditorPoint,
  rotation: number,
): ProductionImageEditorPoint {
  const radians = rotation * Math.PI / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return {
    x: point.x * cos - point.y * sin,
    y: point.x * sin + point.y * cos,
  }
}

function unrotateVectorPoint(
  point: ProductionImageEditorPoint,
  rotation: number,
): ProductionImageEditorPoint {
  return rotateVectorPoint(point, -rotation)
}

function rebaseVectorLayer(
  layer: ProductionImageEditorVectorLayer,
  rawPoints: ProductionImageEditorPoint[],
): ProductionImageEditorVectorLayer {
  const left = Math.min(...rawPoints.map((point) => point.x))
  const top = Math.min(...rawPoints.map((point) => point.y))
  const right = Math.max(...rawPoints.map((point) => point.x))
  const bottom = Math.max(...rawPoints.map((point) => point.y))
  const width = Math.max(1, right - left)
  const height = Math.max(1, bottom - top)
  const originOffset = rotateVectorPoint({ x: left, y: top }, layer.rotation)
  return {
    ...layer,
    x: layer.x + originOffset.x,
    y: layer.y + originOffset.y,
    width,
    height,
    points: rawPoints.map((point) => ({
      x: (point.x - left) / width,
      y: (point.y - top) / height,
    })),
  }
}

export function editorVectorWorldPoint(
  layer: ProductionImageEditorVectorLayer,
  index: number,
): ProductionImageEditorPoint | null {
  const point = layer.points[index]
  if (!point) return null
  const local = rotateVectorPoint({
    x: point.x * layer.width,
    y: point.y * layer.height,
  }, layer.rotation)
  return { x: layer.x + local.x, y: layer.y + local.y }
}

export function editorVectorSegmentMidpoint(
  layer: ProductionImageEditorVectorLayer,
  index: number,
): ProductionImageEditorPoint | null {
  const nextIndex = index + 1
  if (nextIndex >= layer.points.length && layer.closed !== true) return null
  const start = editorVectorWorldPoint(layer, index)
  const end = editorVectorWorldPoint(layer, nextIndex % layer.points.length)
  return start && end ? { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 } : null
}

export function moveEditorVectorAnchor(
  layer: ProductionImageEditorVectorLayer,
  index: number,
  worldPoint: ProductionImageEditorPoint,
): ProductionImageEditorVectorLayer {
  const points = vectorLayerRawPoints(layer)
  if (!points[index]) return layer
  const local = unrotateVectorPoint({
    x: worldPoint.x - layer.x,
    y: worldPoint.y - layer.y,
  }, layer.rotation)
  points[index] = local
  return rebaseVectorLayer(layer, points)
}

export function insertEditorVectorAnchor(
  layer: ProductionImageEditorVectorLayer,
  index: number,
  worldPoint: ProductionImageEditorPoint,
): ProductionImageEditorVectorLayer {
  const points = vectorLayerRawPoints(layer)
  const local = unrotateVectorPoint({
    x: worldPoint.x - layer.x,
    y: worldPoint.y - layer.y,
  }, layer.rotation)
  points.splice(Math.max(0, Math.min(points.length, index)), 0, local)
  return rebaseVectorLayer(layer, points)
}

export function removeEditorVectorAnchor(
  layer: ProductionImageEditorVectorLayer,
  index: number,
): ProductionImageEditorVectorLayer {
  if (layer.points.length <= 2 || !layer.points[index]) return layer
  const points = vectorLayerRawPoints(layer)
  points.splice(index, 1)
  return rebaseVectorLayer(layer, points)
}

export function editorAlignmentStops(bounds: EditorBounds[], axis: 'x' | 'y') {
  const size = axis === 'x' ? 'width' : 'height'
  return bounds.flatMap((rect) => [rect[axis], rect[axis] + rect[size] / 2, rect[axis] + rect[size]])
}

export function nearestEditorGuide(positions: number[], guides: number[], threshold: number) {
  let closest: { offset: number; guide: number } | null = null
  for (const position of positions) {
    for (const guide of guides) {
      const offset = guide - position
      if (Math.abs(offset) <= threshold && (closest === null || Math.abs(offset) < Math.abs(closest.offset))) {
        closest = { offset, guide }
      }
    }
  }
  return closest
}

export function editorSnap(bounds: EditorBounds, targets: EditorBounds[], threshold: number) {
  const snap = (axis: 'x' | 'y') => nearestEditorGuide(
    editorAlignmentStops([bounds], axis), editorAlignmentStops(targets, axis), threshold,
  )
  return { horizontal: snap('x'), vertical: snap('y') }
}

export function editorSnapResize<T extends EditorBounds & { rotation: number }>(
  box: T,
  corner: string,
  targets: EditorBounds[],
  threshold: number,
  keepRatio: boolean,
) {
  const left = corner.endsWith('left')
  const top = corner.startsWith('top')
  const cos = Math.cos(box.rotation)
  const sin = Math.sin(box.rotation)
  const diagonalWidth = left ? -box.width : box.width
  const diagonalHeight = top ? -box.height : box.height
  const diagonalX = diagonalWidth * cos - diagonalHeight * sin
  const diagonalY = diagonalWidth * sin + diagonalHeight * cos
  const cornerX = box.x + (left ? 0 : box.width * cos) - (top ? 0 : box.height * sin)
  const cornerY = box.y + (left ? 0 : box.width * sin) + (top ? 0 : box.height * cos)
  const xStops = editorAlignmentStops(targets, 'x')
  const yStops = editorAlignmentStops(targets, 'y')
  const horizontal = nearestEditorGuide([cornerX], xStops, threshold)
  const vertical = nearestEditorGuide([cornerY], yStops, threshold)
  let dx = horizontal?.offset ?? 0
  let dy = vertical?.offset ?? 0

  if (keepRatio) {
    const length = Math.hypot(diagonalX, diagonalY)
    const adjustments = [
      horizontal && Math.abs(diagonalX) > 1e-6 ? dx / diagonalX : Infinity,
      vertical && Math.abs(diagonalY) > 1e-6 ? dy / diagonalY : Infinity,
    ]
    const [horizontalScale = Infinity, verticalScale = Infinity] = adjustments
    const closest = Math.abs(horizontalScale) <= Math.abs(verticalScale) ? horizontalScale : verticalScale
    const adjustment = Math.abs(closest) * length <= threshold ? closest : 0
    dx = diagonalX * adjustment
    dy = diagonalY * adjustment
  }

  const localX = dx * cos + dy * sin
  const localY = dy * cos - dx * sin
  const shiftX = left ? localX : 0
  const shiftY = top ? localY : 0
  return {
    box: {
      ...box,
      x: box.x + shiftX * cos - shiftY * sin,
      y: box.y + shiftX * sin + shiftY * cos,
      width: box.width + (left ? -localX : localX),
      height: box.height + (top ? -localY : localY),
    },
    guides: {
      x: nearestEditorGuide([cornerX + dx], xStops, 1e-6)?.guide ?? null,
      y: nearestEditorGuide([cornerY + dy], yStops, 1e-6)?.guide ?? null,
    },
  }
}

export function cropEditorFrame(document: ProductionImageEditorDocument, bounds: EditorBounds): ProductionImageEditorDocument {
  const x = Math.round(bounds.x)
  const y = Math.round(bounds.y)
  const width = Math.round(bounds.width)
  const height = Math.round(bounds.height)
  if (x === 0 && y === 0 && width === document.width && height === document.height) return document
  return {
    ...document, width, height,
    layers: document.layers.map((layer) => ({
      ...layer, x: (layer.x ?? 0) - x, y: (layer.y ?? 0) - y,
    })),
  }
}

export function resizeEditorDimensions(
  bounds: { width: number; height: number },
  axis: 'width' | 'height',
  value: number,
  locked: boolean,
  max: number,
  min = 1,
) {
  const otherAxis = axis === 'width' ? 'height' : 'width'
  const ratio = bounds[otherAxis] / bounds[axis]
  if (!locked || !Number.isFinite(ratio) || ratio <= 0) {
    return { ...bounds, [axis]: Math.min(max, Math.max(min, Math.round(value))) }
  }
  const limit = Math.min(max, max / ratio)
  const size = Math.max(1, Math.round(Math.min(limit, Math.max(min, min / ratio, value))))
  return {
    [axis]: size,
    [otherAxis]: Math.max(1, Math.min(max, Math.round(size * ratio))),
  } as { width: number; height: number }
}

export function normalizedEditorSize(
  width: number,
  height: number,
  maxSize = IMAGE_EDITOR_MAX_SIZE,
): { width: number; height: number } {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 1
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 1
  const scale = Math.min(1, maxSize / Math.max(safeWidth, safeHeight))
  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale)),
  }
}

export function createImageEditorDocument(input: {
  sourceAssetId: string
  sourceNodeId?: string
  width: number
  height: number
}): ProductionImageEditorDocument {
  const size = normalizedEditorSize(input.width, input.height)
  return {
    version: 1,
    width: size.width,
    height: size.height,
    sourceAssetId: input.sourceAssetId,
    ...(input.sourceNodeId ? { sourceNodeId: input.sourceNodeId } : {}),
    layers: [
      {
        id: createId('piedlayer'),
        type: 'image',
        assetId: input.sourceAssetId,
        x: 0,
        y: 0,
        width: size.width,
        height: size.height,
        rotation: 0,
        opacity: 1,
      },
    ],
  }
}

export function createEditorTextLayer(input: {
  x: number
  y: number
  width: number
  fontSize?: number
  color?: string
}): ProductionImageEditorTextLayer {
  return {
    id: createId('piedlayer'),
    type: 'text',
    text: '',
    x: input.x,
    y: input.y,
    width: Math.max(24, input.width),
    fontSize: input.fontSize ?? 64,
    color: input.color ?? '#ffffff',
    rotation: 0,
    opacity: 1,
  }
}

export function createEditorShapeLayer(input: {
  shape: ProductionImageEditorShape
  x: number
  y: number
  width: number
  height: number
  fill?: string
  stroke?: string
  strokeWidth?: number
  cornerRadius?: number
}): ProductionImageEditorShapeLayer {
  return {
    id: createId('piedlayer'),
    type: 'shape',
    shape: input.shape,
    x: input.x,
    y: input.y,
    width: Math.max(EDITOR_MIN_SIZE, input.width),
    height: Math.max(EDITOR_MIN_SIZE, input.height),
    rotation: 0,
    opacity: 1,
    fill: input.fill ?? '#ffffff',
    ...(input.stroke ? { stroke: input.stroke } : {}),
    ...(input.strokeWidth !== undefined ? { strokeWidth: input.strokeWidth } : {}),
    ...(input.shape === 'rectangle' && input.cornerRadius !== undefined
      ? { cornerRadius: input.cornerRadius }
      : {}),
  }
}

export function createEditorVectorLayer(
  points: ProductionImageEditorPoint[],
  input: {
    closed?: boolean
    fill?: string
    stroke?: string
    strokeWidth?: number
    tension?: number
  } = {},
): ProductionImageEditorVectorLayer {
  const first = points[0] ?? { x: 0, y: 0 }
  const left = Math.min(...points.map((point) => point.x), first.x)
  const top = Math.min(...points.map((point) => point.y), first.y)
  const right = Math.max(...points.map((point) => point.x), first.x)
  const bottom = Math.max(...points.map((point) => point.y), first.y)
  const width = Math.max(1, right - left)
  const height = Math.max(1, bottom - top)
  return {
    id: createId('piedlayer'),
    type: 'vector',
    points: points.map((point) => ({
      x: (point.x - left) / width,
      y: (point.y - top) / height,
    })),
    x: left,
    y: top,
    width,
    height,
    rotation: 0,
    opacity: 1,
    ...(input.closed ? { closed: true } : {}),
    ...(input.fill ? { fill: input.fill } : {}),
    stroke: input.stroke ?? '#ffffff',
    strokeWidth: Math.max(0.5, input.strokeWidth ?? 4),
    ...(input.tension !== undefined ? { tension: input.tension } : {}),
  }
}

export function createEditorBrushLayer(): ProductionImageEditorBrushLayer {
  return {
    id: createId('piedlayer'),
    type: 'brush',
    strokes: [],
    opacity: 1,
  }
}

export function appendEditorLayer(
  document: ProductionImageEditorDocument,
  layer: ProductionImageEditorLayer,
): ProductionImageEditorDocument {
  return { ...document, layers: [...document.layers, layer] }
}

export function updateEditorLayer(
  document: ProductionImageEditorDocument,
  layerId: string,
  update: (layer: ProductionImageEditorLayer) => ProductionImageEditorLayer,
): ProductionImageEditorDocument {
  const index = document.layers.findIndex((layer) => layer.id === layerId)
  if (index < 0) return document
  const layers = [...document.layers]
  layers[index] = update(layers[index]!)
  return { ...document, layers }
}

export function patchEditorLayer(
  document: ProductionImageEditorDocument,
  layerId: string,
  patch:
    | Partial<ProductionImageEditorImageLayer>
    | Partial<ProductionImageEditorTextLayer>
    | Partial<ProductionImageEditorShapeLayer>
    | Partial<ProductionImageEditorVectorLayer>
    | Partial<ProductionImageEditorBrushLayer>,
): ProductionImageEditorDocument {
  return updateEditorLayer(document, layerId, (layer) => ({ ...layer, ...patch }) as ProductionImageEditorLayer)
}

export function removeEditorLayer(
  document: ProductionImageEditorDocument,
  layerId: string,
): ProductionImageEditorDocument {
  return {
    ...document,
    layers: document.layers.filter((layer) => layer.id !== layerId),
  }
}

/** `up` means visually above: move later in the paint order. */
export function moveEditorLayer(
  document: ProductionImageEditorDocument,
  layerId: string,
  direction: 'up' | 'down',
): ProductionImageEditorDocument {
  const index = document.layers.findIndex((layer) => layer.id === layerId)
  const target = index + (direction === 'up' ? 1 : -1)
  if (index < 0 || target < 0 || target >= document.layers.length) return document
  const layers = [...document.layers]
  const [layer] = layers.splice(index, 1)
  if (!layer) return document
  layers.splice(target, 0, layer)
  return { ...document, layers }
}

export function reorderEditorLayer(
  document: ProductionImageEditorDocument,
  fromId: string,
  toId: string,
): ProductionImageEditorDocument {
  if (fromId === toId) return document
  const displayed = [...document.layers].reverse()
  const fromIndex = displayed.findIndex((layer) => layer.id === fromId)
  const toIndex = displayed.findIndex((layer) => layer.id === toId)
  if (fromIndex < 0 || toIndex < 0) return document
  const [layer] = displayed.splice(fromIndex, 1)
  if (!layer) return document
  displayed.splice(toIndex, 0, layer)
  return { ...document, layers: displayed.reverse() }
}

export function fitEditorImageLayer(
  document: ProductionImageEditorDocument,
  layer: ProductionImageEditorImageLayer,
  margin = 0.9,
): ProductionImageEditorImageLayer {
  const ratio = layer.width / layer.height
  const availableWidth = document.width * margin
  const availableHeight = document.height * margin
  const width = Math.min(availableWidth, availableHeight * ratio)
  const height = width / ratio
  return {
    ...layer,
    x: (document.width - width) / 2,
    y: (document.height - height) / 2,
    width,
    height,
  }
}

export function editorExportPixelRatio(
  document: ProductionImageEditorDocument,
  viewScale: number,
  maxSize = IMAGE_EDITOR_MAX_SIZE,
): number {
  const safeScale = viewScale > 0 ? viewScale : 1
  const targetScale = Math.min(1, maxSize / Math.max(document.width, document.height))
  return targetScale / safeScale
}
