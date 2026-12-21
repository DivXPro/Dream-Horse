import { describe, expect, it } from 'vitest'
import {
  createMemoryEntityDictionary,
  createDramaSession,
  DramaSnapshotSchema,
  seedFeatureFilm,
  seedFeatureFilmEntities,
  setSceneOmitted,
} from '../src/index.js'

describe('scene omitted marker', () => {
  it('marks a scene omitted and reflects it in the projection', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const result = setSceneOmitted(session, { sceneId: 'scene_002', omitted: true })

    expect(result.ok).toBe(true)
    const scene = session.getSceneProjection(dictionary, 'scene_002')
    expect(scene?.omitted).toBe(true)
    expect(session.getScene('scene_002')?.omitted).toBe(true)
  })

  it('rejects an unknown scene without committing', () => {
    const session = createDramaSession(seedFeatureFilm())
    const before = session.exportSnapshot()
    const result = setSceneOmitted(session, { sceneId: 'scene_missing', omitted: true })
    expect(result.ok).toBe(false)
    expect(session.exportSnapshot()).toEqual(before)
  })

  it('reads legacy status="omitted" snapshots and clears the legacy field on write', () => {
    const snapshot = seedFeatureFilm()
    const heading = snapshot.episodes.episode_001!.blocks[0] as unknown as Record<string, unknown>
    delete heading.omitted
    heading.status = 'omitted'
    const session = createDramaSession(DramaSnapshotSchema.parse(snapshot))

    expect(session.getScene('scene_001')?.omitted).toBe(true)
    expect(setSceneOmitted(session, { sceneId: 'scene_001', omitted: false }).ok).toBe(true)
    expect(session.getScene('scene_001')?.omitted).toBe(false)
  })
})
