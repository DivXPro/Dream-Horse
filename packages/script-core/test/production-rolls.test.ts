import { describe, expect, it } from 'vitest'
import {
  createDramaSession,
  DEFAULT_ROLL_BUDGET_SEC,
  exportDramaSnapshot,
  InMemoryUpdateBus,
  ProductionRollSchema,
  ProductionShotSchema,
  ROLL_BUDGET_OPTIONS,
  ROLL_MAX_SEC,
  seedFeatureFilm,
} from '../src/index.js'
import type {
  ProductionRoll,
  ProductionRollId,
  ProductionFieldNodeId,
  ProductionImageNodeId,
  ProductionLabelNodeId,
  ProductionShot,
  ProductionShotId,
  SceneId,
  DramaSnapshot,
} from '../src/index.js'

const makeRoll = (
  over: Partial<ProductionRoll> & Pick<ProductionRoll, 'id' | 'sceneId' | 'order'>,
): ProductionRoll => ({
  episodeId: 'episode_001',
  createdAt: 0,
  ...over,
})

const makeProductionShot = (
  over: Partial<ProductionShot> & Pick<ProductionShot, 'id' | 'sceneId' | 'order'>,
): ProductionShot => ({
  episodeId: 'episode_001',
  text: '',
  createdAt: 0,
  ...over,
})

