import { describe, expect, test, vi } from 'vitest'
import type { TFunction } from 'i18next'
import type { UIMessage } from 'ai'
import { createId, createScene } from '@dreamloom/script-core'
import type { ProductionRoll, ProductionShot, ShotId } from '@dreamloom/script-core'
import { createTestRuntime } from '../../test/helpers.js'
import { resourceRefPartsForTool, withToolResourceRefParts } from './resource-ref.js'
import type { ToolPart } from './tool-presentation.js'

/** Mirrors the zh-CN labels Task 4 will register under `agent.resources` plus the existing roll keys. */
const LABELS: Record<string, string> = {
  'agent.resources.storyboardLabel': '分镜板 · {{order}}. {{heading}}',
  'agent.resources.sceneLabel': '{{order}}. {{heading}}',
  'agent.resources.shotLabel': '镜头 {{order}}',
  'agent.resources.productionShotLabel': '制片镜头 {{order}}',
  'production.roll.customName': '{{name}}',
  'production.roll.defaultName': '胶片 {{index}}',
}

function makeT(): TFunction {
  const t = (key: string, options?: Record<string, unknown>) => {
    const template = LABELS[key] ?? key
    return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options?.[name] ?? ''))
  }
  return t as unknown as TFunction
}

const t = makeT()

function firstScene(runtime: ReturnType<typeof createTestRuntime>) {
  const episodeId = runtime.session.getEpisodeIds()[0]!
  const heading = runtime.session
    .getEpisodeBlocks(episodeId)
    .find((block) => block.type === 'sceneHeading')!
  const scene = runtime.session.getSceneProjection(runtime.entityStore, heading.sceneId)!
  return { episodeId, scene }
}

function addProductionRoll(runtime: ReturnType<typeof createTestRuntime>): ProductionRoll {
  const { episodeId, scene } = firstScene(runtime)
  const roll: ProductionRoll = {
    id: createId('proll') as ProductionRoll['id'],
    episodeId,
    sceneId: scene.sceneId,
    order: 0,
    createdAt: 1,
  }
  runtime.session.upsertProductionRoll(roll)
  return roll
}

