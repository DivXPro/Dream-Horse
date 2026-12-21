import { describe, expect, test, vi } from 'vitest'
import type { TFunction } from 'i18next'
import { renameEpisode } from '@dreamloom/script-core'
import type { ProductionRoll, ProductionShot, Shot } from '@dreamloom/script-core'
import { createTestRuntime } from '../../test/helpers.js'
import { resolveDramaResourceRef } from './resource-resolution.js'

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

function storyboardRef(runtime: ReturnType<typeof createTestRuntime>) {
  const { episodeId, scene } = firstScene(runtime)
  return {
    v: 1 as const,
    kind: 'storyboard' as const,
    id: scene.sceneId,
    episodeId,
    sceneId: scene.sceneId,
    snapshot: { label: '旧分镜板' },
  }
}

describe('resolveDramaResourceRef', () => {
  test('live scene order/title replace the snapshot for a storyboard', () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    const ref = storyboardRef(runtime)

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      label: `分镜板 · ${scene.order + 1}. ${scene.headingText}`,
      breadcrumbs: [`${scene.order + 1}. ${scene.headingText}`],
      target: { view: 'storyboard', episodeId, sceneId: scene.sceneId, tab: 'canvas' },
    })
  })

  test('missing uses snapshot without claiming loading is deletion', () => {
    const runtime = createTestRuntime()
    const ref = storyboardRef(runtime)

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: false, t })).toMatchObject({
      status: 'loading',
      label: '旧分镜板',
    })
    expect(
      resolveDramaResourceRef(
        { ...ref, id: 'scene_deleted', sceneId: 'scene_deleted' },
        runtime,
        { entitiesReady: true, t },
      ),
    ).toMatchObject({ status: 'missing', label: '旧分镜板' })
  })

  test('storyboards survive an empty shot list', () => {
    const runtime = createTestRuntime()
    const { scene } = firstScene(runtime)
    expect(runtime.session.getShotsByScene(scene.sceneId)).toHaveLength(0)

    expect(resolveDramaResourceRef(storyboardRef(runtime), runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
    })
  })

  test('storyboard labels avoid full scene and episode projections', () => {
    const runtime = createTestRuntime()
    const ref = storyboardRef(runtime)
    const sceneProjection = vi.spyOn(runtime.session, 'getSceneProjection')
    const episodeBlocks = vi.spyOn(runtime.session, 'getEpisodeBlocks')

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
    })
    expect(sceneProjection).not.toHaveBeenCalled()
    expect(episodeBlocks).not.toHaveBeenCalled()
  })

  test('scene resolves order/heading label and script target', () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    const ref = {
      v: 1 as const,
      kind: 'scene' as const,
      id: scene.sceneId,
      episodeId,
      sceneId: scene.sceneId,
      snapshot: { label: '旧场次' },
    }

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      label: `${scene.order + 1}. ${scene.headingText}`,
      breadcrumbs: [],
      target: { view: 'script', episodeId, sceneId: scene.sceneId },
    })
  })

  test('episode resolves live title and follows rename', () => {
    const runtime = createTestRuntime()
    const episodeId = runtime.session.getEpisodeIds()[0]!
    const ref = {
      v: 1 as const,
      kind: 'episode' as const,
      id: episodeId,
      episodeId,
      snapshot: { label: '旧剧集' },
    }

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      label: '暗河',
      breadcrumbs: [],
      target: { view: 'script', episodeId },
    })

    renameEpisode(runtime.session, { episodeId, title: '新剧集名' })
    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      label: '新剧集名',
    })
  })

  test('character resolves live name, follows rename, and waits for entities', () => {
    const runtime = createTestRuntime()
    const ref = {
      v: 1 as const,
      kind: 'character' as const,
      id: 'character_001',
      snapshot: { label: '旧角色' },
    }

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      label: '林萧',
      breadcrumbs: [],
      target: { view: 'characters', focusId: 'character_001' },
    })

    runtime.entityStore.upsertCharacter({ ...runtime.entityStore.getCharacter('character_001')!, name: '新名字' })
    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      label: '新名字',
    })

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: false, t })).toMatchObject({
      status: 'loading',
      label: '旧角色',
    })
    expect(
      resolveDramaResourceRef({ ...ref, id: 'character_deleted' }, runtime, { entitiesReady: true, t }),
    ).toMatchObject({ status: 'missing', label: '旧角色' })
  })

  test('prop and set resolve names and view targets', () => {
    const runtime = createTestRuntime()

    expect(
      resolveDramaResourceRef(
        { v: 1, kind: 'prop', id: 'prop_001', snapshot: { label: '旧道具' } },
        runtime,
        { entitiesReady: true, t },
      ),
    ).toMatchObject({
      status: 'ready',
      label: '怀表',
      breadcrumbs: [],
      target: { view: 'props', focusId: 'prop_001' },
    })

    expect(
      resolveDramaResourceRef(
        { v: 1, kind: 'set', id: 'set_001', snapshot: { label: '旧布景' } },
        runtime,
        { entitiesReady: true, t },
      ),
    ).toMatchObject({
      status: 'ready',
      label: '旧货码头',
      breadcrumbs: [],
      target: { view: 'sets', focusId: 'set_001' },
    })
  })

  test('worldbuilding-setting resolves name and worldbuilding target', () => {
    const runtime = createTestRuntime()
    runtime.entityStore.upsertWorldbuildingSetting({
      id: 'world_001',
      name: '大陆设定',
      content: 'x',
      sortOrder: 0,
      createdAt: 1,
    })

    expect(
      resolveDramaResourceRef(
        { v: 1, kind: 'worldbuilding-setting', id: 'world_001', snapshot: { label: '旧设定' } },
        runtime,
        { entitiesReady: true, t },
      ),
    ).toMatchObject({
      status: 'ready',
      label: '大陆设定',
      breadcrumbs: [],
      target: { view: 'worldbuilding', focusId: 'world_001' },
    })
  })

  test('shot reorders by sibling index and emits a storyboard target', () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    const shotA: Shot = { id: 'shot_a', episodeId, sceneId: scene.sceneId, order: 0, description: 'a', createdAt: 1 }
    const shotB: Shot = { id: 'shot_b', episodeId, sceneId: scene.sceneId, order: 1, description: 'b', createdAt: 1 }
    runtime.session.upsertShot(shotA)
    runtime.session.upsertShot(shotB)

    const ref = {
      v: 1 as const,
      kind: 'shot' as const,
      id: 'shot_a',
      episodeId,
      sceneId: scene.sceneId,
      snapshot: { label: '旧镜头' },
    }

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      label: '镜头 1',
      breadcrumbs: [`1. ${scene.headingText}`],
      target: { view: 'storyboard', episodeId, sceneId: scene.sceneId, tab: 'canvas', focusId: 'shot_a' },
    })

    runtime.session.upsertShot({ ...shotA, order: 2 })
    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      label: '镜头 2',
    })

    runtime.session.deleteShot('shot_a')
    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'missing',
      label: '旧镜头',
    })
  })

  test('stale sceneId on a moved shot is replaced with the live parent', () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    const scene2 = runtime.session.getSceneProjection(runtime.entityStore, 'scene_002')!
    const shot: Shot = { id: 'shot_moved', episodeId, sceneId: scene.sceneId, order: 0, description: 'x', createdAt: 1 }
    runtime.session.upsertShot(shot)
    runtime.session.upsertShot({ ...shot, sceneId: scene2.sceneId })

    const ref = {
      v: 1 as const,
      kind: 'shot' as const,
      id: 'shot_moved',
      episodeId,
      sceneId: scene.sceneId,
      snapshot: { label: '旧镜头' },
    }

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      target: { view: 'storyboard', episodeId: scene2.episodeId, sceneId: scene2.sceneId, tab: 'canvas', focusId: 'shot_moved' },
    })
  })

  test('production roll reorders and renames to its live label', () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    const rollA: ProductionRoll = { id: 'roll_a', episodeId, sceneId: scene.sceneId, order: 0, createdAt: 1 }
    const rollB: ProductionRoll = { id: 'roll_b', episodeId, sceneId: scene.sceneId, order: 1, createdAt: 1 }
    runtime.session.upsertProductionRoll(rollA)
    runtime.session.upsertProductionRoll(rollB)

    const ref = {
      v: 1 as const,
      kind: 'production-roll' as const,
      id: 'roll_a',
      episodeId,
      sceneId: scene.sceneId,
      snapshot: { label: '旧胶片' },
    }

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      label: '胶片 1',
      breadcrumbs: [`1. ${scene.headingText}`],
      target: { view: 'production', episodeId, sceneId: scene.sceneId, focusId: 'roll_a' },
    })

    runtime.session.upsertProductionRoll({ ...rollA, order: 2 })
    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      label: '胶片 2',
    })

    runtime.session.upsertProductionRoll({ ...rollA, order: 0, name: '高潮段' })
    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      label: '高潮段',
    })
  })

  test('production shot resolves roll-scoped index and stale rollId is replaced', () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    runtime.session.upsertProductionRoll({ id: 'roll_a', episodeId, sceneId: scene.sceneId, order: 0, createdAt: 1 })
    runtime.session.upsertProductionRoll({ id: 'roll_b', episodeId, sceneId: scene.sceneId, order: 1, createdAt: 1 })
    runtime.session.upsertProductionShot({ id: 'pshot_a', episodeId, sceneId: scene.sceneId, rollId: 'roll_a', order: 0, text: 'a', createdAt: 1 })
    runtime.session.upsertProductionShot({ id: 'pshot_b', episodeId, sceneId: scene.sceneId, rollId: 'roll_a', order: 1, text: 'b', createdAt: 1 })

    const ref = {
      v: 1 as const,
      kind: 'production-shot' as const,
      id: 'pshot_a',
      episodeId,
      sceneId: scene.sceneId,
      rollId: 'roll_a',
      snapshot: { label: '旧制片镜头' },
    }

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      label: '制片镜头 1',
      breadcrumbs: [`1. ${scene.headingText}`, '胶片 1'],
      target: { view: 'production', episodeId, sceneId: scene.sceneId, focusId: 'pshot_a' },
    })

    runtime.session.upsertProductionShot({ ...runtime.session.getProductionShot('pshot_a')!, order: 2 })
    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      label: '制片镜头 2',
    })

    // Move to roll_b; the stale ref.rollId must not win over the live parent.
    runtime.session.moveProductionShotToRoll('pshot_a', 'roll_b')
    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'ready',
      label: '制片镜头 1',
      breadcrumbs: [`1. ${scene.headingText}`, '胶片 2'],
      target: { view: 'production', episodeId, sceneId: scene.sceneId, focusId: 'pshot_a' },
    })

    runtime.session.deleteProductionShot('pshot_a')
    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'missing',
      label: '旧制片镜头',
    })
  })

  test('production shot whose roll was deleted is invalid wrong-parent, not missing', () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    runtime.session.upsertProductionShot({
      id: 'pshot_orphan',
      episodeId,
      sceneId: scene.sceneId,
      rollId: 'roll_deleted',
      order: 0,
      text: 'x',
      createdAt: 1,
    })

    const ref = {
      v: 1 as const,
      kind: 'production-shot' as const,
      id: 'pshot_orphan',
      episodeId,
      sceneId: scene.sceneId,
      rollId: 'roll_deleted',
      snapshot: { label: '旧制片镜头' },
    }

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'invalid',
      reason: 'wrong-parent',
      label: '旧制片镜头',
    })
  })

  test('explicit different dramaId resolves invalid wrong-drama', () => {
    const runtime = createTestRuntime()
    const ref = { ...storyboardRef(runtime), dramaId: 'other-drama' }

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'invalid',
      reason: 'wrong-drama',
      label: '旧分镜板',
    })
  })

  test('dramaReady false yields loading for CRDT-backed refs, not missing', () => {
    const runtime = createTestRuntime()
    const ref = storyboardRef(runtime)

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, dramaReady: false, t })).toMatchObject({
      status: 'loading',
      label: '旧分镜板',
    })
  })

  test('drama refs have no navigation descriptor and resolve unsupported', () => {
    const runtime = createTestRuntime()
    const ref = {
      v: 1 as const,
      kind: 'drama' as const,
      id: 'dreamloom',
      dramaId: 'dreamloom',
      snapshot: { label: '旧剧目' },
    }

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'invalid',
      reason: 'unsupported',
      label: '暗河',
    })
  })

  test('drama refs show the live drama name even when the snapshot is stale', () => {
    const runtime = createTestRuntime()
    const ref = {
      v: 1 as const,
      kind: 'drama' as const,
      id: 'dreamloom',
      dramaId: 'dreamloom',
      snapshot: { label: '旧剧目' },
    }

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'invalid',
      reason: 'unsupported',
      label: '暗河',
    })
  })

  test('unknown kind falls back to invalid unsupported instead of undefined', () => {
    const runtime = createTestRuntime()
    const ref = {
      v: 1,
      kind: 'unsupported-kind',
      id: 'x',
      snapshot: { label: '旧资源' },
    } as unknown as import('@dreamloom/script-core').DramaResourceRef

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'invalid',
      reason: 'unsupported',
      label: '旧资源',
    })
  })

  test('production shot whose live roll lives in another scene is invalid wrong-parent', () => {
    const runtime = createTestRuntime()
    const { episodeId, scene } = firstScene(runtime)
    runtime.session.upsertProductionRoll({
      id: 'roll_a',
      episodeId,
      sceneId: scene.sceneId,
      order: 0,
      createdAt: 1,
    })
    // Shot claims scene_002 while its roll belongs to scene_001.
    runtime.session.upsertProductionShot({
      id: 'pshot_x',
      episodeId,
      sceneId: 'scene_002',
      rollId: 'roll_a',
      order: 0,
      text: 'x',
      createdAt: 1,
    })

    const ref = {
      v: 1 as const,
      kind: 'production-shot' as const,
      id: 'pshot_x',
      episodeId,
      sceneId: 'scene_002',
      rollId: 'roll_a',
      snapshot: { label: '旧制片镜头' },
    }

    expect(resolveDramaResourceRef(ref, runtime, { entitiesReady: true, t })).toMatchObject({
      status: 'invalid',
      reason: 'wrong-parent',
      label: '旧制片镜头',
    })
  })

})