describe('drama production rolls', () => {
  it('round-trips rolls through the snapshot, sorted by order within a scene', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertProductionRoll(makeRoll({ id: 'proll_b', sceneId: 'scene_001', order: 1 }))
    session.upsertProductionRoll(
      makeRoll({
        id: 'proll_a',
        sceneId: 'scene_001',
        order: 0,
        name: '开场卷',
        nodePositions: { roll: { x: 420, y: 80 } },
        hiddenNodeIds: ['character:character_001'],
      }),
    )
    session.upsertProductionRoll(makeRoll({ id: 'proll_c', sceneId: 'scene_002', order: 0 }))

    const snapshot = exportDramaSnapshot(session)
    expect(Object.keys(snapshot.productionRolls ?? {}).sort()).toEqual([
      'proll_a',
      'proll_b',
      'proll_c',
    ])

    const reloaded = createDramaSession(snapshot)
    expect(
      reloaded.getProductionRollsByScene('scene_001' as SceneId).map((r) => r.id),
    ).toEqual(['proll_a', 'proll_b'])
    expect(reloaded.getProductionRoll('proll_a' as ProductionRollId)?.name).toBe('开场卷')
    expect(reloaded.getProductionRoll('proll_a' as ProductionRollId)?.nodePositions).toEqual({
      roll: { x: 420, y: 80 },
    })
    expect(reloaded.getProductionRoll('proll_a' as ProductionRollId)?.hiddenNodeIds).toEqual([
      'character:character_001',
    ])
  })

  it('a fresh drama has no rolls', () => {
    const session = createDramaSession(seedFeatureFilm())
    expect(session.getProductionRollsByScene('scene_001' as SceneId)).toEqual([])
  })

  it('moves a roll within its scene as one undoable edit without changing attached media or shots', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertProductionRoll(makeRoll({
      id: 'proll_a', sceneId: 'scene_001', order: 0,
      nodePositions: { roll: { x: 420, y: 80 } }, videoSelectedAssetId: 'asset_a',
    }))
    session.upsertProductionRoll(makeRoll({ id: 'proll_b', sceneId: 'scene_001', order: 1 }))
    session.upsertProductionRoll(makeRoll({ id: 'proll_c', sceneId: 'scene_001', order: 2 }))
    session.upsertProductionRoll(makeRoll({ id: 'proll_other', sceneId: 'scene_002', order: 0 }))
    session.upsertProductionShot(makeProductionShot({
      id: 'pshot_a', sceneId: 'scene_001', rollId: 'proll_a', order: 0, durationMs: 5000,
    }))

    expect(session.moveProductionRoll('proll_a', 'proll_other', 'after')).toBe(false)
    expect(session.moveProductionRoll('proll_a', 'proll_b', 'before')).toBe(false)
    expect(session.moveProductionRoll('proll_a', 'proll_c', 'after')).toBe(true)
    const reloaded = createDramaSession(exportDramaSnapshot(session))
    expect(reloaded.getProductionRollsByScene('scene_001').map(({ id, order }) => [id, order]))
      .toEqual([['proll_b', 0], ['proll_c', 1], ['proll_a', 2]])
    expect(reloaded.getProductionRoll('proll_a')).toMatchObject({
      nodePositions: { roll: { x: 420, y: 80 } }, videoSelectedAssetId: 'asset_a',
    })
    expect(reloaded.getProductionShotsByRoll('proll_a').map(({ id }) => id)).toEqual(['pshot_a'])
    expect(session.undo()).toBe(true)
    expect(session.getProductionRollsByScene('scene_001').map(({ id }) => id))
      .toEqual(['proll_a', 'proll_b', 'proll_c'])
    expect(session.redo()).toBe(true)
    expect(session.getProductionRollsByScene('scene_001').map(({ id }) => id))
      .toEqual(['proll_b', 'proll_c', 'proll_a'])
  })

  it('merges a roll move with a concurrent rename and canvas position edit', () => {
    const initial = createDramaSession(seedFeatureFilm())
    initial.upsertProductionRoll(makeRoll({ id: 'proll_a', sceneId: 'scene_001', order: 0 }))
    initial.upsertProductionRoll(makeRoll({ id: 'proll_b', sceneId: 'scene_001', order: 1 }))
    const snapshot = exportDramaSnapshot(initial)
    const sorting = createDramaSession(snapshot)
    const editing = createDramaSession(snapshot)
    const base = sorting.getVersionBytes()

    sorting.moveProductionRoll('proll_a', 'proll_b', 'after')
    editing.upsertProductionRoll({
      ...editing.getProductionRoll('proll_a')!,
      name: '雨夜入场',
      nodePositions: { roll: { x: 420, y: 80 } },
    })
    const sortUpdate = sorting.exportUpdateFrom(base)
    const editUpdate = editing.exportUpdateFrom(base)
    sorting.importUpdate(editUpdate)
    editing.importUpdate(sortUpdate)

    for (const session of [sorting, editing]) {
      expect(session.getProductionRollsByScene('scene_001')).toMatchObject([
        { id: 'proll_b', order: 0 },
        { id: 'proll_a', order: 1, name: '雨夜入场', nodePositions: { roll: { x: 420, y: 80 } } },
      ])
    }
  })

  it('normalizes legacy location node ids in persisted roll canvas state', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertProductionRoll(
      makeRoll({
        id: 'proll_legacy_set',
        sceneId: 'scene_001',
        order: 0,
        nodePositions: {
          'location:location_legacy': { x: 10, y: 20 },
          'set:set_current': { x: 30, y: 40 },
        },
        hiddenNodeIds: ['location:location_legacy'],
        addedNodeIds: ['location:location_legacy', 'set:set_current'],
        shootReferenceNodeIds: ['location:location_legacy'],
        shootExcludedNodeIds: ['location:location_legacy', 'set:set_current'],
      }),
    )

    const roll = session.getProductionRoll('proll_legacy_set' as ProductionRollId)!
    expect(roll.nodePositions).toEqual({
      'set:location_legacy': { x: 10, y: 20 },
      'set:set_current': { x: 30, y: 40 },
    })
    expect(roll.hiddenNodeIds).toEqual(['set:location_legacy'])
    expect(roll.addedNodeIds).toEqual(['set:location_legacy', 'set:set_current'])
    expect(roll.shootReferenceNodeIds).toEqual(['set:location_legacy'])
    expect(roll.shootExcludedNodeIds).toEqual(['set:location_legacy', 'set:set_current'])
    expect(exportDramaSnapshot(session).productionRolls?.['proll_legacy_set']).toEqual(roll)
  })

  it('keeps imageNodes optional for old rolls and round-trips node data and positions', () => {
    const bare = ProductionRollSchema.parse(
      makeRoll({ id: 'proll_old', sceneId: 'scene_001', order: 0 }),
    )
    expect(bare.imageNodes).toBeUndefined()

    const withImages = ProductionRollSchema.parse(
      makeRoll({
        id: 'proll_images',
        sceneId: 'scene_001',
        order: 0,
        imageNodes: [
          {
            id: 'pimage_1',
            prompt: '雨夜霓虹',
            imageAssetId: 'asset_extra',
            createdAt: 10,
            updatedAt: 20,
            operationId: 'op_image_1',
          },
          {
            id: 'pimage_2',
            prompt: '旧车站',
            createdAt: 11,
            updatedAt: 21,
          },
        ],
        nodePositions: { 'image:pimage_1': { x: 120, y: 240 } },
      }),
    )
    expect(withImages.imageNodes).toHaveLength(2)

    const session = createDramaSession(seedFeatureFilm())
    session.upsertProductionRoll(withImages)

    const reloaded = createDramaSession(exportDramaSnapshot(session))
    const restored = reloaded.getProductionRoll('proll_images' as ProductionRollId)
    expect(restored?.imageNodes).toEqual([
      {
        id: 'pimage_1',
        prompt: '雨夜霓虹',
        imageAssetId: 'asset_extra',
        createdAt: 10,
        updatedAt: 20,
        operationId: 'op_image_1',
      },
      { id: 'pimage_2', prompt: '旧车站', createdAt: 11, updatedAt: 21 },
    ])
    expect(restored?.nodePositions).toEqual({ 'image:pimage_1': { x: 120, y: 240 } })

    reloaded.deleteProductionRoll('proll_images' as ProductionRollId)
    expect(reloaded.getProductionRoll('proll_images' as ProductionRollId)).toBeUndefined()
  })

  it('merges concurrent image-node creation and edits from separate sessions', () => {
    const base = seedFeatureFilm()
    const a = createDramaSession(base)
    const b = createDramaSession(base)
    const bus = new InMemoryUpdateBus()
    bus.attach(a)
    bus.attach(b)
    const initial = makeRoll({ id: 'proll_shared', sceneId: 'scene_001', order: 0 })
    a.upsertProductionRoll(initial)
    bus.flush()

    const withImage = (session: ReturnType<typeof createDramaSession>, id: string, prompt: string) => {
      const roll = session.getProductionRoll('proll_shared' as ProductionRollId)!
      session.upsertProductionRoll({
        ...roll,
        imageNodes: [
          ...(roll.imageNodes ?? []),
          { id: id as ProductionImageNodeId, prompt, createdAt: 10, updatedAt: 10 },
        ],
      })
    }
    withImage(a, 'pimage_a', 'A 的参考')
    withImage(b, 'pimage_b', 'B 的参考')
    bus.flush({ order: 'reverse', duplicate: true })

    for (const session of [a, b]) {
      expect(session.getProductionRoll('proll_shared' as ProductionRollId)?.imageNodes).toEqual([
        expect.objectContaining({ id: 'pimage_a', prompt: 'A 的参考' }),
        expect.objectContaining({ id: 'pimage_b', prompt: 'B 的参考' }),
      ])
    }

    const editImage = (
      session: ReturnType<typeof createDramaSession>,
      id: string,
      prompt: string,
    ) => {
      const roll = session.getProductionRoll('proll_shared' as ProductionRollId)!
      session.upsertProductionRoll({
        ...roll,
        imageNodes: roll.imageNodes?.map((node) =>
          node.id === id ? { ...node, prompt, updatedAt: 20 } : node,
        ),
      })
    }
    editImage(a, 'pimage_a', 'A 已编辑')
    editImage(b, 'pimage_b', 'B 已编辑')
    bus.flush({ order: 'reverse' })

    for (const session of [a, b]) {
      expect(session.getProductionRoll('proll_shared' as ProductionRollId)?.imageNodes).toEqual([
        expect.objectContaining({ id: 'pimage_a', prompt: 'A 已编辑', updatedAt: 20 }),
        expect.objectContaining({ id: 'pimage_b', prompt: 'B 已编辑', updatedAt: 20 }),
      ])
    }
    expect(createDramaSession(a.exportSnapshot()).getProductionRoll(
      'proll_shared' as ProductionRollId,
    )?.imageNodes).toHaveLength(2)
  })

  it('preserves keyed image nodes when a metadata-only update omits imageNodes', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertProductionRoll(makeRoll({
      id: 'proll_images',
      sceneId: 'scene_001',
      order: 0,
      imageNodes: [{
        id: 'pimage_1' as ProductionImageNodeId,
        prompt: '保留参考',
        imageAssetId: 'asset_keep',
        createdAt: 1,
        updatedAt: 1,
      }],
    }))
    const current = session.getProductionRoll('proll_images' as ProductionRollId)!
    const { imageNodes: _imageNodes, ...metadata } = current

    session.upsertProductionRoll({ ...metadata, name: '仅修改卷名' })

    expect(session.getProductionRoll('proll_images' as ProductionRollId)).toMatchObject({
      name: '仅修改卷名',
      imageNodes: [expect.objectContaining({ id: 'pimage_1', imageAssetId: 'asset_keep' })],
    })
  })

  it('round-trips label and field nodes and preserves them on metadata-only updates', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertProductionRoll(makeRoll({
      id: 'proll_annotations',
      sceneId: 'scene_001',
      order: 0,
      labelNodes: [{
        id: 'plabel_1' as ProductionLabelNodeId,
        text: '开场灯光',
        createdAt: 10,
        updatedAt: 20,
      }],
      fieldNodes: [{
        id: 'pfield_1' as ProductionFieldNodeId,
        name: '灯光区',
        width: 640,
        height: 420,
        color: 'purple',
        nodeIds: ['label:plabel_1'],
        createdAt: 11,
        updatedAt: 21,
      }],
      nodePositions: {
        'field:pfield_1': { x: 100, y: 120 },
        'label:plabel_1': { x: 140, y: 160 },
      },
    }))

    const current = session.getProductionRoll('proll_annotations' as ProductionRollId)!
    const { labelNodes: _labelNodes, fieldNodes: _fieldNodes, ...metadata } = current
    session.upsertProductionRoll({ ...metadata, name: '标注卷' })

    const reloaded = createDramaSession(exportDramaSnapshot(session))
    expect(reloaded.getProductionRoll('proll_annotations' as ProductionRollId)).toMatchObject({
      name: '标注卷',
      labelNodes: [{
        id: 'plabel_1',
        text: '开场灯光',
        createdAt: 10,
        updatedAt: 20,
      }],
      fieldNodes: [{
        id: 'pfield_1',
        name: '灯光区',
        width: 640,
        height: 420,
        color: 'purple',
        nodeIds: ['label:plabel_1'],
        createdAt: 11,
        updatedAt: 21,
      }],
      nodePositions: {
        'field:pfield_1': { x: 100, y: 120 },
        'label:plabel_1': { x: 140, y: 160 },
      },
    })
  })

  it('schema accepts the roll-level generation fields', () => {
    const parsed = ProductionRollSchema.parse(
      {
        ...makeRoll({
          id: 'proll_a',
          sceneId: 'scene_001',
          order: 0,
          videoSelectedAssetId: 'asset_1',
          nodePositions: { roll: { x: 420, y: 80 } },
          hiddenNodeIds: ['character:character_001'],
        }),
        keyframeMode: 'manual',
        continuity: 'lastFrame',
      },
    )
    expect(parsed).not.toHaveProperty('keyframeMode')
    expect(parsed).not.toHaveProperty('continuity')
    expect(parsed.videoSelectedAssetId).toBe('asset_1')
    expect(parsed.nodePositions).toEqual({ roll: { x: 420, y: 80 } })
    expect(parsed.hiddenNodeIds).toEqual(['character:character_001'])
    expect(ROLL_MAX_SEC).toBe(60)
    expect(DEFAULT_ROLL_BUDGET_SEC).toBe(15)
  })

  it('schema accepts budgetSec within ROLL_BUDGET_OPTIONS and rejects beyond ROLL_MAX_SEC', () => {
    const parsed = ProductionRollSchema.parse(
      makeRoll({ id: 'proll_a', sceneId: 'scene_001', order: 0, budgetSec: 8 }),
    )
    expect(parsed.budgetSec).toBe(8)
    expect(makeRoll({ id: 'proll_a', sceneId: 'scene_001', order: 0 }).budgetSec).toBeUndefined()
    expect(ROLL_BUDGET_OPTIONS).toEqual([5, 8, 10, 15, 30, 45, 60])
    expect(ProductionRollSchema.parse(
      makeRoll({ id: 'proll_b', sceneId: 'scene_001', order: 0, budgetSec: 45 }),
    ).budgetSec).toBe(45)
    expect(() =>
      ProductionRollSchema.parse(makeRoll({ id: 'proll_a', sceneId: 'scene_001', order: 0, budgetSec: 61 })),
    ).toThrow()
  })

  it('production shot schema accepts an optional rollId', () => {
    const parsed = ProductionShotSchema.parse(
      makeProductionShot({
        id: 'pshot_a',
        sceneId: 'scene_001',
        order: 0,
        rollId: 'proll_a' as ProductionRollId,
      }),
    )
    expect(parsed.rollId).toBe('proll_a')
    const bare = ProductionShotSchema.parse(
      makeProductionShot({ id: 'pshot_b', sceneId: 'scene_001', order: 0 }),
    )
    expect(bare.rollId).toBeUndefined()
  })

  it('production shot schema accepts inline character mentions (offsets into text)', () => {
    const parsed = ProductionShotSchema.parse(
      makeProductionShot({
        id: 'pshot_a',
        sceneId: 'scene_001',
        order: 0,
        text: '林萧走过码头',
        mentions: [{ characterId: 'char_1', index: 0 }],
      }),
    )
    expect(parsed.mentions).toEqual([{ characterId: 'char_1', index: 0 }])
  })

  it('production shot schema accepts inline prop mentions (offsets into text)', () => {
    const parsed = ProductionShotSchema.parse(
      makeProductionShot({
        id: 'pshot_a',
        sceneId: 'scene_001',
        order: 0,
        text: '拿起旧怀表',
        mentions: [{ propId: 'prop_1', name: '旧怀表', index: 2 }],
      }),
    )
    expect(parsed.mentions).toEqual([{ propId: 'prop_1', name: '旧怀表', index: 2 }])
  })

  it('getProductionShotsByRoll returns only that roll, sorted by order', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertProductionShot(
      makeProductionShot({
        id: 'pshot_1',
        sceneId: 'scene_001',
        rollId: 'proll_a' as ProductionRollId,
        order: 1,
      }),
    )
    session.upsertProductionShot(
      makeProductionShot({
        id: 'pshot_2',
        sceneId: 'scene_001',
        rollId: 'proll_a' as ProductionRollId,
        order: 0,
      }),
    )
    session.upsertProductionShot(
      makeProductionShot({
        id: 'pshot_3',
        sceneId: 'scene_001',
        rollId: 'proll_b' as ProductionRollId,
        order: 0,
      }),
    )
    expect(
      session.getProductionShotsByRoll('proll_a' as ProductionRollId).map((s) => s.id),
    ).toEqual(['pshot_2', 'pshot_1'])
  })

  it('deleteProductionRoll removes the roll and its shots, and recompacts roll orders', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertProductionRoll(makeRoll({ id: 'proll_a', sceneId: 'scene_001', order: 0 }))
    session.upsertProductionRoll(makeRoll({ id: 'proll_b', sceneId: 'scene_001', order: 1 }))
    session.upsertProductionRoll(makeRoll({ id: 'proll_c', sceneId: 'scene_001', order: 2 }))
    session.upsertProductionShot(
      makeProductionShot({
        id: 'pshot_a',
        sceneId: 'scene_001',
        rollId: 'proll_b' as ProductionRollId,
        order: 0,
      }),
    )
    session.upsertProductionShot(
      makeProductionShot({
        id: 'pshot_b',
        sceneId: 'scene_001',
        rollId: 'proll_a' as ProductionRollId,
        order: 0,
      }),
    )

    session.deleteProductionRoll('proll_b' as ProductionRollId)

    expect(session.getProductionRoll('proll_b' as ProductionRollId)).toBeUndefined()
    expect(session.getProductionShot('pshot_a' as ProductionShotId)).toBeUndefined()
    expect(session.getProductionShot('pshot_b' as ProductionShotId)).toBeDefined()
    expect(
      session.getProductionRollsByScene('scene_001' as SceneId).map((r) => ({
        id: r.id,
        order: r.order,
      })),
    ).toEqual([
      { id: 'proll_a', order: 0 },
      { id: 'proll_c', order: 1 },
    ])
  })

  it('deleteProductionShot recompacts orders within its roll only', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertProductionShot(
      makeProductionShot({
        id: 'pshot_a',
        sceneId: 'scene_001',
        rollId: 'proll_a' as ProductionRollId,
        order: 0,
      }),
    )
    session.upsertProductionShot(
      makeProductionShot({
        id: 'pshot_b',
        sceneId: 'scene_001',
        rollId: 'proll_a' as ProductionRollId,
        order: 1,
      }),
    )
    session.upsertProductionShot(
      makeProductionShot({
        id: 'pshot_x',
        sceneId: 'scene_001',
        rollId: 'proll_b' as ProductionRollId,
        order: 0,
      }),
    )

    session.deleteProductionShot('pshot_a' as ProductionShotId)

    expect(
      session.getProductionShotsByRoll('proll_a' as ProductionRollId).map((s) => ({
        id: s.id,
        order: s.order,
      })),
    ).toEqual([{ id: 'pshot_b', order: 0 }])
    expect(
      session.getProductionShotsByRoll('proll_b' as ProductionRollId).map((s) => s.order),
    ).toEqual([0])
  })

  it('moveProductionShotToRoll appends to the target roll and recompacts the source', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertProductionShot(
      makeProductionShot({
        id: 'pshot_a',
        sceneId: 'scene_001',
        rollId: 'proll_a' as ProductionRollId,
        order: 0,
        referenceNodeIds: ['image:pimage_source_roll'],
      }),
    )
    session.upsertProductionShot(
      makeProductionShot({
        id: 'pshot_b',
        sceneId: 'scene_001',
        rollId: 'proll_a' as ProductionRollId,
        order: 1,
      }),
    )
    session.upsertProductionShot(
      makeProductionShot({
        id: 'pshot_c',
        sceneId: 'scene_001',
        rollId: 'proll_b' as ProductionRollId,
        order: 0,
      }),
    )

    session.moveProductionShotToRoll('pshot_a' as ProductionShotId, 'proll_b' as ProductionRollId)

    expect(session.getProductionShot('pshot_a' as ProductionShotId)?.referenceNodeIds).toBeUndefined()
    expect(
      session.getProductionShotsByRoll('proll_a' as ProductionRollId).map((s) => ({
        id: s.id,
        order: s.order,
      })),
    ).toEqual([{ id: 'pshot_b', order: 0 }])
    expect(
      session.getProductionShotsByRoll('proll_b' as ProductionRollId).map((s) => ({
        id: s.id,
        order: s.order,
      })),
    ).toEqual([
      { id: 'pshot_c', order: 0 },
      { id: 'pshot_a', order: 1 },
    ])
  })

  describe('legacy snapshot migration (合成单卷)', () => {
    const legacySnapshot = (): DramaSnapshot => {
      const base = seedFeatureFilm()
      return {
        ...base,
        productionShots: {
          pshot_a: makeProductionShot({ id: 'pshot_a', sceneId: 'scene_001', order: 0 }),
          pshot_b: makeProductionShot({ id: 'pshot_b', sceneId: 'scene_001', order: 1 }),
          pshot_c: makeProductionShot({ id: 'pshot_c', sceneId: 'scene_002', order: 0 }),
        },
        production: {
          scene_001: {
            sceneId: 'scene_001' as SceneId,
            keyframeMode: 'manual',
            continuity: 'lastFrame',
            videoSelectedAssetId: 'asset_9',
            excludedFromProduction: true,
            storyboardAssetId: 'asset_sb_legacy',
          },
        },
      } as unknown as DramaSnapshot
    }

    it('synthesizes one roll per scene and assigns the legacy shots to it', () => {
      const session = createDramaSession(legacySnapshot())

      const rolls1 = session.getProductionRollsByScene('scene_001' as SceneId)
      expect(rolls1).toHaveLength(1)
      expect(rolls1[0]!.order).toBe(0)
      expect(
        session.getProductionShotsByRoll(rolls1[0]!.id).map((s) => s.id),
      ).toEqual(['pshot_a', 'pshot_b'])

      const rolls2 = session.getProductionRollsByScene('scene_002' as SceneId)
      expect(rolls2).toHaveLength(1)
      expect(session.getProductionShotsByRoll(rolls2[0]!.id).map((s) => s.id)).toEqual([
        'pshot_c',
      ])
    })

    it('carries the selected video and clears obsolete scene-level fields', () => {
      const session = createDramaSession(legacySnapshot())
      const roll = session.getProductionRollsByScene('scene_001' as SceneId)[0]!
      expect(roll).not.toHaveProperty('keyframeMode')
      expect(roll).not.toHaveProperty('continuity')
      expect(roll.videoSelectedAssetId).toBe('asset_9')

      // 场级报废字段与已迁移字段都必须从 SceneProduction 清除。
      const production = session.getSceneProduction('scene_001' as SceneId)
      expect(production).not.toHaveProperty('excludedFromProduction')
      expect(production).not.toHaveProperty('storyboardAssetId')
      expect(production.keyframeMode).toBeUndefined()
      expect(production.continuity).toBeUndefined()
      expect(production.videoSelectedAssetId).toBeUndefined()
    })

    it('removes obsolete keys from an existing raw roll', () => {
      const raw = {
        ...seedFeatureFilm(),
        productionRolls: {
          proll_old: {
            ...makeRoll({ id: 'proll_old', sceneId: 'scene_001', order: 0 }),
            keyframeMode: 'manual',
            continuity: 'lastFrame',
          },
        },
      } as unknown as DramaSnapshot
      const session = createDramaSession(raw)
      const roll = session.getProductionRoll('proll_old' as ProductionRollId)
      expect(roll).not.toHaveProperty('keyframeMode')
      expect(roll).not.toHaveProperty('continuity')
      expect(exportDramaSnapshot(session).productionRolls?.['proll_old']).not.toHaveProperty(
        'keyframeMode',
      )
    })

    it('reads and exports legacy rolls without creating image-node update bytes', () => {
      const session = createDramaSession(legacySnapshot())
      const before = session.exportUpdate()

      session.getProductionRoll('proll_mig_scene_001' as ProductionRollId)
      session.getProductionRollsByScene('scene_001' as SceneId)
      exportDramaSnapshot(session)

      expect(session.exportUpdate()).toEqual(before)
    })

    it('migration is deterministic and survives a snapshot round-trip', () => {
      const first = createDramaSession(legacySnapshot())
      const snapshot = exportDramaSnapshot(first)
      const second = createDramaSession(snapshot)
      expect(
        second.getProductionRollsByScene('scene_001' as SceneId).map((r) => r.id),
      ).toEqual(first.getProductionRollsByScene('scene_001' as SceneId).map((r) => r.id))
      // 二次加载不重复合成。
      expect(second.getProductionRollsByScene('scene_001' as SceneId)).toHaveLength(1)
    })
  })
})
