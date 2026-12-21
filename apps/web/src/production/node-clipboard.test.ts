import { describe, expect, it } from 'vitest'
import type {
  ProductionFieldNode,
  ProductionImageNode,
  ProductionLabelNode,
  ProductionRoll,
  ProductionTextNode,
  ProductionVideoNode,
} from '@dreamloom/script-core'
import {
  createProductionNodeClipboard,
  duplicateProductionNodeClipboard,
  pasteProductionNodeClipboard,
  productionNodeCopyable,
  productionNodeRenameable,
} from './node-clipboard.js'

const imageNode = (
  id: string,
  over: Partial<ProductionImageNode> = {},
): ProductionImageNode => ({
  id: id as ProductionImageNode['id'],
  prompt: '',
  createdAt: 1,
  updatedAt: 1,
  ...over,
})

const textNode = (
  id: string,
  over: Partial<ProductionTextNode> = {},
): ProductionTextNode => ({
  id: id as ProductionTextNode['id'],
  text: '',
  createdAt: 1,
  updatedAt: 1,
  ...over,
})

const videoNode = (
  id: string,
  over: Partial<ProductionVideoNode> = {},
): ProductionVideoNode => ({
  id,
  name: '视频',
  assetId: 'asset_video',
  createdAt: 1,
  ...over,
})

const labelNode = (
  id: string,
  over: Partial<ProductionLabelNode> = {},
): ProductionLabelNode => ({
  id: id as ProductionLabelNode['id'],
  text: '',
  createdAt: 1,
  updatedAt: 1,
  ...over,
})

const fieldNode = (
  id: string,
  over: Partial<ProductionFieldNode> = {},
): ProductionFieldNode => ({
  id: id as ProductionFieldNode['id'],
  width: 640,
  height: 420,
  createdAt: 1,
  updatedAt: 1,
  ...over,
})

const roll = (over: Partial<ProductionRoll> = {}): ProductionRoll => ({
  id: 'roll_1' as ProductionRoll['id'],
  episodeId: 'episode_1' as ProductionRoll['episodeId'],
  sceneId: 'scene_1' as ProductionRoll['sceneId'],
  order: 0,
  createdAt: 1,
  ...over,
})

