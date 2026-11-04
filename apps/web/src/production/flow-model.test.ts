import { describe, expect, it } from 'vitest'
import { createMemoryEntityStore } from '@dreamloom/script-core'
import type { Character, CharacterId, Location, ProductionRoll, ProductionShot, PropId } from '@dreamloom/script-core'
import {
  buildSceneFlow,
  firstFrameShot,
  missingShootPrerequisites,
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

const location = (id: string): Location =>
  ({ id, name: '巷口便利店', createdAt: 1, updatedAt: 1 }) as Location

describe('buildSceneFlow (单卷画布)', () => {
  it('参考列在最左,分镜主列纵向并列,开拍在最右', () => {
    const { nodes, edges } = buildSceneFlow({
      location: location('loc_1'),
      characters: [character('char_1'), character('char_2')],
      shots: [shot('pshot_1'), shot('pshot_2'), shot('pshot_3')],
    })
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const shots = nodes.filter((n) => n.kind === 'shot')
    const refs = nodes.filter((n) => n.kind === 'location' || n.kind === 'character')

    // 参考列最左(x=0),分镜列右移且纵向并列。
    expect(refs.every((n) => n.x === 0)).toBe(true)
    expect(shots.map((n) => n.y)).toEqual([0, 360, 720])
    expect(shots.every((n) => n.x > 0)).toBe(true)
    // 开拍在分镜列右侧。
    expect(byId.get('shoot')!.x).toBeGreaterThan(shots[0]!.x)
    expect(byId.get('shoot')!.y).toBe(0)

    // 分镜之间没有连线(并列,不串联);参考 → 分镜(虚线),分镜 → 开拍(箭头)。
    const shotIds = new Set(shots.map((n) => n.id))
    expect(edges.filter((e) => shotIds.has(e.source) && shotIds.has(e.target))).toEqual([])
    expect(edges.filter((e) => e.kind === 'main').map((e) => e.target)).toEqual([
      'shoot',
      'shoot',
      'shoot',
    ])
    expect(edges.filter((e) => e.kind === 'reference')).toHaveLength(3 * 3)
  })

  it('无参考时分镜列顶到最左;无分镜时连线为空', () => {
    const { nodes, edges } = buildSceneFlow({
      location: null,
      characters: [],
      shots: [shot('pshot_1')],
    })
    const byId = new Map(nodes.map((n) => [n.id, n]))
    expect(byId.get('shot:pshot_1')!.x).toBe(0)
    expect(byId.get('shoot')!.x).toBeGreaterThan(0)
    expect(edges).toEqual([{ id: 'shot:pshot_1->shoot', source: 'shot:pshot_1', target: 'shoot', kind: 'main' }])

    const empty = buildSceneFlow({ location: location('loc_1'), characters: [], shots: [] })
    expect(empty.nodes.map((n) => n.kind).sort()).toEqual(['location', 'shoot'])
    expect(empty.edges).toEqual([])
  })

  it('applies persisted position overrides over the auto layout', () => {
    const { nodes } = buildSceneFlow({
      location: null,
      characters: [],
      shots: [shot('pshot_1', { canvasX: 42, canvasY: 43 })],
      overrides: { shoot: { x: 900, y: 50 } },
    })
    const byId = new Map(nodes.map((n) => [n.id, n]))
    expect(byId.get('shot:pshot_1')).toMatchObject({ x: 42, y: 43 })
    expect(byId.get('shoot')).toMatchObject({ x: 900, y: 50 })
  })
})

describe('missingShootPrerequisites', () => {
  it('reports every unmet item in display order', () => {
    const missing = missingShootPrerequisites({
      locationBound: false,
      characters: [character('char_1'), character('char_2', { avatarAssetId: 'asset_1' })],
      shots: [shot('pshot_1', { durationMs: 5000 })],
    })
    expect(missing).toEqual(['绑定场景地点', '出场人物缺形象图:char_1', '至少一个分镜有分镜图'])
  })

  it('is empty when everything is ready', () => {
    expect(
      missingShootPrerequisites({
        locationBound: true,
        characters: [character('char_1', { avatarAssetId: 'asset_1' })],
        shots: [shot('pshot_1', { durationMs: 5000, imageAssetId: 'asset_2' })],
      }),
    ).toEqual([])
  })

  it('requires at least one production shot', () => {
    expect(
      missingShootPrerequisites({ locationBound: true, characters: [], shots: [] }),
    ).toEqual(['至少一个制片分镜', '至少一个分镜有分镜图'])
  })

  it('时长约束:不足 1s 的分镜段(含未设置)与超出 15s 的卷都进清单', () => {
    expect(
      missingShootPrerequisites({
        locationBound: true,
        characters: [],
        shots: [shot('pshot_1', { imageAssetId: 'a' })],
      }),
    ).toEqual(['存在不足 1s 的分镜段'])
    expect(
      missingShootPrerequisites({
        locationBound: true,
        characters: [],
        shots: [shot('pshot_1', { durationMs: 500, imageAssetId: 'a' })],
      }),
    ).toEqual(['存在不足 1s 的分镜段'])
    expect(
      missingShootPrerequisites({
        locationBound: true,
        characters: [],
        shots: [
          shot('pshot_1', { durationMs: 9000, imageAssetId: 'a' }),
          shot('pshot_2', { durationMs: 8000 }),
        ],
      }),
    ).toEqual(['胶卷总时长超出 15s 上限'])
    // 恰好 15s 可以开拍。
    expect(
      missingShootPrerequisites({
        locationBound: true,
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
        locationBound: true,
        characters: [],
        shots: [shot('pshot_1', { durationMs: 6000, imageAssetId: 'a' })],
        budgetSec: 5,
      }),
    ).toEqual(['胶卷总时长超出 5s 上限'])
    // 同样的分镜在默认预算(15s)下不超。
    expect(
      missingShootPrerequisites({
        locationBound: true,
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

  it('rollDisplayName 用自定义名,缺省「胶卷 N」(1 起)', () => {
    expect(rollDisplayName(roll('proll_1'), 1)).toBe('胶卷 1')
    expect(rollDisplayName(roll('proll_1', { name: '高潮段' }), 2)).toBe('高潮段')
    expect(rollDisplayName(roll('proll_1', { name: '  ' }), 3)).toBe('胶卷 3')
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
