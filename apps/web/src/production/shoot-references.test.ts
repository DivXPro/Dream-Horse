import { describe, expect, it } from 'vitest'
import type { ProductionRoll, ProductionTextNode } from '@dreamloom/script-core'
import {
  productionShootPromptText,
  setProductionShootExcludedNode,
  setProductionShootReferenceNode,
} from './shoot-references.js'

const textNode = (id: string, text: string, createdAt: number): ProductionTextNode => ({
  id: id as ProductionTextNode['id'],
  text,
  createdAt,
  updatedAt: createdAt,
})

const roll = (over: Partial<ProductionRoll> = {}): ProductionRoll => ({
  id: 'roll_1' as ProductionRoll['id'],
  episodeId: 'episode_1' as ProductionRoll['episodeId'],
  sceneId: 'scene_1' as ProductionRoll['sceneId'],
  order: 0,
  createdAt: 1,
  ...over,
})

describe('shoot references', () => {
  it('adds and removes explicit inputs idempotently without mutating the roll', () => {
    const current = roll()
    const connected = setProductionShootReferenceNode(current, 'text:ptext_1', true)

    expect(connected).not.toBe(current)
    expect(connected.shootReferenceNodeIds).toEqual(['text:ptext_1'])
    expect(setProductionShootReferenceNode(connected, 'text:ptext_1', true)).toBe(connected)

    const disconnected = setProductionShootReferenceNode(connected, 'text:ptext_1', false)
    expect(disconnected.shootReferenceNodeIds).toEqual([])
    expect(setProductionShootReferenceNode(disconnected, 'text:ptext_1', false)).toBe(
      disconnected,
    )
    expect(current.shootReferenceNodeIds).toBeUndefined()
  })

  it('excludes and restores automatic material inputs idempotently', () => {
    const current = roll()
    const excluded = setProductionShootExcludedNode(current, 'character:char_1', true)

    expect(excluded).not.toBe(current)
    expect(excluded.shootExcludedNodeIds).toEqual(['character:char_1'])
    expect(setProductionShootExcludedNode(excluded, 'character:char_1', true)).toBe(excluded)

    const restored = setProductionShootExcludedNode(excluded, 'character:char_1', false)
    expect(restored.shootExcludedNodeIds).toEqual([])
    expect(setProductionShootExcludedNode(restored, 'character:char_1', false)).toBe(restored)
    expect(current.shootExcludedNodeIds).toBeUndefined()
  })

  it('joins connected text inputs in connection order and ignores empty nodes', () => {
    const current = roll({
      textNodes: [
        textNode('ptext_1', '第一段', 1),
        textNode('ptext_2', '   ', 2),
        textNode('ptext_3', '第三段', 3),
      ],
      shootReferenceNodeIds: ['text:ptext_3', 'text:ptext_2', 'text:ptext_1'],
    })

    expect(productionShootPromptText(current)).toBe('第三段\n\n第一段')
  })
})