describe('resourceRefPartsForTool', () => {
  test('auto-storyboard produces one storyboard tag, never one tag per shot', () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    const part: ToolPart = {
      type: 'tool-create_storyboard_shots',
      toolCallId: 'call-1',
      state: 'output-available',
      input: { episodeId, sceneId: scene.sceneId, shots: [{ description: 'a' }, { description: 'b' }] },
      output: { shotIds: ['shot_1', 'shot_2'] },
    }

    const parts = resourceRefPartsForTool(part, runtime, t)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'tool-result:call-1',
        ref: {
          kind: 'storyboard',
          id: scene.sceneId,
          episodeId,
          sceneId: scene.sceneId,
          snapshot: { label: `分镜板 · ${scene.order + 1}. ${scene.headingText}` },
        },
      },
    })

  })

  test('failed or unknown output produces no resource tag', () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    const part: ToolPart = {
      type: 'tool-create_storyboard_shots',
      toolCallId: 'call-1',
      state: 'output-available',
      input: { episodeId, sceneId: scene.sceneId, shots: [{ description: 'a' }] },
      output: { shotIds: ['shot_1'] },
    }

    expect(resourceRefPartsForTool({ ...part, state: 'output-error' }, runtime, t)).toEqual([])
    expect(resourceRefPartsForTool({ ...part, output: { error: 'failed' } }, runtime, t)).toEqual([])
    expect(resourceRefPartsForTool({ ...part, type: 'tool-unknown' }, runtime, t)).toEqual([])
  })

  test('production-shot batch produces one production-roll tag', () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    const roll = addProductionRoll(runtime)
    const part: ToolPart = {
      type: 'tool-create_production_shots',
      toolCallId: 'call-2',
      state: 'output-available',
      input: { rollId: roll.id, shots: [{ description: 'a', durationMs: 1000 }] },
      output: { shotIds: ['pshot_1'] },
    }

    const parts = resourceRefPartsForTool(part, runtime, t)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'tool-result:call-2',
        ref: {
          kind: 'production-roll',
          id: roll.id,
          episodeId,
          sceneId: scene.sceneId,
          snapshot: { label: '胶片 1' },
        },
      },
    })

  })

  test('create_scene produces one scene tag from episode input and sceneId output', async () => {
    const runtime = createTestRuntime()
    const episodeId = runtime.session.getEpisodeIds()[0]!
    const created = createScene(runtime.session, {
      episodeId,
      heading: { intExt: 'INT', timeOfDay: '夜', set: '仓库' },
    }, runtime.entityStore)
    if (!created.ok) throw new Error(created.code)
    const scene = runtime.session.getSceneProjection(runtime.entityStore, created.value)!
    const part: ToolPart = {
      type: 'tool-create_scene',
      toolCallId: 'call-3',
      state: 'output-available',
      input: { episodeId, intExt: 'INT', timeOfDay: '夜', set: '仓库' },
      output: { sceneId: created.value },
    }

    const parts = resourceRefPartsForTool(part, runtime, t)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'tool-result:call-3',
        ref: {
          kind: 'scene',
          id: created.value,
          episodeId,
          sceneId: created.value,
          snapshot: { label: `${scene.order + 1}. ${scene.headingText}` },
        },
      },
    })
  })

  test('upsert_character output produces one character tag', () => {
    const runtime = createTestRuntime()
    const part: ToolPart = {
      type: 'tool-upsert_character',
      toolCallId: 'call-4',
      state: 'output-available',
      input: { name: '沈青' },
      output: { character: { id: 'character_001' } },
    }

    const parts = resourceRefPartsForTool(part, runtime, t)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'tool-result:call-4',
        ref: { kind: 'character', id: 'character_001', snapshot: { label: '林萧' } },
      },
    })
  })

  test('upsert_set output produces one set tag', () => {
    const runtime = createTestRuntime()
    const part: ToolPart = {
      type: 'tool-upsert_set',
      toolCallId: 'call-5',
      state: 'output-available',
      input: { name: '旧货码头' },
      output: { set: { id: 'set_001' } },
    }

    const parts = resourceRefPartsForTool(part, runtime, t)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'tool-result:call-5',
        ref: { kind: 'set', id: 'set_001', snapshot: { label: '旧货码头' } },
      },
    })
  })

  test('legacy upsert_location output produces one set tag', () => {
    const runtime = createTestRuntime()
    const part: ToolPart = {
      type: 'tool-upsert_location',
      toolCallId: 'call-legacy-set',
      state: 'output-available',
      input: { name: '旧货码头' },
      output: { location: { id: 'set_001' } },
    }

    const parts = resourceRefPartsForTool(part, runtime, t)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({
      data: { ref: { kind: 'set', id: 'set_001', snapshot: { label: '旧货码头' } } },
    })
  })

  test('upsert_prop output produces one prop tag', () => {
    const runtime = createTestRuntime()
    const part: ToolPart = {
      type: 'tool-upsert_prop',
      toolCallId: 'call-6',
      state: 'output-available',
      input: { name: '怀表' },
      output: { prop: { id: 'prop_001' } },
    }

    const parts = resourceRefPartsForTool(part, runtime, t)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'tool-result:call-6',
        ref: { kind: 'prop', id: 'prop_001', snapshot: { label: '怀表' } },
      },
    })
  })

  test('upsert_worldbuilding_setting output produces one worldbuilding-setting tag', () => {
    const runtime = createTestRuntime()
    runtime.entityStore.upsertWorldbuildingSetting({
      id: 'world_001',
      name: '大陆设定',
      content: 'x',
      sortOrder: 0,
      createdAt: 1,
    })
    const part: ToolPart = {
      type: 'tool-upsert_worldbuilding_setting',
      toolCallId: 'call-7',
      state: 'output-available',
      input: { name: '大陆设定' },
      output: { worldbuildingSetting: { id: 'world_001' } },
    }

    const parts = resourceRefPartsForTool(part, runtime, t)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'tool-result:call-7',
        ref: { kind: 'worldbuilding-setting', id: 'world_001', snapshot: { label: '大陆设定' } },
      },
    })
  })

  test('update_storyboard_shot produces one shot tag', async () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    const shotId = 'shot_ref' as ShotId
    runtime.session.upsertShot({
      id: shotId,
      episodeId,
      sceneId: scene.sceneId,
      description: '码头全景',
      order: 0,
      createdAt: 1,
    })
    const part: ToolPart = {
      type: 'tool-update_storyboard_shot',
      toolCallId: 'call-8',
      state: 'output-available',
      input: { shotId, framing: '特写' },
      output: { updated: true, shotId },
    }

    const parts = resourceRefPartsForTool(part, runtime, t)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'tool-result:call-8',
        ref: { kind: 'shot', id: shotId, episodeId, sceneId: scene.sceneId },
      },
    })
  })

  test('move_storyboard_shot produces one shot tag', () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    const shotId = 'shot_moved' as ShotId
    runtime.session.upsertShot({
      id: shotId,
      episodeId,
      sceneId: scene.sceneId,
      description: '船灯特写',
      order: 0,
      createdAt: 1,
    })
    const parts = resourceRefPartsForTool({
      type: 'tool-move_storyboard_shot',
      toolCallId: 'call-move',
      state: 'output-available',
      input: { shotId, targetShotId: 'shot_open', edge: 'before' },
      output: { shotId, sceneId: scene.sceneId, moved: true, order: 0 },
    }, runtime, t)

    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'tool-result:call-move',
        ref: { kind: 'shot', id: shotId, episodeId, sceneId: scene.sceneId },
      },
    })
  })

  test('update_production_shot produces one production-shot tag from its shotId', () => {
    const runtime = createTestRuntime()
    const roll = addProductionRoll(runtime)
    const shotId = 'pshot_ref' as ProductionShot['id']
    runtime.session.upsertProductionShot({
      id: shotId,
      episodeId: roll.episodeId,
      sceneId: roll.sceneId,
      rollId: roll.id,
      order: 0,
      text: '码头全景',
      createdAt: 1,
    })
    const part: ToolPart = {
      type: 'tool-update_production_shot',
      toolCallId: 'call-pshot',
      state: 'output-available',
      input: { shotId, description: '雨夜码头' },
      output: { updated: true, shotId },
    }

    const parts = resourceRefPartsForTool(part, runtime, t)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'tool-result:call-pshot',
        ref: {
          kind: 'production-shot',
          id: shotId,
          episodeId: roll.episodeId,
          sceneId: roll.sceneId,
          rollId: roll.id,
        },
      },
    })

    const fallbackParts = resourceRefPartsForTool({
      ...part,
      type: 'tool-update_storyboard_shot',
      toolCallId: 'call-pshot-fallback',
    }, runtime, t)
    expect(fallbackParts[0]).toMatchObject({
      data: {
        groupId: 'tool-result:call-pshot-fallback',
        ref: { kind: 'production-shot', id: shotId, rollId: roll.id },
      },
    })
  })

  test('move_production_shot produces one production-shot tag', () => {
    const runtime = createTestRuntime()
    const roll = addProductionRoll(runtime)
    const shotId = 'pshot_moved' as ProductionShot['id']
    runtime.session.upsertProductionShot({
      id: shotId,
      episodeId: roll.episodeId,
      sceneId: roll.sceneId,
      rollId: roll.id,
      order: 0,
      text: '船灯特写',
      createdAt: 1,
    })
    const parts = resourceRefPartsForTool({
      type: 'tool-move_production_shot',
      toolCallId: 'call-move-production',
      state: 'output-available',
      input: { shotId, targetShotId: 'pshot_open', edge: 'before' },
      output: { shotId, rollId: roll.id, sceneId: roll.sceneId, moved: true, order: 0 },
    }, runtime, t)

    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'tool-result:call-move-production',
        ref: {
          kind: 'production-shot',
          id: shotId,
          episodeId: roll.episodeId,
          sceneId: roll.sceneId,
          rollId: roll.id,
        },
      },
    })
  })

  test('list, read, delete, and mixed-bulk tools return no result refs', () => {
    const runtime = createTestRuntime()
    const noRef = (name: string, output: unknown) => {
      const part: ToolPart = {
        type: `tool-${name}`,
        toolCallId: 'call-9',
        state: 'output-available',
        input: {},
        output,
      }
      expect(resourceRefPartsForTool(part, runtime, t)).toEqual([])
    }

    noRef('read_script', { episodes: [] })
    noRef('get_shots_by_scene', { shots: [] })
    noRef('list_characters', { characters: [] })
    noRef('delete_storyboard_shot', { deleted: true })
    noRef('delete_storyboard_shots', { deleted: 2 })
    noRef('append_blocks', { blockIds: ['b1'] })
  })
})

