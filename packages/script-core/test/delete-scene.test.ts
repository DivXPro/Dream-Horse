import { describe, expect, it } from 'vitest'
import {
  createWorkspaceSession,
  deleteScene,
  getSceneDeletionImpact,
  seedFeatureFilm,
} from '../src/index.js'
import type { ProductionRoll, ProductionShot, Shot } from '../src/index.js'

function shot(overrides: Partial<Shot> = {}): Shot {
  return {
    id: 'shot_001',
    episodeId: 'episode_001',
    sceneId: 'scene_002',
    order: 0,
    description: '一只花猫从门缝里探出头来。',
    createdAt: 0,
    ...overrides,
  }
}

function productionRoll(overrides: Partial<ProductionRoll> = {}): ProductionRoll {
  return {
    id: 'proll_001',
    episodeId: 'episode_001',
    sceneId: 'scene_002',
    order: 0,
    createdAt: 0,
    ...overrides,
  }
}

function productionShot(overrides: Partial<ProductionShot> = {}): ProductionShot {
  return {
    id: 'pshot_001',
    episodeId: 'episode_001',
    sceneId: 'scene_002',
    rollId: 'proll_001',
    order: 0,
    text: '花猫探头。',
    createdAt: 0,
    ...overrides,
  }
}

describe('delete scene', () => {
  it('deletes a scene with no shots immediately', () => {
    const session = createWorkspaceSession(seedFeatureFilm())

    const result = deleteScene(session, { sceneId: 'scene_002' })

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toEqual({ shots: 0, productionShots: 0, productionRolls: 0 })
    expect(session.getScene('scene_002')).toBeUndefined()
    expect(session.getEpisodeBlocks('episode_001')).toHaveLength(8)
    expect(session.getScene('scene_003')?.order).toBe(1)
  })

  it('requires explicit cascade confirmation when the scene has shots', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(shot())

    const impact = getSceneDeletionImpact(session, { sceneId: 'scene_002' })
    expect(impact.ok).toBe(true)
    if (impact.ok) {
      expect(impact.value).toEqual({ shots: 1, productionShots: 0, productionRolls: 0 })
    }

    const result = deleteScene(session, { sceneId: 'scene_002' })

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('INVALID_INPUT')
    expect(session.getScene('scene_002')).toBeDefined()
    expect(session.getShotsByScene('scene_002')).toHaveLength(1)
  })

  it('deletes storyboard shots, production shots and rolls with cascade', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(shot())
    session.upsertProductionRoll(productionRoll())
    session.upsertProductionShot(productionShot())

    const result = deleteScene(session, { sceneId: 'scene_002', cascadeShots: true })

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toEqual({ shots: 1, productionShots: 1, productionRolls: 1 })
    expect(session.getScene('scene_002')).toBeUndefined()
    expect(session.getShotsByScene('scene_002')).toEqual([])
    expect(session.getProductionShotsByScene('scene_002')).toEqual([])
    expect(session.getProductionRollsByScene('scene_002')).toEqual([])
    // Other scenes keep their data.
    expect(session.getScene('scene_001')).toBeDefined()
    expect(session.getScene('scene_003')).toBeDefined()
  })

  it('refuses to delete the last remaining scene', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    expect(deleteScene(session, { sceneId: 'scene_001' }).ok).toBe(true)
    expect(deleteScene(session, { sceneId: 'scene_002' }).ok).toBe(true)

    const result = deleteScene(session, { sceneId: 'scene_003' })

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('INVALID_INPUT')
    expect(session.getScene('scene_003')).toBeDefined()
  })

  it('rejects unknown scenes without committing', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const before = session.exportSnapshot()

    const impact = getSceneDeletionImpact(session, { sceneId: 'scene_missing' })
    const result = deleteScene(session, { sceneId: 'scene_missing' })

    expect(impact.ok).toBe(false)
    expect(result.ok).toBe(false)
    expect(session.exportSnapshot()).toEqual(before)
  })
})
