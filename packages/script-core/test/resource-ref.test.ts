import { describe, expect, test } from 'vitest'
import {
  dramaResourceRefPartSchema,
  parseDramaResourceRefPart,
  resourceRefFromProductionNode,
  resourceRefKey,
} from '../src/resource-ref.js'
import type { DramaResourceRef } from '../src/resource-ref.js'

const storyboardPart = {
  type: 'data-resource-ref',
  data: {
    role: 'result',
    groupId: 'tool-call-1',
    ref: {
      v: 1,
      kind: 'storyboard',
      id: 'scene_001',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      snapshot: { label: '分镜板 · 外·旧码头·夜' },
    },
  },
}

const resultPart = (ref: DramaResourceRef) => ({
  type: 'data-resource-ref' as const,
  data: { role: 'result' as const, groupId: 'g', ref },
})

describe('drama resource reference protocol', () => {
  test('storyboard is scene-scoped, not a synthetic board entity', () => {
    expect(dramaResourceRefPartSchema.parse(storyboardPart)).toEqual(storyboardPart)
    expect(dramaResourceRefPartSchema.safeParse({
      ...storyboardPart,
      data: { ...storyboardPart.data, ref: { ...storyboardPart.data.ref, sceneId: 'scene_other' } },
    }).success).toBe(false)
  })

  test('production shot requires its own id and roll context', () => {
    const ref = {
      v: 1, kind: 'production-shot', id: 'pshot_001', episodeId: 'episode_001',
      sceneId: 'scene_001', rollId: 'proll_001', snapshot: { label: '镜头 2' },
    }
    expect(dramaResourceRefPartSchema.safeParse({
      type: 'data-resource-ref', data: { role: 'result', groupId: 'g', ref },
    }).success).toBe(true)
    expect(dramaResourceRefPartSchema.safeParse({
      type: 'data-resource-ref', data: { role: 'result', groupId: 'g', ref: { ...ref, rollId: undefined } },
    }).success).toBe(false)
  })

  test('rejects unknown kind, malformed anchor, oversized data, and non-resource parts', () => {
    expect(parseDramaResourceRefPart({ type: 'text', text: 'hello' })).toBeNull()
    expect(parseDramaResourceRefPart({
      type: 'data-resource-ref', data: { role: 'result', groupId: 'g', ref: { kind: 'skill' } },
    })).toBeNull()
  })

  test('context requires an explicit snapshot and mention requires a matching anchor', () => {
    const context = {
      ...storyboardPart,
      data: { ...storyboardPart.data, role: 'context', ref: { ...storyboardPart.data.ref, snapshot: undefined } },
    }
    expect(dramaResourceRefPartSchema.safeParse(context).success).toBe(false)
    expect(dramaResourceRefPartSchema.safeParse({
      ...storyboardPart,
      data: { ...storyboardPart.data, role: 'mention' },
    }).success).toBe(false)
  })

  test('legacy production roll metadata becomes a valid context part', () => {
    const viaEntity = resourceRefFromProductionNode({
      type: 'production-node', nodeType: 'roll', entityId: 'proll_001', label: '第一卷',
      episodeId: 'episode_001', sceneId: 'scene_001', rollId: 'proll_001',
    })
    expect(viaEntity).toMatchObject({
      type: 'data-resource-ref',
      data: {
        role: 'context', groupId: 'production-node:proll_001',
        ref: { kind: 'production-roll', id: 'proll_001', snapshot: { label: '第一卷' } },
      },
    })
    expect(parseDramaResourceRefPart(viaEntity)).toEqual(viaEntity)

    const viaRollId = resourceRefFromProductionNode({
      type: 'production-node', nodeType: 'roll', label: '第一卷',
      episodeId: 'episode_001', sceneId: 'scene_001', rollId: 'proll_001',
    })
    expect(viaRollId).toMatchObject({
      type: 'data-resource-ref',
      data: {
        role: 'context', groupId: 'production-node:proll_001',
        ref: { kind: 'production-roll', id: 'proll_001', snapshot: { label: '第一卷' } },
      },
    })
    expect(parseDramaResourceRefPart(viaRollId)).toEqual(viaRollId)
  })

  test.each<[string, DramaResourceRef]>([
    ['drama', { v: 1, kind: 'drama', id: 'drama_001', dramaId: 'drama_001', snapshot: { label: '剧集' } }],
    ['episode', { v: 1, kind: 'episode', id: 'episode_001', episodeId: 'episode_001', snapshot: { label: '第一集' } }],
    ['scene', { v: 1, kind: 'scene', id: 'scene_001', episodeId: 'episode_001', snapshot: { label: '外·旧码头·夜' } }],
    ['storyboard', { v: 1, kind: 'storyboard', id: 'scene_001', episodeId: 'episode_001', sceneId: 'scene_001', snapshot: { label: '分镜板' } }],
    ['shot', { v: 1, kind: 'shot', id: 'shot_001', episodeId: 'episode_001', sceneId: 'scene_001', snapshot: { label: '镜头 1' } }],
    ['production-shot', { v: 1, kind: 'production-shot', id: 'pshot_001', episodeId: 'episode_001', sceneId: 'scene_001', rollId: 'proll_001', snapshot: { label: '镜头 2' } }],
    ['production-roll', { v: 1, kind: 'production-roll', id: 'proll_001', episodeId: 'episode_001', sceneId: 'scene_001', snapshot: { label: '卷 1' } }],
    ['character', { v: 1, kind: 'character', id: 'character_001', snapshot: { label: '阿良' } }],
    ['prop', { v: 1, kind: 'prop', id: 'prop_001', snapshot: { label: '怀表' } }],
    ['set', { v: 1, kind: 'set', id: 'set_001', snapshot: { label: '旧货码头' } }],
    ['worldbuilding-setting', { v: 1, kind: 'worldbuilding-setting', id: 'worldbuilding_001', snapshot: { label: '世界观' } }],
  ])('accepts a valid %s ref', (_label, ref) => {
    expect(dramaResourceRefPartSchema.safeParse(resultPart(ref)).success).toBe(true)
  })

  test('normalizes legacy world-setting refs to worldbuilding-setting', () => {
    const legacy = {
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'g',
        ref: { v: 1, kind: 'world-setting', id: 'world_001', snapshot: { label: '旧世界观' } },
      },
    }
    expect(parseDramaResourceRefPart(legacy)?.data.ref.kind).toBe('worldbuilding-setting')
  })

  test('enforces ID, groupId, snapshot label, and anchor length limits', () => {
    const base: DramaResourceRef = {
      v: 1, kind: 'scene', id: 'scene_001', episodeId: 'episode_001', snapshot: { label: 'ok' },
    }

    expect(dramaResourceRefPartSchema.safeParse(resultPart({ ...base, id: 'a'.repeat(200) })).success).toBe(true)
    expect(dramaResourceRefPartSchema.safeParse(resultPart({ ...base, id: 'a'.repeat(201) })).success).toBe(false)

    expect(dramaResourceRefPartSchema.safeParse({
      type: 'data-resource-ref', data: { role: 'result', groupId: 'g'.repeat(200), ref: base },
    }).success).toBe(true)
    expect(dramaResourceRefPartSchema.safeParse({
      type: 'data-resource-ref', data: { role: 'result', groupId: 'g'.repeat(201), ref: base },
    }).success).toBe(false)

    expect(dramaResourceRefPartSchema.safeParse(resultPart({ ...base, snapshot: { label: 'l'.repeat(300) } })).success).toBe(true)
    expect(dramaResourceRefPartSchema.safeParse(resultPart({ ...base, snapshot: { label: 'l'.repeat(301) } })).success).toBe(false)

    const mention = (anchor: string) => ({
      type: 'data-resource-ref' as const,
      data: { role: 'mention' as const, groupId: 'g', anchor, ref: base },
    })
    expect(dramaResourceRefPartSchema.safeParse(mention('a'.repeat(4000))).success).toBe(true)
    expect(dramaResourceRefPartSchema.safeParse(mention('a'.repeat(4001))).success).toBe(false)
  })

  test('anchor is allowed only on mention parts', () => {
    const ref: DramaResourceRef = {
      v: 1, kind: 'scene', id: 'scene_001', episodeId: 'episode_001', snapshot: { label: 'ok' },
    }
    expect(dramaResourceRefPartSchema.safeParse({
      type: 'data-resource-ref', data: { role: 'result', groupId: 'g', anchor: 'text', ref },
    }).success).toBe(false)
    expect(dramaResourceRefPartSchema.safeParse({
      type: 'data-resource-ref', data: { role: 'context', groupId: 'g', anchor: 'text', ref },
    }).success).toBe(false)
  })

  test('context and mention parts require a nonempty snapshot label', () => {
    const ref: DramaResourceRef = {
      v: 1, kind: 'scene', id: 'scene_001', episodeId: 'episode_001', snapshot: { label: '' },
    }
    expect(dramaResourceRefPartSchema.safeParse({
      type: 'data-resource-ref', data: { role: 'context', groupId: 'g', ref },
    }).success).toBe(false)
    expect(dramaResourceRefPartSchema.safeParse({
      type: 'data-resource-ref', data: { role: 'mention', groupId: 'g', anchor: 'abc', ref },
    }).success).toBe(false)
  })

  test('context and mention labels reject whitespace-only values', () => {
    const ref = (label: string): DramaResourceRef => ({
      v: 1, kind: 'scene', id: 'scene_001', episodeId: 'episode_001', snapshot: { label },
    })
    expect(dramaResourceRefPartSchema.safeParse({
      type: 'data-resource-ref', data: { role: 'context', groupId: 'g', ref: ref('   ') },
    }).success).toBe(false)
    expect(dramaResourceRefPartSchema.safeParse({
      type: 'data-resource-ref', data: { role: 'mention', groupId: 'g', anchor: 'abc', ref: ref('   ') },
    }).success).toBe(false)
  })

  test('mention anchor rejects empty and whitespace-only values', () => {
    const ref: DramaResourceRef = {
      v: 1, kind: 'scene', id: 'scene_001', episodeId: 'episode_001', snapshot: { label: 'ok' },
    }
    expect(dramaResourceRefPartSchema.safeParse({
      type: 'data-resource-ref', data: { role: 'mention', groupId: 'g', anchor: '', ref },
    }).success).toBe(false)
    expect(dramaResourceRefPartSchema.safeParse({
      type: 'data-resource-ref', data: { role: 'mention', groupId: 'g', anchor: '   ', ref },
    }).success).toBe(false)
  })

  test('labels preserve surrounding whitespace', () => {
    const part = {
      type: 'data-resource-ref',
      data: {
        role: 'context', groupId: 'g',
        ref: { v: 1, kind: 'scene', id: 'scene_001', episodeId: 'episode_001', snapshot: { label: '  码头  ' } },
      },
    }
    expect(dramaResourceRefPartSchema.parse(part).data.ref.snapshot.label).toBe('  码头  ')
  })

  test('result parts may start with an empty label for live resolution', () => {
    const ref: DramaResourceRef = {
      v: 1, kind: 'scene', id: 'scene_001', episodeId: 'episode_001', snapshot: { label: '' },
    }
    expect(dramaResourceRefPartSchema.safeParse(resultPart(ref)).success).toBe(true)
  })

  test('parseDramaResourceRefPart returns the parsed part or null', () => {
    expect(parseDramaResourceRefPart(storyboardPart)).toEqual(storyboardPart)
    expect(parseDramaResourceRefPart({
      type: 'data-resource-ref', data: { role: 'result', groupId: 'g', ref: { kind: 'skill' } },
    })).toBeNull()
  })

  test('resourceRefKey is a same-group dedupe key', () => {
    const ref: DramaResourceRef = {
      v: 1, kind: 'shot', id: 'shot_1', episodeId: 'episode_001', sceneId: 'scene_001', snapshot: { label: 'x' },
    }
    expect(resourceRefKey(ref)).toBe('shot:shot_1')
  })

  test.each([
    ['character', 'character_001', '阿良', 'character'],
    ['prop', 'prop_001', '怀表', 'prop'],
    ['location', 'location_001', '旧货码头', 'set'],
  ] as const)('legacy converter maps %s nodes to resource refs', (nodeType, entityId, label, kind) => {
    expect(resourceRefFromProductionNode({
      type: 'production-node', nodeType, label, entityId,
      episodeId: 'episode_001', sceneId: 'scene_001', rollId: 'proll_001',
    })).toMatchObject({
      type: 'data-resource-ref',
      data: {
        role: 'context', groupId: `production-node:${entityId}`,
        ref: { kind, id: entityId, snapshot: { label } },
      },
    })
  })

  test('normalizes legacy location references to set', () => {
    const parsed = dramaResourceRefPartSchema.parse(resultPart({
      v: 1, kind: 'location', id: 'location_legacy', snapshot: { label: '旧码头' },
    } as unknown as DramaResourceRef))
    expect(parsed.data.ref.kind).toBe('set')
  })

  test('legacy converter returns null without a usable label', () => {
    const node = {
      type: 'production-node', nodeType: 'location', entityId: 'location_001',
      episodeId: 'episode_001', sceneId: 'scene_001', rollId: 'proll_001',
    }
    expect(resourceRefFromProductionNode({ ...node })).toBeNull()
    expect(resourceRefFromProductionNode({ ...node, label: '' })).toBeNull()
    expect(resourceRefFromProductionNode({ ...node, label: '   ' })).toBeNull()
  })

  test('legacy converter tolerates extra fields like the server schema', () => {
    expect(resourceRefFromProductionNode({
      type: 'production-node', nodeType: 'location', label: '旧货码头', entityId: 'location_001',
      episodeId: 'episode_001', sceneId: 'scene_001', rollId: 'proll_001', blockType: 'heading', extra: true,
    })).not.toBeNull()
  })

  test('legacy converter leaves non-resource nodes and malformed input alone', () => {
    for (const nodeType of ['image', 'text', 'shoot'] as const) {
      expect(resourceRefFromProductionNode({
        type: 'production-node', nodeType, entityId: 'x',
        episodeId: 'episode_001', sceneId: 'scene_001', rollId: 'proll_001',
      })).toBeNull()
    }
    expect(resourceRefFromProductionNode({ type: 'text' })).toBeNull()
    expect(resourceRefFromProductionNode({
      type: 'production-node', nodeType: 'location',
      episodeId: 'episode_001', sceneId: 'scene_001', rollId: 'proll_001',
    })).toBeNull()
  })
})
