import { describe, expect, it } from 'vitest'
import { createMemoryEntityStore } from '@dreamloom/script-core'
import type {
  Character,
  CharacterId,
  ProductionFieldNode,
  ProductionImageNode,
  ProductionLabelNode,
  ProductionRoll,
  ProductionShot,
  Prop,
  PropId,
  Set,
} from '@dreamloom/script-core'
import {
  buildSceneFlow,
  firstFrameShot,
  missingShootPrerequisites,
  resolveRollReferences,
  rollBudgetSec,
  rollDisplayName,
  rollTotalSec,
  videoDurationSec,
  videoTimeline,
} from './flow-model.js'

const shot = (id: string, over: Partial<ProductionShot> = {}): ProductionShot => ({
  id: id as ProductionShot['id'],
  episodeId: 'episode_1' as ProductionShot['episodeId'],
  sceneId: 'scene_1' as ProductionShot['sceneId'],
  order: Number(id.replace(/\D/g, '')) || 0,
  text: `分镜 ${id}`,
  createdAt: 1,
  ...over,
})

const roll = (id: string, over: Partial<ProductionRoll> = {}): ProductionRoll => ({
  id: id as ProductionRoll['id'],
  episodeId: 'episode_1' as ProductionRoll['episodeId'],
  sceneId: 'scene_1' as ProductionRoll['sceneId'],
  order: Number(id.replace(/\D/g, '')) || 0,
  createdAt: 1,
  ...over,
})

const character = (id: string, over: Partial<Character> = {}): Character =>
  ({ id, name: id, color: 'slate', createdAt: 1, updatedAt: 1, ...over }) as Character

const set = (id: string): Set =>
  ({ id, name: '巷口便利店', createdAt: 1, updatedAt: 1 }) as Set

const prop = (id: string): Prop =>
  ({ id, name: `道具${id}`, createdAt: 1, updatedAt: 1 }) as Prop

