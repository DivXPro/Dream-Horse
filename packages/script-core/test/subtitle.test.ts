import { describe, expect, it } from 'vitest'
import { createDramaSession, seedFeatureFilm } from '../src/index.js'
import type { DramaSnapshot } from '../src/index.js'

/** The fixture with a subtitle block (carrying a mention) appended. */
function seedWithSubtitle(): DramaSnapshot {
  const snapshot = seedFeatureFilm()
  snapshot.episodes.episode_001!.blocks.push({
    type: 'subtitle',
    blockId: 'block_subtitle_001',
    text: '三年后，@林萧 回到旧货码头。',
    mentions: [{ characterId: 'character_001', index: 4 }],
  })
  return snapshot
}

describe('subtitle blocks in snapshots', () => {
  it('round-trips text and mentions through export → seed → export', () => {
    const first = createDramaSession(seedWithSubtitle())
    const exported = first.exportSnapshot()
    const subtitle = exported.episodes.episode_001!.blocks.find(
      (block) => block.type === 'subtitle',
    )!
    expect(subtitle).toMatchObject({
      type: 'subtitle',
      blockId: 'block_subtitle_001',
      text: '三年后，@林萧 回到旧货码头。',
      mentions: [{ characterId: 'character_001', index: 4 }],
    })

    const restored = createDramaSession(exported)
    const again = restored
      .exportSnapshot()
      .episodes.episode_001!.blocks.find((block) => block.type === 'subtitle')
    expect(again).toEqual(subtitle)
  })
})
