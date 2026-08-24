import { describe, expect, it } from 'vitest'
import {
  CharacterSchema,
  LocationSchema,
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
