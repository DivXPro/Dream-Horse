import { describe, expect, it } from 'vitest'
import {
  DramaSnapshotSchema,
  createDramaSession,
  deleteBlock,
  indexChoiceGroups,
  moveBlock,
} from '../src/index.js'
import type { DramaSnapshot } from '../src/index.js'

const screenplay: DramaSnapshot = {
  dramaId: 'ferry',
  episodes: {
    gate: {
      episodeId: 'gate',
      title: '码头',
      blocks: [
        { type: 'sceneHeading', blockId: 'gate-heading', sceneId: 'entry', intExt: 'EXT', setId: null, timeOfDay: '夜', omitted: false, text: '码头入口' },
        { type: 'choiceGroup', blockId: 'gate-choice', text: '怎么通过闸门？' },
        { type: 'choiceOption', blockId: 'greet', groupId: 'gate-choice', text: '打招呼', once: true, fallback: false, conditions: { alarm: false }, effects: { witness: true, alarm: false } },
        { type: 'action', blockId: 'guard', text: '保安掐灭烟。' },
        { type: 'choiceGroup', blockId: 'followup', text: '要问什么？' },
        { type: 'choiceOption', blockId: 'ask', groupId: 'followup', text: '问渡轮', once: false, fallback: false, conditions: {}, effects: {} },
        { type: 'jump', blockId: 'go-to-pier', target: { kind: 'scene', id: 'pier-scene' }, text: '' },
        { type: 'choiceJoin', blockId: 'followup-join', groupId: 'followup', text: '' },
        { type: 'choiceOption', blockId: 'pass', groupId: 'gate-choice', text: '走过去', once: false, fallback: true, conditions: {}, effects: {} },
        { type: 'jump', blockId: 'try-again', target: { kind: 'block', id: 'gate-choice' }, text: '' },
        { type: 'choiceJoin', blockId: 'gate-join', groupId: 'gate-choice', text: '' },
        { type: 'dialogue', blockId: 'common', text: '渡轮还在。' },
      ],
    },
    pier: {
      episodeId: 'pier',
      title: '渡轮',
      blocks: [
        { type: 'sceneHeading', blockId: 'pier-heading', sceneId: 'pier-scene', intExt: 'EXT', setId: null, timeOfDay: '夜', omitted: false, text: '渡轮码头' },
        { type: 'interactiveEnd', blockId: 'arrival', text: '抵达对岸' },
      ],
    },
  },
}

describe('interactive screenplay blocks', () => {
  it('allows an empty choice during editing and still flags it by default', () => {
    const rows = [
      { type: 'choiceGroup', blockId: 'draft' },
      { type: 'choiceJoin', blockId: 'join', groupId: 'draft' },
    ]
    expect(indexChoiceGroups(rows).invalid).toEqual(new Set([0]))
    expect(indexChoiceGroups(rows, { allowEmptyGroups: true }).invalid.size).toBe(0)
    expect(indexChoiceGroups([
      rows[0]!,
      { type: 'action', blockId: 'unassigned' },
      rows[1]!,
    ], { allowEmptyGroups: true }).invalid).toEqual(new Set([0]))
  })

  it('round-trips nested branches, rules, and references through snapshots and Loro updates', () => {
    const parsed = DramaSnapshotSchema.parse(screenplay)
    const session = createDramaSession(parsed)
    const replica = createDramaSession(undefined)
    replica.importUpdate(session.exportUpdate())

    expect(session.exportSnapshot().episodes).toEqual(screenplay.episodes)
    expect(replica.exportSnapshot().episodes).toEqual(screenplay.episodes)
    expect(createDramaSession(session.exportSnapshot()).getEpisodeBlocks('gate')).toEqual(
      screenplay.episodes.gate!.blocks,
    )
  })

  it('protects choice boundaries from commands that edit a single screenplay block', () => {
    const session = createDramaSession(screenplay)

    expect(deleteBlock(session, 'greet')).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(moveBlock(session, {
      blockId: 'gate-join', fromSceneId: 'entry', toSceneId: 'entry', afterBlockId: 'guard',
    })).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(session.getEpisodeBlocks('gate')).toEqual(screenplay.episodes.gate!.blocks)
  })
})