describe('withToolResourceRefParts', () => {
  const message = (parts: UIMessage['parts']): UIMessage => ({ id: 'm1', role: 'assistant', parts })

  test('inserts result refs immediately after their originating tool and is idempotent', () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    const toolPart = {
      type: 'tool-create_storyboard_shots',
      toolCallId: 'call-1',
      state: 'output-available',
      input: { episodeId, sceneId: scene.sceneId, shots: [{ description: 'a' }] },
      output: { shotIds: ['shot_1'] },
    } as UIMessage['parts'][number]
    const input = message([
      { type: 'text', text: '开始' },
      toolPart,
      { type: 'text', text: '结束' },
    ])

    const once = withToolResourceRefParts(input, runtime, t)
    expect(once).not.toBe(input)
    expect(input.parts).toHaveLength(3)
    expect(once.parts.map((part) => part.type)).toEqual([
      'text',
      'tool-create_storyboard_shots',
      'data-resource-ref',
      'text',
    ])

    const twice = withToolResourceRefParts(once, runtime, t)
    expect(twice.parts.map((part) => part.type)).toEqual([
      'text',
      'tool-create_storyboard_shots',
      'data-resource-ref',
      'text',
    ])
    expect(twice.parts).toHaveLength(4)
  })

  test('never adds result refs to user messages', () => {
    const runtime = createTestRuntime()
    const userMessage: UIMessage = { id: 'u1', role: 'user', parts: [{ type: 'text', text: '帮我分镜' }] }

    expect(withToolResourceRefParts(userMessage, runtime, t)).toBe(userMessage)
  })

  test('caches derived refs for an unchanged streaming-history message', () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    const input = message([{
      type: 'tool-create_storyboard_shots',
      toolCallId: 'call-cache',
      state: 'output-available',
      input: { episodeId, sceneId: scene.sceneId, shots: [{ description: 'a' }] },
      output: { shotIds: ['shot_1'] },
    } as UIMessage['parts'][number]])
    const sceneDisplay = vi.spyOn(runtime.session, 'getSceneDisplay')

    const once = withToolResourceRefParts(input, runtime, t)
    const twice = withToolResourceRefParts(input, runtime, t)

    expect(twice).toBe(once)
    expect(sceneDisplay).toHaveBeenCalledTimes(1)
  })
})
