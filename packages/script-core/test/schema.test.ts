import { describe, expect, it } from 'vitest'
import {
  CharacterSchema,
  LocationSchema,
  ShotSchema,
  WorkspaceSnapshotSchema,
  createId,
  seedFeatureFilm,
} from '../src/index.js'

describe('script schema', () => {
  it('creates prefix-scoped stable IDs', () => {
    expect(createId('scene')).toMatch(/^scene_[a-z0-9]{12}$/)
  })

  it('accepts a seeded script without entity storage', () => {
    const snapshot = seedFeatureFilm()
    expect(WorkspaceSnapshotSchema.parse(snapshot)).toMatchObject({
      episodes: expect.any(Object),
    })
    expect('entities' in snapshot).toBe(false)
  })

  it('rejects a scene heading without a block ID and scene ID', () => {
    expect(() => WorkspaceSnapshotSchema.parse({ episodes: {} })).toThrow()
  })

  it('character requires color and accepts avatarAssetId', () => {
    expect(CharacterSchema.safeParse({ id: 'c1', name: '甲', createdAt: 0 }).success).toBe(false)
    const ok = CharacterSchema.safeParse({ id: 'c1', name: '甲', color: 'amber', avatarAssetId: 'asset_1', createdAt: 0 })
    expect(ok.success).toBe(true)
  })

  it('location accepts imageAssetId and groupName, rejects groupId', () => {
    const ok = LocationSchema.safeParse({ id: 'l1', name: '码头', imageAssetId: 'a1', groupName: '码头区', createdAt: 0 })
    expect(ok.success).toBe(true)
    expect(LocationSchema.safeParse({ id: 'l1', name: '码头', groupId: 'g1', createdAt: 0 }).success).toBe(false)
  })
})

describe('shot schema', () => {
  it('parses a full shot and a minimal shot', () => {
    const full = ShotSchema.parse({
      id: 'shot_000000000001',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      order: 0,
      framing: '中近景 (MCU)',
      angle: '平视',
      movement: '固定',
      lens: '50mm',
      durationMs: 4000,
      description: '50mm 固定中近景。',
      assetId: 'asset_x',
      createdAt: 0,
    })
    expect(full.framing).toBe('中近景 (MCU)')
    const minimal = ShotSchema.parse({
      id: 'shot_000000000002',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      order: 1,
      description: '',
      createdAt: 0,
    })
    expect(minimal.assetId).toBeUndefined()
  })

  it('shot schema accepts optional character mentions', () => {
    const shot = ShotSchema.parse({
      id: 'shot_1',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      order: 0,
      description: '雨水顺着铁皮屋顶滴落',
      mentions: [{ characterId: 'character_001', index: 2 }],
      createdAt: 0,
    })
    expect(shot.mentions).toEqual([{ characterId: 'character_001', index: 2 }])

    const minimal = ShotSchema.parse({
      id: 'shot_2',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      order: 1,
      description: '',
      createdAt: 0,
    })
    expect(minimal.mentions).toBeUndefined()
  })

  it('workspace snapshot parses with and without shots (backward compat)', () => {
    const bare = WorkspaceSnapshotSchema.parse(seedFeatureFilm())
    expect(bare.shots).toBeUndefined()
    const withShots = WorkspaceSnapshotSchema.parse({
      ...seedFeatureFilm(),
      shots: {
        shot_1: {
          id: 'shot_1',
          episodeId: 'episode_001',
          sceneId: 'scene_001',
          order: 0,
          description: '',
          createdAt: 0,
        },
      },
    })
    expect(Object.keys(withShots.shots ?? {})).toEqual(['shot_1'])
  })
})
