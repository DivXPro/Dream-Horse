import { describe, expect, it } from 'vitest'
import { createWorkspaceSession, seedFeatureFilm } from '../src/index.js'
import type { ActionNodeSchema, WorkspaceSnapshot } from '../src/index.js'
import type { z } from 'zod'

type ActionNode = z.infer<typeof ActionNodeSchema>

/** The fixture with a character mention inserted mid-text into block_002. */
function seedWithMention(): WorkspaceSnapshot {
  const snapshot = seedFeatureFilm()
  const action = snapshot.episodes.episode_001!.blocks.find(
    (block) => block.type === 'action',
  ) as ActionNode
  // 「雨水|<mention>|顺着…」— the atom splits the text into two runs.
  action.mentions = [{ characterId: 'character_001', index: 2 }]
  return snapshot
}

describe('inline character mentions in snapshots', () => {
  it('round-trips a mid-text mention through export → seed → export', () => {
    const first = createWorkspaceSession(seedWithMention())
    const exported = first.exportSnapshot()
    const action = exported.episodes.episode_001!.blocks.find(
      (block) => block.type === 'action',
    ) as ActionNode

    // The full plain text survives (both runs around the atom), and the
    // mention keeps its id + offset.
    expect(action.text).toBe('雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。')
    expect(action.mentions).toEqual([{ characterId: 'character_001', index: 2 }])

    // A session seeded from the exported snapshot decodes the same content.
    const restored = createWorkspaceSession(exported)
    const again = restored.exportSnapshot().episodes.episode_001!.blocks.find(
      (block) => block.type === 'action',
    ) as ActionNode
    expect(again).toEqual(action)
  })

  it('keeps blocks without mentions free of the field', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const action = session
      .exportSnapshot()
      .episodes.episode_001!.blocks.find((block) => block.type === 'action')!
    expect('mentions' in action).toBe(false)
  })
})