describe('buildSceneFlow (素材列 → 胶片节点 → 拍摄节点)', () => {
  it('places labels and fields without deriving connections and parents field members', () => {
    const { nodes, edges } = buildSceneFlow({
      set: null,
      characters: [],
      props: [],
      shots: [],
      fieldNodes: [{
        id: 'pfield_1' as ProductionFieldNode['id'],
        width: 640,
        height: 420,
        color: 'cyan',
        nodeIds: ['label:plabel_1', 'image:missing', 'field:pfield_1'],
        createdAt: 1,
        updatedAt: 1,
      }],
      labelNodes: [{
        id: 'plabel_1' as ProductionLabelNode['id'],
        text: '雨夜灯光',
        createdAt: 2,
        updatedAt: 2,
      }],
      overrides: {
        'field:pfield_1': { x: 100, y: 120 },
        'label:plabel_1': { x: 140, y: 160 },
      },
    })
    const field = nodes.find((node) => node.id === 'field:pfield_1')!
    const label = nodes.find((node) => node.id === 'label:plabel_1')!
    expect(field).toMatchObject({
      kind: 'field',
      x: 100,
      y: 120,
      field: expect.objectContaining({ id: 'pfield_1', color: 'cyan' }),
    })
    expect(label).toMatchObject({
      kind: 'label',
      x: 140,
      y: 160,
      parentId: 'field:pfield_1',
      label: expect.objectContaining({ text: '雨夜灯光' }),
    })
    expect(nodes.some((node) => node.id === 'image:missing')).toBe(false)
    expect(edges.some((edge) =>
      edge.source.startsWith('label:') ||
      edge.target.startsWith('label:') ||
      edge.source.startsWith('field:') ||
      edge.target.startsWith('field:'),
    )).toBe(false)
  })

  it('places fields before children and keeps child positions absolute', () => {
    const withoutExtras = buildSceneFlow({
      set: null,
      characters: [],
      props: [],
      shots: [],
      overrides: { 'image:pimage_child': { x: 260, y: 180 } },
      fieldNodes: [{
        id: 'pfield_1' as ProductionFieldNode['id'],
        width: 640,
        height: 420,
        nodeIds: ['image:pimage_child'],
        createdAt: 1,
        updatedAt: 1,
      }],
      imageNodes: [{
        id: 'pimage_child' as ProductionImageNode['id'],
        prompt: '',
        createdAt: 2,
        updatedAt: 2,
      }],
    })
    expect(withoutExtras.nodes.map((node) => node.id)).toEqual([
      'field:pfield_1',
      'image:pimage_child',
      'roll',
      'shoot',
    ])
    expect(withoutExtras.nodes.find((node) => node.id === 'image:pimage_child')).toMatchObject({
      x: 260,
      y: 180,
      parentId: 'field:pfield_1',
    })
  })

  it('把摄影棚导出连到来源卡片，默认放在右边，保留拖动后的位置', () => {
    const input = {
      set: null,
      characters: [],
      props: [],
      shots: [],
      stageNodes: [{ id: 'studio', name: '预演', createdAt: 1 }],
      imageNodes: [{
        id: 'still' as ProductionImageNode['id'],
        prompt: '',
        sourceStageId: 'studio',
        createdAt: 2,
        updatedAt: 2,
      }],
      videoNodes: [{ id: 'take', name: '试拍', assetId: 'clip', sourceStageId: 'studio', createdAt: 3 }],
    }
    const { nodes, edges } = buildSceneFlow(input)
    const stage = nodes.find((node) => node.id === 'stage:studio')!
    const still = nodes.find((node) => node.id === 'image:still')!
    const take = nodes.find((node) => node.id === 'video:take')!
    const rollNode = nodes.find((node) => node.id === 'roll')!
    expect(still.x - stage.x).toBeGreaterThan(569)
    expect(still.y).toBe(stage.y)
    expect(take.x).toBeGreaterThan(stage.x + 569)
    expect([take.x, take.y]).not.toEqual([still.x, still.y])
    expect(rollNode.x).toBeGreaterThan(still.x + 320)
    expect(edges.filter((edge) => edge.source === 'stage:studio')).toEqual([
      expect.objectContaining({ target: 'image:still', kind: 'stage-export' }),
      expect.objectContaining({ target: 'video:take', kind: 'stage-export' }),
    ])
    const moved = buildSceneFlow({ ...input, overrides: { 'image:still': { x: 1470, y: 726 } } })
    expect(moved.nodes.find((node) => node.id === 'image:still')).toMatchObject({ x: 1470, y: 726 })
    expect(moved.edges.some((edge) => edge.source === 'stage:studio' && edge.target === 'image:still')).toBe(true)
    expect(buildSceneFlow({ ...input, stageNodes: [] }).edges.some((edge) => edge.kind === 'stage-export')).toBe(false)
  })

  it('素材列在最左,胶片节点居中,拍摄节点在最右', () => {
    const { nodes, edges } = buildSceneFlow({
      set: set('loc_1'),
      characters: [character('char_1'), character('char_2')],
      props: [prop('prop_1')],
      shots: [shot('pshot_1'), shot('pshot_2'), shot('pshot_3')],
    })
    const byId = new Map(nodes.map((n) => [n.id, n]))

    // 分镜不再是独立节点。
    expect(nodes.some((n) => n.id.startsWith('shot:'))).toBe(false)
    expect(nodes.map((n) => n.id).sort()).toEqual([
      'character:char_1',
      'character:char_2',
      'prop:prop_1',
      'roll',
      'set:loc_1',
      'shoot',
    ])

    // 素材列最左(x=0),胶片节点右移,拍摄节点更右。
    const refs = nodes.filter((n) => ['set', 'character', 'prop'].includes(n.kind))
    expect(refs.every((n) => n.x === 0)).toBe(true)
    expect(byId.get('roll')!.x).toBeGreaterThan(0)
    expect(byId.get('roll')!.y).toBe(0)
    expect(byId.get('shoot')!.x).toBeGreaterThan(byId.get('roll')!.x)

    // 连线:素材 → 拍摄(虚线 reference),胶片 → 拍摄(实线 main)。
    expect(edges.filter((e) => e.kind === 'main')).toEqual([
      {
        id: 'roll->shoot',
        source: 'roll',
        target: 'shoot',
        kind: 'main',
        targetHandle: 'roll',
      },
    ])
    expect(edges.filter((e) => e.kind === 'reference').map((e) => e.source).sort()).toEqual([
      'character:char_1',
      'character:char_2',
      'prop:prop_1',
      'set:loc_1',
    ])
    expect(edges.every((e) => e.target === 'shoot')).toBe(true)
  })

  it('默认拍摄节点位于 760px 宽胶片之外并保留 40px 间距', () => {
    const { nodes } = buildSceneFlow({
      set: set('loc_1'),
      characters: [],
      props: [],
      shots: [shot('pshot_1')],
    })
    const byId = new Map(nodes.map((node) => [node.id, node]))

    expect(byId.get('shoot')!.x - byId.get('roll')!.x).toBe(760 + 40)
  })

  it('无素材时胶片节点顶到最左;无分镜时仍保留胶片节点与主线', () => {
    const { nodes, edges } = buildSceneFlow({
      set: null,
      characters: [],
      props: [],
      shots: [shot('pshot_1')],
    })
    const byId = new Map(nodes.map((n) => [n.id, n]))
    expect(byId.get('roll')!.x).toBe(0)
    expect(byId.get('shoot')!.x).toBeGreaterThan(0)
    expect(edges).toEqual([
      {
        id: 'roll->shoot',
        source: 'roll',
        target: 'shoot',
        kind: 'main',
        targetHandle: 'roll',
      },
    ])

    const empty = buildSceneFlow({ set: set('loc_1'), characters: [], props: [], shots: [] })
    expect(empty.nodes.map((n) => n.kind).sort()).toEqual(['roll', 'set', 'shoot'])
    expect(empty.edges.map((e) => e.kind).sort()).toEqual(['main', 'reference'])
  })

  it('完整素材卡片默认纵向排列时保留不重叠的间距', () => {
    const { nodes } = buildSceneFlow({
      set: set('loc_1'),
      characters: [character('char_1'), character('char_2')],
      props: [prop('prop_1')],
      shots: [],
    })
    const byId = new Map(nodes.map((node) => [node.id, node]))
    const ordered = [
      byId.get('set:loc_1')!,
      byId.get('character:char_1')!,
      byId.get('character:char_2')!,
      byId.get('prop:prop_1')!,
    ]

    for (let index = 1; index < ordered.length; index += 1) {
      expect(ordered[index]!.y - ordered[index - 1]!.y).toBeGreaterThanOrEqual(500)
    }
  })

  it('隐藏当前卷移除的素材节点及其连线,不影响其他素材', () => {
    const { nodes, edges } = buildSceneFlow({
      set: set('loc_1'),
      characters: [character('char_1'), character('char_2')],
      props: [prop('prop_1')],
      shots: [shot('pshot_1')],
      hiddenNodeIds: ['character:char_1', 'prop:prop_1'],
    })

    expect(nodes.map((node) => node.id)).toEqual([
      'set:loc_1',
      'character:char_2',
      'roll',
      'shoot',
    ])
    expect(edges.map((edge) => edge.id)).toEqual([
      'set:loc_1->shoot',
      'character:char_2->shoot',
      'roll->shoot',
    ])
  })

  it('applies persisted position overrides over the auto layout', () => {
    const { nodes } = buildSceneFlow({
      set: null,
      characters: [],
      props: [],
      shots: [shot('pshot_1')],
      overrides: { shoot: { x: 900, y: 50 }, roll: { x: 100, y: 20 } },
    })
    const byId = new Map(nodes.map((n) => [n.id, n]))
    expect(byId.get('roll')).toMatchObject({ x: 100, y: 20 })
    expect(byId.get('shoot')).toMatchObject({ x: 900, y: 50 })
  })

  it('places image nodes after props and only connects explicit shoot references', () => {
    const { nodes, edges } = buildSceneFlow({
      set: null,
      characters: [],
      props: [prop('prop_1')],
      imageNodes: [
        { id: 'pimage_2' as ProductionImageNode['id'], prompt: '', imageAssetId: 'asset_2', createdAt: 2, updatedAt: 2 },
        { id: 'pimage_1' as ProductionImageNode['id'], prompt: '', createdAt: 1, updatedAt: 1 },
      ],
      shootReferenceNodeIds: ['image:pimage_2'],
      shots: [shot('pshot_1')],
      overrides: { 'image:pimage_2': { x: 60, y: 900 } },
    })
    const byId = new Map(nodes.map((node) => [node.id, node]))
    expect(nodes.map((node) => node.id)).toEqual([
      'prop:prop_1',
      'image:pimage_1',
      'image:pimage_2',
      'roll',
      'shoot',
    ])
    expect(byId.get('image:pimage_1')).toMatchObject({ kind: 'image', x: 0 })
    expect(byId.get('image:pimage_2')).toMatchObject({ x: 60, y: 900 })
    expect(byId.get('image:pimage_1')!.y).toBeGreaterThan(byId.get('prop:prop_1')!.y)
    expect(edges.filter((edge) => edge.kind === 'reference')).toEqual([
      {
        id: 'prop:prop_1->shoot',
        source: 'prop:prop_1',
        target: 'shoot',
        kind: 'reference',
        editable: true,
        targetHandle: 'prop',
      },
      {
        id: 'image:pimage_2->shoot',
        source: 'image:pimage_2',
        target: 'shoot',
        kind: 'reference',
        editable: true,
        targetHandle: 'image',
      },
    ])
  })

  it('an empty image node reserves the reference column without changing shoot prerequisites', () => {
    const imageNodes = [
      { id: 'pimage_1' as ProductionImageNode['id'], prompt: '', createdAt: 1, updatedAt: 1 },
    ]
    const input = { set: null, characters: [], props: [], shots: [shot('pshot_1')], imageNodes }
    const { nodes, edges } = buildSceneFlow(input)
    expect(nodes.find((node) => node.id === 'roll')?.x).toBeGreaterThan(0)
    expect(edges).toEqual([
      {
        id: 'roll->shoot',
        source: 'roll',
        target: 'shoot',
        kind: 'main',
        targetHandle: 'roll',
      },
    ])
    const currentRoll = roll('roll_1', { imageNodes })
    expect(currentRoll.imageNodes).toHaveLength(1)
    expect(firstFrameShot(input.shots)).toBeUndefined()
    const prerequisites = { setBound: true, characters: [], shots: input.shots }
    expect(missingShootPrerequisites(prerequisites)).toEqual([
      { key: 'production.prereq.needShotImage' },
      { key: 'production.prereq.segmentTooShort', params: { sec: 1 } },
    ])
  })

  it('derives editable typed image input edges and keeps model edges fixed', () => {
    const { edges } = buildSceneFlow({
      set: set('loc_1'),
      characters: [character('char_1')],
      props: [prop('prop_1')],
      imageNodes: [
        {
          id: 'pimage_1' as ProductionImageNode['id'],
          prompt: '',
          imageAssetId: 'asset_1',
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'pimage_2' as ProductionImageNode['id'],
          prompt: '',
          referenceNodeIds: ['image:pimage_1', 'character:char_1', 'set:loc_1', 'prop:prop_1'],
          createdAt: 2,
          updatedAt: 2,
        },
      ],
      shots: [shot('pshot_1')],
    })

    expect(edges.filter((edge) => edge.editable)).toEqual([
      {
        id: 'set:loc_1->shoot',
        source: 'set:loc_1',
        target: 'shoot',
        kind: 'reference',
        editable: true,
        targetHandle: 'set',
      },
      {
        id: 'character:char_1->shoot',
        source: 'character:char_1',
        target: 'shoot',
        kind: 'reference',
        editable: true,
        targetHandle: 'character',
      },
      {
        id: 'prop:prop_1->shoot',
        source: 'prop:prop_1',
        target: 'shoot',
        kind: 'reference',
        editable: true,
        targetHandle: 'prop',
      },
      {
        id: 'image:pimage_1->image:pimage_2:image',
        source: 'image:pimage_1',
        target: 'image:pimage_2',
        kind: 'reference',
        editable: true,
        targetHandle: 'image',
      },
      {
        id: 'character:char_1->image:pimage_2:character',
        source: 'character:char_1',
        target: 'image:pimage_2',
        kind: 'reference',
        editable: true,
        targetHandle: 'character',
      },
      {
        id: 'set:loc_1->image:pimage_2:set',
        source: 'set:loc_1',
        target: 'image:pimage_2',
        kind: 'reference',
        editable: true,
        targetHandle: 'set',
      },
      {
        id: 'prop:prop_1->image:pimage_2:prop',
        source: 'prop:prop_1',
        target: 'image:pimage_2',
        kind: 'reference',
        editable: true,
        targetHandle: 'prop',
      },
    ])
    expect(edges.filter((edge) => !edge.editable).every((edge) => edge.target === 'shoot')).toBe(true)
  })
})

