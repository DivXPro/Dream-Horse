import { describe, expect, it } from 'vitest'
import { createDramaSession, seedFeatureFilm } from '../src/index.js'
import type { ActionNodeSchema, DramaSnapshot } from '../src/index.js'
import type { z } from 'zod'

type ActionNode = z.infer<typeof ActionNodeSchema>

/** The fixture with a character mention inserted mid-text into block_002. */
function seedWithMention(): DramaSnapshot {
  const snapshot = seedFeatureFilm()
  const action = snapshot.episodes.episode_001!.blocks.find(
    (block) => block.type === 'action',
  ) as ActionNode
  // 「雨水|<mention>|顺着…」— the atom splits the text into two runs.
  action.mentions = [{ characterId: 'character_001', index: 2 }]
  return snapshot
}

describe('inline character mentions in snapshots', () => {
  it('round-trips a character and a prop mention on the same action', () => {
    const snapshot = seedFeatureFilm()
    const action = snapshot.episodes.episode_001!.blocks.find(
      (block) => block.type === 'action',
    ) as ActionNode
    // 「雨水|<prop>|<character>|顺着…」— two atoms split the text into
    // three runs; the prop carries a name snapshot for invalid-reference
    // fallback.
    action.mentions = [
      { characterId: 'character_001', index: 2 },
      { propId: 'prop_1', name: '旧怀表', index: 4 },
    ]

    const first = createDramaSession(snapshot)
    const exported = first.exportSnapshot()
    const exportedAction = exported.episodes.episode_001!.blocks.find(
      (block) => block.type === 'action',
    ) as ActionNode

    expect(exportedAction.text).toBe('雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。')
    expect(exportedAction.mentions).toEqual([
      { characterId: 'character_001', index: 2 },
      { propId: 'prop_1', name: '旧怀表', index: 4 },
    ])

    const restored = createDramaSession(exported)
    const again = restored.exportSnapshot().episodes.episode_001!.blocks.find(
      (block) => block.type === 'action',
    ) as ActionNode
    expect(again).toEqual(exportedAction)
  })

  it('round-trips a mid-text mention through export → seed → export', () => {
    const first = createDramaSession(seedWithMention())
    const exported = first.exportSnapshot()
    const action = exported.episodes.episode_001!.blocks.find(
      (block) => block.type === 'action',
    ) as ActionNode

    // The full plain text survives (both runs around the atom), and the
    // mention keeps its id + offset.
    expect(action.text).toBe('雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。')
    expect(action.mentions).toEqual([{ characterId: 'character_001', index: 2 }])

    // A session seeded from the exported snapshot decodes the same content.
    const restored = createDramaSession(exported)
    const again = restored.exportSnapshot().episodes.episode_001!.blocks.find(
      (block) => block.type === 'action',
    ) as ActionNode
    expect(again).toEqual(action)
  })

  it('keeps blocks without mentions free of the field', () => {
    const session = createDramaSession(seedFeatureFilm())
    const action = session
      .exportSnapshot()
      .episodes.episode_001!.blocks.find((block) => block.type === 'action')!
    expect('mentions' in action).toBe(false)
  })
})
