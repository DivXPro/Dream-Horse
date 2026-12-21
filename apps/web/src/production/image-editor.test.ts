import { describe, expect, test } from 'vitest'
import {
  appendEditorLayer,
  createEditorBrushLayer,
  createEditorShapeLayer,
  createEditorTextLayer,
  createEditorVectorLayer,
  createImageEditorDocument,
  cropEditorFrame,
  editorBoundsIntersect,
  editorLayerWorldBounds,
  editorMarqueeBounds,
  editorSelectionBounds,
  editorVectorWorldPoint,
  editorSnap,
  editorSnapResize,
  editorExportPixelRatio,
  fitEditorImageLayer,
  insertEditorVectorAnchor,
  moveEditorLayer,
  moveEditorVectorAnchor,
  normalizedEditorSize,
  removeEditorLayer,
  removeEditorVectorAnchor,
  reorderEditorLayer,
} from './image-editor.js'

describe('image editor document', () => {
  test('computes marquee intersections and combined selection bounds', () => {
    const document = createImageEditorDocument({
      sourceAssetId: 'asset_source',
      width: 1024,
      height: 1024,
    })
    const source = document.layers[0]!
    const text = {
      ...createEditorTextLayer({ x: 320, y: 180, width: 240 }),
      rotation: 90,
    }
    const rect = editorMarqueeBounds({ x: 280, y: 100 }, { x: 620, y: 520 })
    expect(rect).toEqual({ x: 280, y: 100, width: 340, height: 420 })
    expect(editorBoundsIntersect(rect, editorLayerWorldBounds(source))).toBe(true)
    expect(editorBoundsIntersect(
      { x: -400, y: -400, width: 100, height: 100 },
      editorLayerWorldBounds(text),
    )).toBe(false)
    expect(editorSelectionBounds([source, text])).toEqual({
      x: 0,
      y: 0,
      width: 1024,
      height: 1024,
    })
  })

  test('snaps each axis to the closest frame or layer alignment', () => {
    expect(editorSnap(
      { x: 47, y: 23, width: 20, height: 20 },
      [{ x: 0, y: 0, width: 100, height: 100 }, { x: 69, y: 20, width: 8, height: 10 }],
      5,
    )).toEqual({
      horizontal: { offset: 2, guide: 69 },
      vertical: { offset: 2, guide: 25 },
    })
  })

  test('snaps a proportional resize to the frame without moving the opposite corner', () => {
    expect(editorSnapResize(
      { x: 10, y: 20, width: 86, height: 43, rotation: 0 },
      'bottom-right',
      [{ x: 0, y: 0, width: 100, height: 100 }],
      8,
      true,
    )).toEqual({
      box: { x: 10, y: 20, width: 90, height: 45, rotation: 0 },
      guides: { x: 100, y: null },
    })
  })

  test('snaps a free resize to both guides while preserving the opposite corner', () => {
    expect(editorSnapResize(
      { x: 4, y: 3, width: 76, height: 67, rotation: 0 },
      'top-left',
      [{ x: 0, y: 0, width: 100, height: 100 }],
      8,
      false,
    )).toEqual({
      box: { x: 0, y: 0, width: 80, height: 70, rotation: 0 },
      guides: { x: 0, y: 0 },
    })
  })

  test('frame crop preserves layer content and moves it into the new coordinate space', () => {
    const document = createImageEditorDocument({ sourceAssetId: 'asset_source', width: 400, height: 300 })
    const cropped = cropEditorFrame(document, { x: 40, y: 25, width: 200, height: 180 })
    expect(cropped).toMatchObject({
      width: 200,
      height: 180,
      layers: [{ x: -40, y: -25, width: 400, height: 300 }],
    })
  })

  test('caps oversized source images and keeps a full-size image layer', () => {
    expect(normalizedEditorSize(4096, 2048)).toEqual({ width: 2048, height: 1024 })

    const document = createImageEditorDocument({
      sourceAssetId: 'asset_source',
      sourceNodeId: 'pimage_source',
      width: 4096,
      height: 2048,
    })

    expect(document.width).toBe(2048)
    expect(document.height).toBe(1024)
    expect(document.layers).toHaveLength(1)
    expect(document.layers[0]).toMatchObject({
      type: 'image',
      assetId: 'asset_source',
      width: 2048,
      height: 1024,
    })
  })

  test('keeps layer paint order editable without mutating the source document', () => {
    const document = createImageEditorDocument({
      sourceAssetId: 'asset_source',
      width: 1024,
      height: 1024,
    })
    const text = createEditorTextLayer({ x: 10, y: 20, width: 600 })
    const brush = createEditorBrushLayer()
    const withLayers = appendEditorLayer(appendEditorLayer(document, text), brush)

    expect(document.layers).toHaveLength(1)
    expect(withLayers.layers.map((layer) => layer.type)).toEqual(['image', 'text', 'brush'])

    const moved = moveEditorLayer(withLayers, brush.id, 'down')
    expect(moved.layers.map((layer) => layer.type)).toEqual(['image', 'brush', 'text'])

    const removed = removeEditorLayer(moved, text.id)
    expect(removed.layers.map((layer) => layer.type)).toEqual(['image', 'brush'])
    expect(withLayers.layers.map((layer) => layer.type)).toEqual(['image', 'text', 'brush'])
  })

  test('reorders top-down layer rows back into paint order', () => {
    const document = createImageEditorDocument({
      sourceAssetId: 'asset_source',
      width: 1024,
      height: 1024,
    })
    const text = createEditorTextLayer({ x: 10, y: 20, width: 600 })
    const brush = createEditorBrushLayer()
    const withLayers = appendEditorLayer(appendEditorLayer(document, text), brush)

    const reordered = reorderEditorLayer(withLayers, document.layers[0]!.id, brush.id)
    expect(reordered.layers.map((layer) => layer.type)).toEqual(['text', 'brush', 'image'])
    expect(withLayers.layers.map((layer) => layer.type)).toEqual(['image', 'text', 'brush'])
  })

  test('creates editable shapes and normalizes vector paths into transformable bounds', () => {
    const shape = createEditorShapeLayer({
      shape: 'rectangle',
      x: 40,
      y: 60,
      width: 240,
      height: 120,
      cornerRadius: 18,
    })
    expect(shape).toMatchObject({
      type: 'shape',
      shape: 'rectangle',
      x: 40,
      y: 60,
      width: 240,
      height: 120,
      fill: '#ffffff',
      cornerRadius: 18,
    })

    const vector = createEditorVectorLayer([
      { x: 120, y: 80 },
      { x: 220, y: 140 },
      { x: 160, y: 220 },
    ], { closed: true, fill: '#72a7ff' })
    expect(vector).toMatchObject({
      type: 'vector',
      x: 120,
      y: 80,
      width: 100,
      height: 140,
      closed: true,
      fill: '#72a7ff',
      stroke: '#ffffff',
      strokeWidth: 4,
    })
    expect(vector.points).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 3 / 7 },
      { x: 0.4, y: 1 },
    ])
  })

  test('moves, inserts and removes vector anchors without changing their world position', () => {
    const vector = {
      ...createEditorVectorLayer([
        { x: 120, y: 80 },
        { x: 220, y: 140 },
        { x: 160, y: 220 },
      ]),
      rotation: 30,
    }
    const target = { x: 310, y: 260 }
    const moved = moveEditorVectorAnchor(vector, 1, target)
    const movedWorld = editorVectorWorldPoint(moved, 1)
    expect(movedWorld).not.toBeNull()
    expect(movedWorld?.x).toBeCloseTo(target.x)
    expect(movedWorld?.y).toBeCloseTo(target.y)

    const inserted = insertEditorVectorAnchor(moved, 2, { x: 280, y: 300 })
    expect(inserted.points).toHaveLength(4)
    expect(editorVectorWorldPoint(inserted, 2)?.x).toBeCloseTo(280)
    expect(editorVectorWorldPoint(inserted, 2)?.y).toBeCloseTo(300)

    const removed = removeEditorVectorAnchor(inserted, 2)
    expect(removed.points).toHaveLength(3)
    expect(editorVectorWorldPoint(removed, 1)?.x).toBeCloseTo(target.x)
    expect(editorVectorWorldPoint(removed, 1)?.y).toBeCloseTo(target.y)

    const line = createEditorVectorLayer([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ])
    expect(removeEditorVectorAnchor(line, 0).points).toHaveLength(2)
  })

  test('fits an image layer inside the canvas and exports at document resolution', () => {
    const document = createImageEditorDocument({
      sourceAssetId: 'asset_source',
      width: 1200,
      height: 800,
    })
    const layer = document.layers[0]
    if (!layer || layer.type !== 'image') throw new Error('expected source image layer')

    const fitted = fitEditorImageLayer(
      document,
      { ...layer, x: 0, y: 0, width: 2400, height: 800 },
      0.5,
    )

    expect(fitted.width).toBeCloseTo(600)
    expect(fitted.height).toBeCloseTo(200)
    expect(fitted.x).toBeCloseTo(300)
    expect(fitted.y).toBeCloseTo(300)
    expect(editorExportPixelRatio(document, 0.5)).toBe(2)

    const large = createImageEditorDocument({
      sourceAssetId: 'asset_large',
      width: 2048,
      height: 2048,
    })
    expect(editorExportPixelRatio(large, 1)).toBe(1)
  })
})