describe('resolveRollReferences (显性参考实体)', () => {
  it('合并自动推导与手动添加的实体,按 id 去重并保持顺序', () => {
    const refs = resolveRollReferences({
      set: set('loc_1'),
      characters: [character('char_1')],
      props: [prop('prop_1')],
      added: {
        sets: [set('loc_2'), set('loc_1')],
        characters: [character('char_2'), character('char_1')],
        props: [prop('prop_2')],
      },
    })
    expect(refs.sets.map((item) => item.id)).toEqual(['loc_1', 'loc_2'])
    expect(refs.characters.map((item) => item.id)).toEqual(['char_1', 'char_2'])
    expect(refs.props.map((item) => item.id)).toEqual(['prop_1', 'prop_2'])
  })

  it('隐藏的卡片不再算显性参考', () => {
    const refs = resolveRollReferences({
      set: set('loc_1'),
      characters: [character('char_1')],
      props: [],
      added: { characters: [character('char_2')] },
      hiddenNodeIds: ['set:loc_1', 'character:char_2'],
    })
    expect(refs.sets).toEqual([])
    expect(refs.characters.map((item) => item.id)).toEqual(['char_1'])
    expect(refs.props).toEqual([])
  })
})

describe('buildSceneFlow 手动添加的素材节点', () => {
  it('添加的布景/角色/道具进入素材列并汇入拍摄节点', () => {
    const { nodes, edges } = buildSceneFlow({
      set: set('loc_1'),
      characters: [character('char_1')],
      props: [],
      shots: [shot('pshot_1')],
      added: {
        sets: [set('loc_2')],
        characters: [character('char_2')],
        props: [prop('prop_9')],
      },
    })
    const byId = new Map(nodes.map((node) => [node.id, node.id]))
    for (const id of ['set:loc_2', 'character:char_2', 'prop:prop_9']) {
      expect(byId.has(id)).toBe(true)
      expect(edges.some((edge) => edge.source === id && edge.target === 'shoot')).toBe(true)
    }
  })

  it('添加与自动推导重复的实体只画一张卡;隐藏的添加节点不出现', () => {
    const { nodes } = buildSceneFlow({
      set: set('loc_1'),
      characters: [character('char_1')],
      props: [],
      shots: [],
      added: { characters: [character('char_1'), character('char_2')] },
      hiddenNodeIds: ['character:char_2'],
    })
    expect(nodes.filter((node) => node.id === 'character:char_1')).toHaveLength(1)
    expect(nodes.some((node) => node.id === 'character:char_2')).toBe(false)
  })

  it('多个布景纵向排列不重叠,角色跟在布景之后', () => {
    const { nodes } = buildSceneFlow({
      set: set('loc_1'),
      characters: [character('char_1')],
      props: [],
      shots: [],
      added: { sets: [set('loc_2')] },
    })
    const byId = new Map(nodes.map((node) => [node.id, node]))
    const loc1 = byId.get('set:loc_1')!
    const loc2 = byId.get('set:loc_2')!
    const char1 = byId.get('character:char_1')!
    expect(loc2.y - loc1.y).toBeGreaterThanOrEqual(500)
    expect(char1.y - loc2.y).toBeGreaterThanOrEqual(500)
  })
})

