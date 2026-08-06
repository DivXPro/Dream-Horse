import { describe, expect, it } from 'vitest'
import { WorkspaceSnapshotSchema, createId, seedFeatureFilm } from '../src/index.js'

describe('screenplay schema', () => {
  it('creates prefix-scoped stable IDs', () => {
    expect(createId('scene')).toMatch(/^scene_[a-z0-9]{12}$/)
  })

  it('accepts a seeded screenplay with referenced entities', () => {
    expect(WorkspaceSnapshotSchema.parse(seedFeatureFilm())).toMatchObject({
      episodes: expect.any(Object),
      entities: { characters: expect.any(Object), locations: expect.any(Object), props: expect.any(Object) },
    })
  })

  it('rejects a scene heading without a block ID and scene ID', () => {
    expect(() => WorkspaceSnapshotSchema.parse({ episodes: {} })).toThrow()
  })
})
