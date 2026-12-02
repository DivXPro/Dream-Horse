import type { BlockId, SceneId, ScriptNode } from '@dreamloom/script-core'
import { describe, expect, it } from 'vitest'
import { sceneBlocksById } from './interactive-graph.js'

describe('interactive screenplay projection', () => {
  it('keeps each scene heading and its own content under the stable scene ID', () => {
    const first = 'scene_first' as SceneId
    const second = 'scene_second' as SceneId
    function heading(sceneId: SceneId): ScriptNode {
      return {
        type: 'sceneHeading', blockId: `block_${sceneId}` as BlockId, sceneId,
        intExt: 'INT', text: 'Warehouse', setId: null, timeOfDay: 'night', omitted: false,
      }
    }
    const content: ScriptNode = { type: 'action', blockId: 'block_action' as BlockId, text: 'A light switches on.' }
    const firstHeading = heading(first)
    const secondHeading = heading(second)

    const scenes = sceneBlocksById([firstHeading, content, secondHeading])

    expect(scenes.get(first)).toEqual([firstHeading, content])
    expect(scenes.get(second)).toEqual([secondHeading])
  })
})
