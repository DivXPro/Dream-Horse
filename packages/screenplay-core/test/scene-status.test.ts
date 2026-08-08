import { describe, expect, it } from 'vitest'
import {
  createMemoryEntityDictionary,
  createWorkspaceSession,
  seedFeatureFilm,
  setSceneStatus,
} from '../src/index.js'

describe('scene status', () => {
  it('marks a scene omitted and reflects it in the projection', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary({
      locations: {
        location_001: { id: 'location_001', name: '旧货码头', createdAt: 0 },
        location_002: { id: 'location_002', name: '茶馆后门', createdAt: 0 },
      },
      characters: {
        character_001: { id: 'character_001', name: '林萧', createdAt: 0 },
      },
      props: {
        prop_001: { id: 'prop_001', name: '怀表', createdAt: 0 },
      },
    })
    const result = setSceneStatus(session, { sceneId: 'scene_002', status: 'omitted' })

    expect(result.ok).toBe(true)
    const scene = session.getSceneProjection(dictionary, 'scene_002')
    expect(scene?.status).toBe('omitted')
    expect(session.getScene('scene_002')?.status).toBe('omitted')
  })

  it('rejects an unknown scene without committing', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const before = session.exportSnapshot()
    const result = setSceneStatus(session, { sceneId: 'scene_missing', status: 'omitted' })
    expect(result.ok).toBe(false)
    expect(session.exportSnapshot()).toEqual(before)
  })
})
