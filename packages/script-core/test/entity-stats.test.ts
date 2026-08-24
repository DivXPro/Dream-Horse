import { describe, expect, it } from 'vitest'
import {
  computeEntityStats,
  createWorkspaceSession,
  seedFeatureFilm,
} from '../src/index.js'
import type { WorkspaceSnapshot } from '../src/index.js'

describe('computeEntityStats', () => {
  it('computes character scene counts and line counts from the feature-film fixture', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const stats = computeEntityStats(session, 'episode_001')

    const linxiao = stats.characters.get('character_001')
    expect(linxiao?.sceneCount).toBe(2)
    expect(linxiao?.lineCount).toBe(2)
    expect(linxiao?.scenes).toEqual([
      { sceneId: 'scene_001', order: 0, headingText: '内景. 旧货码头 - 夜' },
      { sceneId: 'scene_003', order: 2, headingText: '内景. 旧货码头 - 黄昏' },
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
      { sceneId: 'scene_001', order: 0, headingText: '内景. 旧货码头 - 夜' },
      { sceneId: 'scene_003', order: 2, headingText: '内景. 旧货码头 - 黄昏' },
    ])

    const teahouse = stats.locations.get('location_002')
    expect(teahouse?.sceneCount).toBe(1)
    expect(teahouse?.characterCount).toBe(0)
    expect(teahouse?.scenes).toEqual([
      { sceneId: 'scene_002', order: 1, headingText: '外景. 茶馆后门 - 日' },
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
      { sceneId: 'scene_x', order: 0, headingText: '内景. 未知地点 - 日' },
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
