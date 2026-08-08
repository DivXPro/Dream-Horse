import { describe, expect, it } from 'vitest'
import { WorkspaceSnapshotSchema, createId, seedFeatureFilm } from '../src/index.js'

describe('screenplay schema', () => {
  it('creates prefix-scoped stable IDs', () => {
    expect(createId('scene')).toMatch(/^scene_[a-z0-9]{12}$/)
  })

  it('accepts a seeded screenplay without entity storage', () => {
    const snapshot = seedFeatureFilm()
    expect(WorkspaceSnapshotSchema.parse(snapshot)).toMatchObject({
      episodes: expect.any(Object),
    })
    expect('entities' in snapshot).toBe(false)
  })

  it('rejects a scene heading without a block ID and scene ID', () => {
    expect(() => WorkspaceSnapshotSchema.parse({ episodes: {} })).toThrow()
  })
})
