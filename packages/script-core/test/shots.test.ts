import { describe, expect, it } from 'vitest'
import {
  createId,
  createWorkspaceSession,
  exportWorkspaceSnapshot,
  seedFeatureFilm,
} from '../src/index.js'
import type { Shot, ShotId } from '../src/index.js'

const makeShot = (over: Partial<Shot> & Pick<Shot, 'id' | 'sceneId' | 'order'>): Shot => ({
  episodeId: 'episode_001',
  description: '',
  createdAt: 0,
  ...over,
})

describe('workspace shots', () => {
  it('round-trips shots through the snapshot', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(makeShot({ id: 'shot_a', sceneId: 'scene_001', order: 0, description: '开场' }))
    session.upsertShot(makeShot({ id: 'shot_b', sceneId: 'scene_001', order: 1 }))

    const snapshot = exportWorkspaceSnapshot(session)
    expect(Object.keys(snapshot.shots ?? {}).sort()).toEqual(['shot_a', 'shot_b'])

    // Re-seed from the exported snapshot: shots survive.
    const reloaded = createWorkspaceSession(snapshot)
    expect(reloaded.getShot('shot_a' as ShotId)?.description).toBe('开场')
  })

  it('getShotsByScene returns only that scene, sorted by order', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(makeShot({ id: 'shot_1', sceneId: 'scene_001', order: 1 }))
    session.upsertShot(makeShot({ id: 'shot_2', sceneId: 'scene_001', order: 0 }))
    session.upsertShot(makeShot({ id: 'shot_3', sceneId: 'scene_002', order: 0 }))
    const shots = session.getShotsByScene('scene_001')
    expect(shots.map((s) => s.id)).toEqual(['shot_2', 'shot_1'])
  })

  it('deleteShot removes it', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(makeShot({ id: 'shot_a', sceneId: 'scene_001', order: 0 }))
    session.deleteShot('shot_a' as ShotId)
    expect(session.getShot('shot_a' as ShotId)).toBeUndefined()
  })

  it('moveShot swaps order with the neighbor in the same scene', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(makeShot({ id: 'shot_a', sceneId: 'scene_001', order: 0 }))
    session.upsertShot(makeShot({ id: 'shot_b', sceneId: 'scene_001', order: 1 }))
    session.upsertShot(makeShot({ id: 'shot_c', sceneId: 'scene_001', order: 2 }))

    session.moveShot('shot_b' as ShotId, 'up')
    expect(session.getShotsByScene('scene_001').map((s) => s.id)).toEqual([
      'shot_b',
      'shot_a',
      'shot_c',
    ])

    session.moveShot('shot_b' as ShotId, 'down')
    expect(session.getShotsByScene('scene_001').map((s) => s.id)).toEqual([
      'shot_a',
      'shot_b',
      'shot_c',
    ])
  })

  it('moveShot is a no-op at the boundaries and never crosses scenes', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(makeShot({ id: 'shot_a', sceneId: 'scene_001', order: 0 }))
    session.upsertShot(makeShot({ id: 'shot_x', sceneId: 'scene_002', order: 0 }))
    session.moveShot('shot_a' as ShotId, 'up')
    expect(session.getShotsByScene('scene_001').map((s) => s.id)).toEqual(['shot_a'])
    expect(session.getShot('shot_x' as ShotId)?.order).toBe(0)
  })

  it('recompacts sibling orders after delete so new shots can move', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(makeShot({ id: 'shot_a', sceneId: 'scene_001', order: 0 }))
    session.upsertShot(makeShot({ id: 'shot_b', sceneId: 'scene_001', order: 1 }))
    session.upsertShot(makeShot({ id: 'shot_c', sceneId: 'scene_001', order: 2 }))

    session.deleteShot('shot_b' as ShotId)
    expect(session.getShotsByScene('scene_001').map((s) => ({ id: s.id, order: s.order }))).toEqual([
      { id: 'shot_a', order: 0 },
      { id: 'shot_c', order: 1 },
    ])

    session.upsertShot(makeShot({ id: 'shot_d', sceneId: 'scene_001', order: 2 }))
    session.moveShot('shot_d' as ShotId, 'up')
    expect(session.getShotsByScene('scene_001').map((s) => s.id)).toEqual(['shot_a', 'shot_d', 'shot_c'])
  })

  it('a shot id is created via createId for new shots', () => {
    expect(createId('shot')).toMatch(/^shot_[a-z0-9]{12}$/)
  })
})
