import type { BlockId, InteractiveEdge, InteractiveFlow, InteractiveNode, SceneId, ScriptNode } from '@dreamloom/script-core'
import { describe, expect, it } from 'vitest'
import { canvasInteractionsByNode, sceneBlocksById } from './interactive-graph.js'

describe('canvas interaction badges', () => {
  it('shows authored types and real choices, including video nodes with a choice and an action', () => {
    const flowId = 'flow_canvas'
    const target = { flowId: 'flow_other', nodeId: 'node_other' }
    const scene = (id: string, patch: Partial<InteractiveNode> = {}): InteractiveNode => ({
      id, name: id, sceneId: `scene_${id}` as SceneId, x: 0, y: 0, ...patch,
    })
    const edge = (id: string, nodeId: string, patch: Partial<InteractiveEdge> = {}): InteractiveEdge => ({
      id, from: { flowId, nodeId }, to: target, kind: 'choice', label: id, order: 0, ...patch,
    })
    const video = { media: { kind: 'video' }, choiceWindow: { openAtMs: 1000 } } as const
    const action = { id: 'inspect', label: 'Inspect', openAtMs: 0, effects: [] }
    const flow: InteractiveFlow = {
      id: flowId, name: 'Canvas', variables: [],
      nodes: [
        scene('illustrated'),
        scene('new-video', { ...video, interactionTemplate: 'choice' }),
        scene('follow-up', video),
        scene('paths', { ...video, interactionTemplate: 'path-choice' }),
        scene('mixed', { ...video, action }),
        scene('action', { media: video.media, action }),
        scene('lock', { media: video.media, interactionTemplate: 'unlock' }),
        scene('draw', {
          media: video.media,
          challenge: { kind: 'draw', id: 'draw', label: 'Draw', openAtMs: 0, outcomes: [] },
        }),
        scene('ending', { ...video, ending: '', interactionTemplate: 'choice' }),
        scene('text-after-video', { action }),
        { id: 'jump', name: 'Jump', x: 0, y: 0, jumpTarget: target },
      ],
      edges: [
        edge('text-choice', 'illustrated'),
        edge('go-on', 'new-video', { kind: 'continue' }),
        edge('foreign', 'new-video', { from: target }),
        edge('reply', 'follow-up', { followUp: { options: [{ id: 'yes', label: 'Yes' }] } }),
        edge('choose', 'mixed'),
        edge('ignored-ending', 'ending'),
      ],
    }

    expect(Object.fromEntries(canvasInteractionsByNode(flow))).toEqual({
      illustrated: ['choice'],
      'follow-up': ['choice-with-follow-up'],
      paths: ['path-choice'],
      mixed: ['choice', 'action'],
      action: ['action'],
      lock: ['unlock'],
      draw: ['draw'],
    })
  })
})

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
