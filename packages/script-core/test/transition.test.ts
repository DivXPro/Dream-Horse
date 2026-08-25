import { describe, expect, it } from 'vitest'
import {
  TRANSITION_KINDS,
  TransitionNodeSchema,
  createWorkspaceSession,
  renderTransitionText,
  seedFeatureFilm,
} from '../src/index.js'
import type { WorkspaceSnapshot } from '../src/index.js'

/** The fixture with a structured transition block appended. */
function seedWithTransition(): WorkspaceSnapshot {
  const snapshot = seedFeatureFilm()
  snapshot.episodes.episode_001!.blocks.push({
    type: 'transition',
    blockId: 'block_transition_001',
    kind: 'cut-to',
    text: '',
  })
  return snapshot
}

describe('transition kinds', () => {
  it('declares nine kinds in picker order, each with a description', () => {
    expect(TRANSITION_KINDS.map((item) => item.kind)).toEqual([
      'cut-to',
      'dissolve-to',
      'fade-in',
      'fade-out',
      'fade-to-black',
      'jump-cut',
      'wipe',
      'match-cut',
      'smash-cut',
    ])
    for (const item of TRANSITION_KINDS) {
      expect(item.desc.length).toBeGreaterThan(0)
    }
  })

  it('renders per format', () => {
    expect(renderTransitionText('cut-to', 'hollywood')).toBe('CUT TO:')
    expect(renderTransitionText('cut-to', 'asian')).toBe('切至')
    expect(renderTransitionText('fade-out', 'hollywood')).toBe('FADE OUT.')
    expect(renderTransitionText('fade-out', 'asian')).toBe('淡出')
  })

  it('defaults kind to null for legacy blocks without one', () => {
    const parsed = TransitionNodeSchema.parse({
      type: 'transition',
      blockId: 'block_legacy',
      text: 'CUT TO:',
    })
    expect(parsed.kind).toBeNull()
  })

  it('round-trips kind through export → seed → export', () => {
    const first = createWorkspaceSession(seedWithTransition())
    const exported = first.exportSnapshot()
    const transition = exported.episodes.episode_001!.blocks.find(
      (block) => block.type === 'transition',
    )!
    expect(transition).toMatchObject({
      type: 'transition',
      blockId: 'block_transition_001',
      kind: 'cut-to',
    })

    const restored = createWorkspaceSession(exported)
    const again = restored
      .exportSnapshot()
      .episodes.episode_001!.blocks.find((block) => block.type === 'transition')
    expect(again).toEqual(transition)
  })
})
