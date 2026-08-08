import { describe, expect, it } from 'vitest'
import {
  createMemoryEntityDictionary,
  createWorkspaceSession,
  getEpisodeProjection,
  moveBlock,
  seedFeatureFilm,
} from '../src/index.js'
import type { EntityDictionary } from '../src/index.js'

// Task 5 defines `seedFeatureFilmEntities`; until then the entity values mirror
// the fixture's `entities` block inline.
function featureFilmDictionary(): EntityDictionary {
  return createMemoryEntityDictionary({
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
}

describe('screenplay projections', () => {
  it('derives scene membership and counts from confirmed refs', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const dictionary = featureFilmDictionary()
    const projection = getEpisodeProjection(session, dictionary, 'episode_001')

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

    const dictionary = featureFilmDictionary()
    const episode = getEpisodeProjection(session, dictionary, 'episode_001')
    const scene1 = episode.scenes.find((s) => s.sceneId === 'scene_001')
    const scene2 = episode.scenes.find((s) => s.sceneId === 'scene_002')
    expect(scene1?.blockIds).not.toContain('block_004')
    expect(scene2?.blockIds).toContain('block_004')
  })

  it('warns about a missing location reference while keeping the scene editable', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    // The dictionary omits location_001, so scene_001's reference dangles.
    const dictionary = createMemoryEntityDictionary({
      locations: {
        location_002: { id: 'location_002', name: '茶馆后门', createdAt: 0 },
      },
      characters: {
        character_001: { id: 'character_001', name: '林萧', createdAt: 0 },
      },
      props: {
        prop_001: { id: 'prop_001', name: '怀表', createdAt: 0 },
      },
    })

    const episode = getEpisodeProjection(session, dictionary, 'episode_001')
    expect(episode.warnings).toContainEqual({
      code: 'MISSING_LOCATION',
      sceneId: 'scene_001',
      locationId: 'location_001',
    })
    const scene1 = episode.scenes.find((s) => s.sceneId === 'scene_001')
    expect(scene1?.locationName).toBeNull()
  })
})