describe('production node clipboard', () => {
  it('limits copy and rename to canvas-owned node kinds', () => {
    expect(productionNodeCopyable('image')).toBe(true)
    expect(productionNodeCopyable('text')).toBe(true)
    expect(productionNodeCopyable('video')).toBe(true)
    expect(productionNodeCopyable('label')).toBe(true)
    expect(productionNodeCopyable('field')).toBe(true)
    expect(productionNodeCopyable('shoot')).toBe(false)
    expect(productionNodeCopyable('roll')).toBe(false)
    expect(productionNodeCopyable('stage')).toBe(false)

    expect(productionNodeRenameable('image')).toBe(true)
    expect(productionNodeRenameable('text')).toBe(true)
    expect(productionNodeRenameable('video')).toBe(true)
    expect(productionNodeRenameable('label')).toBe(true)
    expect(productionNodeRenameable('field')).toBe(true)
    expect(productionNodeRenameable('roll')).toBe(true)
    expect(productionNodeRenameable('shoot')).toBe(false)
  })

  it('copies and pastes an image node with fresh identity and preserved content', () => {
    const source = roll({
      imageNodes: [
        imageNode('pimage_a', {
          name: '卡片 A',
          kind: 'generate',
          prompt: '暖金色侧逆光',
          aspectRatio: '16:9',
          imageAssetId: 'asset_image',
          imageVersionAssetIds: ['asset_image'],
          referenceAssetIds: ['asset_ref'],
          operationId: 'op_old',
          createdAt: 10,
          updatedAt: 20,
        }),
      ],
    })
    const clipboard = createProductionNodeClipboard(source, [
      { id: 'image:pimage_a', position: { x: 100, y: 200 } },
    ])
    expect(clipboard).not.toBeNull()

    const result = pasteProductionNodeClipboard(source, clipboard!, { x: 300, y: 400 })
    expect(result).not.toBeNull()
    const pasted = result!.roll.imageNodes?.[1]
    expect(pasted).toBeDefined()
    expect(pasted!.id).not.toBe('pimage_a')
    expect(result!.nodeIds).toEqual([`image:${pasted!.id}`])
    expect(pasted).toMatchObject({
      name: '卡片 A',
      kind: 'generate',
      prompt: '暖金色侧逆光',
      aspectRatio: '16:9',
      imageAssetId: 'asset_image',
      imageVersionAssetIds: ['asset_image'],
      referenceAssetIds: ['asset_ref'],
    })
    expect(pasted!.operationId).not.toBe('op_old')
    expect(pasted!.createdAt).not.toBe(10)
    expect(result!.roll.nodePositions?.[`image:${pasted!.id}`]).toEqual({ x: 300, y: 400 })
    expect(source.imageNodes).toHaveLength(1)
  })

  it('remaps references between copied nodes and keeps entity references', () => {
    const source = roll({
      imageNodes: [imageNode('pimage_a', { name: '原图' })],
      textNodes: [
        textNode('ptext_b', {
          text: '参考原图',
          referenceNodeIds: ['image:pimage_a', 'character:char_1', 'set:set_1'],
        }),
      ],
    })
    const clipboard = createProductionNodeClipboard(source, [
      { id: 'image:pimage_a', position: { x: 100, y: 100 } },
      { id: 'text:ptext_b', position: { x: 220, y: 140 } },
    ])
    const target = roll({ id: 'roll_2' as ProductionRoll['id'] })
    const result = pasteProductionNodeClipboard(target, clipboard!, { x: 10, y: 20 })
    expect(result).not.toBeNull()

    const pastedImage = result!.roll.imageNodes![0]!
    const pastedText = result!.roll.textNodes![0]!
    expect(pastedImage.id).not.toBe('pimage_a')
    expect(pastedText.id).not.toBe('ptext_b')
    expect(pastedText.referenceNodeIds).toEqual([
      `image:${pastedImage.id}`,
      'character:char_1',
      'set:set_1',
    ])
    expect(result!.roll.nodePositions?.[`image:${pastedImage.id}`]).toEqual({ x: 10, y: 20 })
    expect(result!.roll.nodePositions?.[`text:${pastedText.id}`]).toEqual({ x: 130, y: 60 })
  })

  it('drops node references missing from the target roll and keeps existing ones', () => {
    const source = roll({
      imageNodes: [imageNode('pimage_a')],
      textNodes: [
        textNode('ptext_b', {
          referenceNodeIds: ['image:pimage_a', 'image:pimage_existing', 'prop:prop_1'],
        }),
      ],
    })
    const clipboard = createProductionNodeClipboard(source, [
      { id: 'text:ptext_b', position: { x: 0, y: 0 } },
    ])
    const target = roll({
      id: 'roll_2' as ProductionRoll['id'],
      imageNodes: [imageNode('pimage_existing')],
    })
    const result = pasteProductionNodeClipboard(target, clipboard!, { x: 0, y: 0 })
    expect(result!.roll.textNodes?.[0]?.referenceNodeIds).toEqual([
      'image:pimage_existing',
      'prop:prop_1',
    ])
  })

  it('never copies the shoot node or creates one on paste', () => {
    const source = roll({ shootReferenceNodeIds: ['image:pimage_a'], imageNodes: [imageNode('pimage_a')] })
    expect(
      createProductionNodeClipboard(source, [{ id: 'shoot', position: { x: 0, y: 0 } }]),
    ).toBeNull()
    expect(
      createProductionNodeClipboard(source, [
        { id: 'shoot', position: { x: 0, y: 0 } },
        { id: 'image:pimage_a', position: { x: 100, y: 0 } },
      ])?.items.map((item) => item.kind),
    ).toEqual(['image'])

    const clipboard = createProductionNodeClipboard(source, [
      { id: 'image:pimage_a', position: { x: 100, y: 0 } },
    ])!
    const result = pasteProductionNodeClipboard(source, clipboard, { x: 200, y: 0 })
    expect(result!.nodeIds.every((id) => !id.startsWith('shoot'))).toBe(true)
    expect(result!.roll.imageNodes).toHaveLength(2)
  })

  it('copies video nodes while preserving their media and stage origin', () => {
    const source = roll({
      videoNodes: [videoNode('take_a', { name: '试拍', sourceStageId: 'stage_1' })],
    })
    const clipboard = createProductionNodeClipboard(source, [
      { id: 'video:take_a', position: { x: 40, y: 60 } },
    ])
    const result = pasteProductionNodeClipboard(source, clipboard!, { x: 0, y: 0 })
    const pasted = result!.roll.videoNodes![1]!
    expect(pasted.id).not.toBe('take_a')
    expect(pasted).toMatchObject({ name: '试拍', assetId: 'asset_video', sourceStageId: 'stage_1' })
  })

  it('remaps the composite editor source node id when duplicating', () => {
    const source = roll({
      imageNodes: [
        imageNode('pimage_a', { name: '底图' }),
        imageNode('pimage_edit', {
          kind: 'composite',
          editor: {
            version: 1,
            width: 100,
            height: 100,
            sourceNodeId: 'pimage_a',
            sourceAssetId: 'asset_image',
            layers: [],
          },
        }),
      ],
    })
    const clipboard = createProductionNodeClipboard(source, [
      { id: 'image:pimage_a', position: { x: 0, y: 0 } },
      { id: 'image:pimage_edit', position: { x: 100, y: 0 } },
    ])
    const result = pasteProductionNodeClipboard(source, clipboard!, { x: 0, y: 300 })
    const pastedEdit = result!.roll.imageNodes![3]!
    const pastedSource = result!.roll.imageNodes![2]!
    expect(pastedEdit.editor?.sourceNodeId).toBe(pastedSource.id)
  })

  it('duplicates nodes with an offset and leaves the source roll untouched', () => {
    const source = roll({
      imageNodes: [imageNode('pimage_a')],
      nodePositions: { 'image:pimage_a': { x: 100, y: 200 } },
    })
    const result = duplicateProductionNodeClipboard(source, [
      { id: 'image:pimage_a', position: { x: 100, y: 200 } },
    ])
    expect(result).not.toBeNull()
    const pasted = result!.roll.imageNodes![1]!
    expect(pasted.id).not.toBe('pimage_a')
    expect(result!.roll.nodePositions?.[`image:${pasted.id}`]).toEqual({ x: 132, y: 232 })
    expect(source.imageNodes).toHaveLength(1)
  })

  it('copies and pastes a label with fresh identity', () => {
    const source = roll({
      labelNodes: [labelNode('plabel_a', { text: '雨夜灯光', createdAt: 10, updatedAt: 20 })],
    })
    const clipboard = createProductionNodeClipboard(source, [
      { id: 'label:plabel_a', position: { x: 40, y: 60 } },
    ])
    const result = pasteProductionNodeClipboard(source, clipboard!, { x: 100, y: 80 })
    const pasted = result!.roll.labelNodes![1]!
    expect(pasted.id).not.toBe('plabel_a')
    expect(pasted.text).toBe('雨夜灯光')
    expect(result!.nodeIds).toEqual([`label:${pasted.id}`])
    expect(result!.roll.nodePositions?.[`label:${pasted.id}`]).toEqual({ x: 100, y: 80 })
    expect(source.labelNodes).toHaveLength(1)
  })

  it('copies a field with its members and remaps their ids and positions', () => {
    const source = roll({
      imageNodes: [imageNode('pimage_a', { name: '子图' })],
      labelNodes: [labelNode('plabel_a', { text: '子标注' })],
      fieldNodes: [
        fieldNode('pfield_a', {
          name: '灯光区',
          color: 'cyan',
          nodeIds: ['image:pimage_a', 'label:plabel_a'],
        }),
      ],
    })
    const absolutePositions = {
      'field:pfield_a': { x: 100, y: 100 },
      'image:pimage_a': { x: 160, y: 200 },
      'label:plabel_a': { x: 220, y: 260 },
    }
    const clipboard = createProductionNodeClipboard(
      source,
      [{ id: 'field:pfield_a', position: absolutePositions['field:pfield_a'] }],
      absolutePositions,
    )!
    expect(clipboard.items.map((item) => item.kind)).toEqual(['field', 'image', 'label'])

    const result = pasteProductionNodeClipboard(source, clipboard, { x: 500, y: 300 })
    const pastedField = result!.roll.fieldNodes![1]!
    const pastedImage = result!.roll.imageNodes![1]!
    const pastedLabel = result!.roll.labelNodes![1]!
    expect(pastedField).toMatchObject({ name: '灯光区', color: 'cyan' })
    expect(pastedField.nodeIds).toEqual([`image:${pastedImage.id}`, `label:${pastedLabel.id}`])
    expect(result!.roll.nodePositions?.[`field:${pastedField.id}`]).toEqual({ x: 500, y: 300 })
    expect(result!.roll.nodePositions?.[`image:${pastedImage.id}`]).toEqual({ x: 560, y: 400 })
    expect(result!.roll.nodePositions?.[`label:${pastedLabel.id}`]).toEqual({ x: 620, y: 460 })
    expect(source.fieldNodes).toHaveLength(1)
  })

  it('duplicates a field and its children with the configured offset', () => {
    const source = roll({
      imageNodes: [imageNode('pimage_a')],
      fieldNodes: [fieldNode('pfield_a', { nodeIds: ['image:pimage_a'] })],
      nodePositions: {
        'field:pfield_a': { x: 100, y: 100 },
        'image:pimage_a': { x: 180, y: 160 },
      },
    })
    const result = duplicateProductionNodeClipboard(
      source,
      [{ id: 'field:pfield_a', position: { x: 100, y: 100 } }],
      32,
      { 'image:pimage_a': { x: 180, y: 160 } },
    )!
    const pastedField = result.roll.fieldNodes![1]!
    const pastedImage = result.roll.imageNodes![1]!
    expect(result.roll.nodePositions?.[`field:${pastedField.id}`]).toEqual({ x: 132, y: 132 })
    expect(result.roll.nodePositions?.[`image:${pastedImage.id}`]).toEqual({ x: 212, y: 192 })
    expect(pastedField.nodeIds).toEqual([`image:${pastedImage.id}`])
  })
})