describe('missingShootPrerequisites', () => {
  it('reports every unmet item in display order', () => {
    const missing = missingShootPrerequisites({
      setBound: false,
      characters: [character('char_1'), character('char_2', { avatarAssetId: 'asset_1' })],
      shots: [shot('pshot_1', { durationMs: 5000 })],
    })
    expect(missing).toEqual([
      { key: 'production.prereq.setBound' },
      { key: 'production.prereq.characterAvatars', params: { names: ['char_1'] } },
      { key: 'production.prereq.needShotImage' },
    ])
  })

  it('is empty when everything is ready', () => {
    expect(
      missingShootPrerequisites({
        setBound: true,
        characters: [character('char_1', { avatarAssetId: 'asset_1' })],
        shots: [shot('pshot_1', { durationMs: 5000, imageAssetId: 'asset_2' })],
      }),
    ).toEqual([])
  })

  it('requires at least one production shot', () => {
    expect(
      missingShootPrerequisites({ setBound: true, characters: [], shots: [] }),
    ).toEqual([{ key: 'production.prereq.needShot' }, { key: 'production.prereq.needShotImage' }])
  })

  it('时长约束:不足 1s 的分镜段(含未设置)与超出 15s 的卷都进清单', () => {
    expect(
      missingShootPrerequisites({
        setBound: true,
        characters: [],
        shots: [shot('pshot_1', { imageAssetId: 'a' })],
      }),
    ).toEqual([{ key: 'production.prereq.segmentTooShort', params: { sec: 1 } }])
    expect(
      missingShootPrerequisites({
        setBound: true,
        characters: [],
        shots: [shot('pshot_1', { durationMs: 500, imageAssetId: 'a' })],
      }),
    ).toEqual([{ key: 'production.prereq.segmentTooShort', params: { sec: 1 } }])
    expect(
      missingShootPrerequisites({
        setBound: true,
        characters: [],
        shots: [
          shot('pshot_1', { durationMs: 9000, imageAssetId: 'a' }),
          shot('pshot_2', { durationMs: 8000 }),
        ],
      }),
    ).toEqual([{ key: 'production.prereq.overBudget', params: { budget: 15 } }])
    // 恰好 15s 可以开拍。
    expect(
      missingShootPrerequisites({
        setBound: true,
        characters: [],
        shots: [
          shot('pshot_1', { durationMs: 8000, imageAssetId: 'a' }),
          shot('pshot_2', { durationMs: 7000 }),
        ],
      }),
    ).toEqual([])
  })

  it('budgetSec 覆盖默认 15s 上限,文案跟着预算走', () => {
    expect(
      missingShootPrerequisites({
        setBound: true,
        characters: [],
        shots: [shot('pshot_1', { durationMs: 6000, imageAssetId: 'a' })],
        budgetSec: 5,
      }),
    ).toEqual([{ key: 'production.prereq.overBudget', params: { budget: 5 } }])
    // 同样的分镜在默认预算(15s)下不超。
    expect(
      missingShootPrerequisites({
        setBound: true,
        characters: [],
        shots: [shot('pshot_1', { durationMs: 6000, imageAssetId: 'a' })],
      }),
    ).toEqual([])
  })
})

