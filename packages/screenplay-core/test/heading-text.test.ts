import { describe, expect, it } from 'vitest'
import { createWorkspaceSession, seedFeatureFilm } from '../src/index.js'

describe('scene projection heading text', () => {
  it('derives the raw heading text of each scene', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const projection = session.getEpisodeProjection('episode_001')
    expect(projection.scenes[0]?.headingText).toBe('内景. 旧货码头仓库 - 夜')
    expect(projection.scenes[1]?.headingText).toBe('外景. 茶馆后门 - 日')
    expect(projection.scenes[2]?.headingText).toBe('内景. 旧货码头仓库 - 黄昏')
  })
})
