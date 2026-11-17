import { describe, expect, it } from 'vitest'
import type { ProductionRoll, ProductionTextNode } from '@dreamloom/script-core'
import {
  patchProductionTextNode,
  setProductionTextReferenceNode,
  type ProductionTextNodePatch,
} from './text-nodes.js'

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

const roll = (textNodes: ProductionTextNode[]): ProductionRoll => ({
  id: 'roll_1' as ProductionRoll['id'],
  episodeId: 'episode_1' as ProductionRoll['episodeId'],
  sceneId: 'scene_1' as ProductionRoll['sceneId'],
  order: 0,
  textNodes,
  createdAt: 1,
})

describe('text nodes', () => {
  it('patches text without mutating the previous roll', () => {
    const current = roll([textNode('ptext_1', { text: '旧内容' })])
    const next = patchProductionTextNode(current, 'ptext_1' as ProductionTextNode['id'], {
      text: '新内容',
      format: 'markdown',
    })

    expect(next?.textNodes?.[0]).toMatchObject({
      text: '新内容',
      format: 'markdown',
    })
    expect(next?.textNodes?.[0]?.updatedAt).toBeGreaterThan(1)
    expect(current.textNodes?.[0]?.text).toBe('旧内容')
  })

  it('returns null for a missing node and supports empty patches', () => {
    const current = roll([textNode('ptext_1')])
    expect(
      patchProductionTextNode(current, 'ptext_missing' as ProductionTextNode['id'], {}),
    ).toBeNull()
    expect(
      patchProductionTextNode(current, 'ptext_1' as ProductionTextNode['id'], {}),
    ).not.toBeNull()
  })

  it('adds and removes references idempotently', () => {
    const current = roll([textNode('ptext_1'), textNode('ptext_2', { createdAt: 2 })])
    const connected = setProductionTextReferenceNode(
      current,
      'ptext_2' as ProductionTextNode['id'],
      'ptext_1',
      true,
    )
    expect(connected?.textNodes?.[1]?.referenceNodeIds).toEqual(['ptext_1'])

    const duplicate = setProductionTextReferenceNode(
      connected!,
      'ptext_2' as ProductionTextNode['id'],
      'ptext_1',
      true,
    )
    expect(duplicate).toBe(connected)

    const disconnected = setProductionTextReferenceNode(
      duplicate!,
      'ptext_2' as ProductionTextNode['id'],
      'ptext_1',
      false,
    )
    expect(disconnected?.textNodes?.[1]?.referenceNodeIds).toEqual([])
  })

  it('accepts all patch fields', () => {
    const patch: ProductionTextNodePatch = {
      name: '镜头备忘',
      text: '暖金色侧逆光',
      format: 'plain',
      referenceNodeIds: ['image:pimage_1'],
    }
    expect(patch.text).toBe('暖金色侧逆光')
  })
})
