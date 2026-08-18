import { describe, expect, it } from 'vitest'
import {
  createMemoryEntityDictionary,
  createWorkspaceSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
  setSceneStatus,
} from '../src/index.js'

describe('scene status', () => {
  it('marks a scene omitted and reflects it in the projection', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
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