describe('roll helpers', () => {
  it('rollTotalSec sums 卷内分镜时长(秒)', () => {
    expect(
      rollTotalSec([shot('pshot_1', { durationMs: 3000 }), shot('pshot_2', { durationMs: 2500 })]),
    ).toBe(5.5)
    expect(rollTotalSec([])).toBe(0)
  })

  it('rollDisplayName 用自定义名,缺省「胶片 N」(1 起)', () => {
    expect(rollDisplayName(roll('proll_1'), 1)).toEqual({
      key: 'production.roll.defaultName',
      params: { index: 1 },
    })
    expect(rollDisplayName(roll('proll_1', { name: '高潮段' }), 2)).toEqual({
      key: 'production.roll.customName',
      params: { name: '高潮段' },
    })
    expect(rollDisplayName(roll('proll_1', { name: '  ' }), 3)).toEqual({
      key: 'production.roll.defaultName',
      params: { index: 3 },
    })
  })

  it('rollBudgetSec 用自定义预算,缺省 15s', () => {
    expect(rollBudgetSec(roll('proll_1'))).toBe(15)
    expect(rollBudgetSec(roll('proll_1', { budgetSec: 8 }))).toBe(8)
  })
})

describe('video duration & timeline', () => {
  it('sums shot durations, falling back to the budget when none are set', () => {
    expect(videoDurationSec([shot('pshot_1', { durationMs: 3000 }), shot('pshot_2', { durationMs: 2000 })], 15)).toBe(5)
    expect(videoDurationSec([shot('pshot_1')], 15)).toBe(15)
    expect(videoDurationSec([], 15)).toBe(15)
  })

  it('firstFrameShot picks the first shot that has an image', () => {
    expect(firstFrameShot([shot('pshot_1'), shot('pshot_2', { imageAssetId: 'a' })])?.id).toBe('pshot_2')
    expect(firstFrameShot([shot('pshot_1')])).toBeUndefined()
  })

  it('videoTimeline maps ordered shots to text + durationSec', () => {
    expect(videoTimeline([shot('pshot_1', { durationMs: 3000 }), shot('pshot_2', { durationMs: 1500 })])).toEqual([
      { text: '分镜 pshot_1', durationSec: 3, shotId: 'pshot_1' },
      { text: '分镜 pshot_2', durationSec: 1.5, shotId: 'pshot_2' },
    ])
  })

  it('passes the reveal, timed dialogue and reaction, and closing image through automatic timing', () => {
    const reveal = '工牌背面的注销章进入清晰焦点。'
    const ending = '林晚说「昨天就注销了」。让她说完，再停一秒看周正收回手。切出时工牌留在桌面。'
    const timeline = videoTimeline([
      shot('pshot_1', { text: reveal, durationMs: 3000 }),
      shot('pshot_2', { text: ending, durationMs: 5000 }),
    ], { automaticTiming: true })

    expect(timeline).toEqual([
      { text: reveal, shotId: 'pshot_1' },
      { text: ending, shotId: 'pshot_2' },
    ])
  })

  it('videoTimeline 手动关键帧模式:有图分镜带 keyframeAssetId,无图段退化为纯文本', () => {
    expect(
      videoTimeline(
        [
          shot('pshot_1', { durationMs: 3000, imageAssetId: 'a1' }),
          shot('pshot_2', { durationMs: 1500 }),
          shot('pshot_3', { durationMs: 2000, imageAssetId: 'a3' }),
        ],
        { keyframes: true },
      ),
    ).toEqual([
      { text: '分镜 pshot_1', durationSec: 3, shotId: 'pshot_1', keyframeAssetId: 'a1' },
      { text: '分镜 pshot_2', durationSec: 1.5, shotId: 'pshot_2' },
      { text: '分镜 pshot_3', durationSec: 2, shotId: 'pshot_3', keyframeAssetId: 'a3' },
    ])
  })

  it('videoTimeline resolves mixed mentions with a dictionary without changing timing, order or keyframes', () => {
    const dictionary = createMemoryEntityStore({
      characters: { char_1: character('char_1', { name: '林晚' }) },
      props: { prop_1: { id: 'prop_1' as PropId, name: '黄铜罗盘', createdAt: 1 } },
    })
    expect(
      videoTimeline(
        [
          shot('pshot_1', {
            text: '拿起,转身。',
            mentions: [
              { propId: 'prop_1' as PropId, name: '旧怀表', index: 0 },
              { characterId: 'char_1' as CharacterId, index: 3 },
            ],
            durationMs: 3000,
            imageAssetId: 'a1',
          }),
          shot('pshot_2', { text: '空镜。', durationMs: 1500 }),
        ],
        { keyframes: true, dictionary },
      ),
    ).toEqual([
      { text: '黄铜罗盘拿起,林晚转身。', durationSec: 3, shotId: 'pshot_1', keyframeAssetId: 'a1' },
      { text: '空镜。', durationSec: 1.5, shotId: 'pshot_2' },
    ])
  })
})
