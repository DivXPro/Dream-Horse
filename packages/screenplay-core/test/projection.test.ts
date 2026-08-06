import { describe, expect, it } from 'vitest'
import {
  createWorkspaceSession,
  moveBlock,
  seedFeatureFilm,
} from '../src/index.js'

describe('screenplay projections', () => {
  it('derives scene membership and counts from confirmed refs', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const projection = session.getEpisodeProjection('episode_001')

    expect(projection.scenes).toHaveLength(3)
    expect(projection.stats).toEqual({ scenes: 3, characters: 1, locations: 2, props: 1, blocks: 10 })
  })

  it('changes display format without mutating semantic nodes or IDs', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const before = session.exportSnapshot()
    session.setPreferredFormat('asian')
    expect(session.exportSnapshot().episodes).toEqual(before.episodes)
  })

  it('updates scene block membership when a dialogue moves between scenes', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const result = moveBlock(session, {
      blockId: 'block_004',
      fromSceneId: 'scene_001',
      toSceneId: 'scene_002',
    })
    expect(result.ok).toBe(true)

    const episode = session.getEpisodeProjection('episode_001')
    const scene1 = episode.scenes.find((s) => s.sceneId === 'scene_001')
    const scene2 = episode.scenes.find((s) => s.sceneId === 'scene_002')
    expect(scene1?.blockIds).not.toContain('block_004')
    expect(scene2?.blockIds).toContain('block_004')
  })

  it('warns about a missing location reference while keeping the scene editable', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.transaction(() => {
      session.removeEntity('locations', 'location_001')
    }, 'test:remove-location')

    const episode = session.getEpisodeProjection('episode_001')
    expect(episode.warnings).toContainEqual({
      code: 'MISSING_LOCATION',
      sceneId: 'scene_001',
      locationId: 'location_001',
    })
  })
})
