import { describe, expect, it } from 'vitest'
import {
  createMemoryEntityDictionary,
  createWorkspaceSession,
  seedFeatureFilm,
} from '../src/index.js'

describe('scene projection heading text', () => {
  it('derives the raw heading text of each scene', () => {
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
    const projection = session.getEpisodeProjection(dictionary, 'episode_001')
    expect(projection.scenes[0]?.headingText).toBe('内景. 旧货码头仓库 - 夜')
    expect(projection.scenes[1]?.headingText).toBe('外景. 茶馆后门 - 日')
    expect(projection.scenes[2]?.headingText).toBe('内景. 旧货码头仓库 - 黄昏')
  })
})
