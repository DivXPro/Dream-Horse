import { describe, expect, it } from 'vitest'
import {
  computeEntityStats,
  computeWorkspaceEntityStats,
  createWorkspaceSession,
  seedFeatureFilm,
} from '../src/index.js'
import type {
  BlockId,
  CharacterId,
  EpisodeId,
  LocationId,
  SceneId,
  WorkspaceSnapshot,
} from '../src/index.js'

describe('computeEntityStats', () => {
  it('computes character scene counts and line counts from the feature-film fixture', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const stats = computeEntityStats(session, 'episode_001')

    const linxiao = stats.characters.get('character_001')
    expect(linxiao?.sceneCount).toBe(2)
    expect(linxiao?.lineCount).toBe(2)
    expect(linxiao?.scenes).toEqual([
      { sceneId: 'scene_001', order: 0, headingText: '内景. 旧货码头 - 夜', episodeId: 'episode_001' },
      { sceneId: 'scene_003', order: 2, headingText: '内景. 旧货码头 - 黄昏', episodeId: 'episode_001' },
    ])

    // 老周 exists in the entity dictionary but has no cue in any block.
    expect(stats.characters.has('character_002')).toBe(false)
    expect(stats.characters.size).toBe(1)
  })

  it('computes location scene counts and deduped character counts', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const stats = computeEntityStats(session, 'episode_001')

    const dock = stats.locations.get('location_001')
    expect(dock?.sceneCount).toBe(2)
    // 林萧 appears in both dock scenes but is deduped into one.
    expect(dock?.characterCount).toBe(1)
    expect(dock?.scenes).toEqual([
      { sceneId: 'scene_001', order: 0, headingText: '内景. 旧货码头 - 夜', episodeId: 'episode_001' },
      { sceneId: 'scene_003', order: 2, headingText: '内景. 旧货码头 - 黄昏', episodeId: 'episode_001' },
    ])

    const teahouse = stats.locations.get('location_002')
    expect(teahouse?.sceneCount).toBe(1)
    expect(teahouse?.characterCount).toBe(0)
    expect(teahouse?.scenes).toEqual([
      { sceneId: 'scene_002', order: 1, headingText: '外景. 茶馆后门 - 日', episodeId: 'episode_001' },
    ])

    expect(stats.locations.size).toBe(2)
  })

  it('ignores blocks before the first heading and dialogue without a preceding cue', () => {
    const snapshot: WorkspaceSnapshot = {
      workspaceId: 'workspace_edge',
      episodes: {
        episode_edge: {
          episodeId: 'episode_edge',
          title: '边界',
          blocks: [
            { type: 'action', blockId: 'block_a', text: '场标之前的动作。' },
            { type: 'dialogue', blockId: 'block_b', text: '没有任何 cue 的对白。' },
            { type: 'characterCue', blockId: 'block_c', characterId: 'character_001', text: '林萧' },
            { type: 'dialogue', blockId: 'block_d', text: '场标之前、cue 之后的对白。' },
            {
              type: 'sceneHeading',
              blockId: 'block_e',
              sceneId: 'scene_x',
              intExt: 'INT',
              locationId: null,
              timeOfDay: '日',
              status: 'draft',
              text: '内景. 未知地点 - 日',
            },
            { type: 'dialogue', blockId: 'block_f', text: '场内但没有 cue 的对白。' },
            { type: 'characterCue', blockId: 'block_g', characterId: null, text: '？？？' },
            { type: 'dialogue', blockId: 'block_h', text: '未分配角色的对白。' },
            { type: 'characterCue', blockId: 'block_i', characterId: 'character_001', text: '林萧' },
            { type: 'dialogue', blockId: 'block_j', text: '第一句。' },
            { type: 'dialogue', blockId: 'block_k', text: '第二句。' },
            // A second cue for the same character in the same scene must not
            // duplicate the scene reference.
            { type: 'characterCue', blockId: 'block_l', characterId: 'character_001', text: '林萧' },
            { type: 'dialogue', blockId: 'block_m', text: '第三句。' },
          ],
        },
      },
    }
    const session = createWorkspaceSession(snapshot)
    const stats = computeEntityStats(session, 'episode_edge')

    const linxiao = stats.characters.get('character_001')
    expect(linxiao?.sceneCount).toBe(1)
    expect(linxiao?.lineCount).toBe(3)
    expect(linxiao?.scenes).toEqual([
      { sceneId: 'scene_x', order: 0, headingText: '内景. 未知地点 - 日', episodeId: 'episode_edge' },
    ])
    expect(stats.characters.size).toBe(1)

    // The only heading has no locationId, so no location entry is produced.
    expect(stats.locations.size).toBe(0)
  })

  it('returns empty maps for an episode without blocks', () => {
    const snapshot: WorkspaceSnapshot = {
      workspaceId: 'workspace_empty',
      episodes: {
        episode_empty: { episodeId: 'episode_empty', title: '空', blocks: [] },
      },
    }
    const session = createWorkspaceSession(snapshot)
    const stats = computeEntityStats(session, 'episode_empty')

    expect(stats.characters.size).toBe(0)
    expect(stats.locations.size).toBe(0)
  })
})

describe('computeWorkspaceEntityStats', () => {
  it('merges stats across episodes with union semantics for location characters', () => {
    const base = seedFeatureFilm()
    const snapshot: WorkspaceSnapshot = {
      ...base,
      episodes: {
        ...base.episodes,
        episode_002: {
          episodeId: 'episode_002' as EpisodeId,
          title: '第 2 集',
          blocks: [
            {
              type: 'sceneHeading',
              blockId: 'block_201' as BlockId,
              sceneId: 'scene_201' as SceneId,
              intExt: 'INT',
              locationId: 'location_001' as LocationId,
              timeOfDay: '日',
              status: 'draft',
              text: '内景. 旧货码头 - 日',
            },
            {
              type: 'characterCue',
              blockId: 'block_202' as BlockId,
              characterId: 'character_001' as CharacterId,
              text: '林萧',
            },
            {
              type: 'dialogue',
              blockId: 'block_203' as BlockId,
              text: '我回来了。',
            },
          ],
        },
      },
    }
    const session = createWorkspaceSession(snapshot)
    const stats = computeWorkspaceEntityStats(session)

    // 林萧:第 1 集 2 场 2 句(沿用单集口径) + 第 2 集 1 场 1 句。
    const linxiao = stats.characters.get('character_001' as CharacterId)!
    expect(linxiao.sceneCount).toBe(3)
    expect(linxiao.lineCount).toBe(3)
    expect(linxiao.scenes.map((ref) => ref.episodeId)).toEqual([
      'episode_001',
      'episode_001',
      'episode_002',
    ])
    // 集内 0 基 order:第 2 集的场 order 从 0 重新计。
    expect(linxiao.scenes[2]!.order).toBe(0)

    // 旧货码头:两集共 3 场;出场人物并集仍只有 林萧 1 人(不是 1+1=2)。
    const dock = stats.locations.get('location_001' as LocationId)!
    expect(dock.sceneCount).toBe(3)
    expect(dock.characterCount).toBe(1)
  })
})
