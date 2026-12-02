import { describe, expect, it } from 'vitest'
import { compileScreenplay, playScreenplay } from '../src/index.js'
import type { BlockId, EpisodeSnapshot, ScreenplayPlayback, ScreenplaySelection, ScriptNode } from '../src/index.js'
import { ferryEpisodes } from './fixtures/ferry-playtest.js'

const greet = { groupId: 'gate-choice', choiceId: 'greet', visit: 1 }
const pass = { groupId: 'gate-choice', choiceId: 'pass', visit: 1 }
const ask = { groupId: 'guard-choice', choiceId: 'ask', visit: 1 }
const watch = { groupId: 'warehouse-choice', choiceId: 'watch', visit: 1 }
const wait = { groupId: 'warehouse-choice', choiceId: 'wait', visit: 2 }
const board = { groupId: 'warehouse-choice', choiceId: 'board', visit: 2 }

function play(choices: ScreenplaySelection[] = [], draft = ferryEpisodes) {
  const compilation = compileScreenplay(draft)
  if (!compilation.ok) throw new Error(JSON.stringify(compilation.issues))
  return playScreenplay(compilation.program, choices)
}

function lines(run: ScreenplayPlayback) {
  return run.lines.map((line) => line.kind === 'text' ? line.block.text : line.text)
}

function choiceIds(run: ScreenplayPlayback) {
  if (run.stop.kind !== 'choice') throw new Error('Expected a choice')
  return run.stop.choices.map(({ source }) => source.blockId)
}

function draftBlock(draft: EpisodeSnapshot[], blockId: BlockId): ScriptNode {
  return draft.flatMap(({ blocks }) => blocks).find((block) => block.blockId === blockId)!
}

describe('screenplay text playtest', () => {
  it('keeps earlier lines, executes only the chosen nested body, and continues after a shared join', () => {
    const start = play()
    const nested = play([greet])
    const atWarehouse = play([greet, ask])
    const otherRoute = play([pass])

    expect(lines(start)).toEqual(['码头入口', '闸灯闪了两下。', '怎么通过闸门？'])
    expect(lines(nested)).toEqual([
      '码头入口', '闸灯闪了两下。', '怎么通过闸门？', '跟保安打招呼', '保安把烟按进烟灰缸。', '问保安什么？',
    ])
    expect(lines(atWarehouse)).toEqual([
      ...lines(nested), '问失踪的渡轮', '他抽出一张旧航线图。', '林萧穿过闸门。', '仓库', '仓库的门留着一道缝。', '在仓库做什么？',
    ])
    expect(lines(otherRoute)).toEqual([
      ...lines(start), '径直走过', '保安看了她一眼，把窗推上。', '林萧穿过闸门。', '仓库', '仓库的门留着一道缝。', '在仓库做什么？',
    ])
    expect(atWarehouse.stop).toMatchObject({ kind: 'choice', source: { episodeId: 'docks', blockId: 'warehouse-choice' } })
  })

  it('uses state from earlier scenes and allows the same repeatable choice on each loop', () => {
    expect(choiceIds(play([greet, ask]))).toEqual(['watch', 'wait'])
    const loop = play([greet, ask, watch, wait, { ...wait, visit: 3 }])
    expect(choiceIds(loop)).toEqual(['wait', 'board'])
    expect(loop.lines.filter(({ source }) => source.blockId === 'waiting')).toHaveLength(2)
    expect(loop.lines.filter(({ source }) => source.blockId === 'warehouse-choice')).toHaveLength(4)
    expect(loop.consumed).toBe(5)
    expect(lines(play([greet, ask, watch, wait, { ...wait, visit: 3 }, { ...board, visit: 4 }])).slice(-3))
      .toEqual(['渡轮码头', '船长把缆绳递给林萧。', '抵达对岸'])
  })

  it('runs the fallback when the final ordinary choice is used up', () => {
    expect(choiceIds(play([pass]))).toEqual(['watch'])
    const run = play([pass, watch])
    expect(run.stop).toEqual({ kind: 'end' })
    expect(run.consumed).toBe(2)
    expect(run.lines.at(-2)).toMatchObject({ kind: 'choice', automatic: true, source: { blockId: 'miss' } })
    expect(lines(run).at(-1)).toBe('错过渡轮')
  })

  it('replays a choice after an automatic visit to the same group unlocks it', () => {
    const ready = { type: 'choiceOption', blockId: 'ready', groupId: 'door', text: '推门', once: false, fallback: false, conditions: { unlocked: true }, effects: {} } as const
    const opening: EpisodeSnapshot[] = [{
      episodeId: 'opening',
      title: '码头仓库',
      blocks: [
        { type: 'choiceGroup', blockId: 'door', text: '仓库门' },
        ready,
        { type: 'interactiveEnd', blockId: 'entered', text: '仓库门开了。' },
        { type: 'choiceOption', blockId: 'unlock', groupId: 'door', text: '保安解锁', once: true, fallback: true, conditions: {}, effects: { unlocked: true } },
        { type: 'jump', blockId: 'return', target: { kind: 'block', id: 'door' }, text: '' },
        { type: 'choiceJoin', blockId: 'door-join', groupId: 'door', text: '' },
      ],
    }]
    const run = play([{ groupId: 'door', choiceId: 'ready', visit: 2 }], opening)
    expect(lines(run)).toEqual(['仓库门', '保安解锁', '仓库门', '推门', '仓库门开了。'])
    expect(run.consumed).toBe(1)
    expect(run.stop).toEqual({ kind: 'end' })

    const firstVisit = play([{ groupId: 'door', choiceId: 'ready', visit: 1 }], opening)
    expect(lines(firstVisit)).toEqual(['仓库门'])
    expect(firstVisit.consumed).toBe(0)
    expect(firstVisit.stop).toMatchObject({
      kind: 'choice', visit: 1, issue: { code: 'unavailableChoice', source: { blockId: 'ready' } },
    })

    const changed = structuredClone(opening)
    const unlock = draftBlock(changed, 'unlock')
    if (unlock.type !== 'choiceOption') throw new Error('Expected an option')
    unlock.once = false
    unlock.effects = {}
    const blocked = play([{ groupId: 'door', choiceId: 'ready', visit: 2 }], changed)
    expect(lines(blocked)).toEqual(['仓库门', '保安解锁', '仓库门'])
    expect(blocked.stop).toMatchObject({
      kind: 'choice', visit: 2, issue: { code: 'unavailableChoice', source: { blockId: 'ready' } },
    })
  })

  it('replays by stable ID after renaming and reordering choices and updates reached and future lines', () => {
    const edited = structuredClone(ferryEpisodes)
    const blocks = edited[0]!.blocks
    const greetStart = blocks.findIndex(({ blockId }) => blockId === 'greet')
    const passStart = blocks.findIndex(({ blockId }) => blockId === 'pass')
    const alternate = blocks.splice(passStart, 2)
    blocks.splice(greetStart, 0, ...alternate)
    draftBlock(edited, 'greet').text = '和保安聊聊'
    draftBlock(edited, 'gate-light').text = '红灯突然亮起。'
    draftBlock(edited, 'captain').text = '船长把船票交给林萧。'

    expect(choiceIds(play([], edited))).toEqual(['pass', 'greet'])
    const midRoute = play([greet, ask, watch], edited)
    expect(midRoute.consumed).toBe(3)
    expect(lines(midRoute)).toContain('红灯突然亮起。')
    expect(lines(midRoute)).toContain('和保安聊聊')
    expect(lines(midRoute)).not.toContain('船长把船票交给林萧。')
    expect(lines(play([greet, ask, watch, board], edited))).toContain('船长把船票交给林萧。')
  })

  it('stops at the first selected option that was deleted or became unavailable', () => {
    const edited = structuredClone(ferryEpisodes)
    edited[0]!.blocks = edited[0]!.blocks.filter(({ blockId }) => !['ask', 'guard-answer'].includes(blockId))
    const missing = play([greet, ask, watch], edited)
    expect(missing.consumed).toBe(1)
    expect(choiceIds(missing)).toEqual(['say-nothing'])
    expect(missing.stop).toMatchObject({ issue: { code: 'missingChoice', source: { blockId: 'guard-choice' } } })

    const conditional = structuredClone(ferryEpisodes)
    const choice = draftBlock(conditional, 'ask')
    if (choice.type !== 'choiceOption') throw new Error('Expected an option')
    choice.conditions = { allowAsking: true }
    const unavailable = play([greet, ask, watch], conditional)
    expect(unavailable.consumed).toBe(1)
    expect(unavailable.stop).toMatchObject({ issue: { code: 'unavailableChoice', source: { blockId: 'ask' } } })
    expect(play([greet, ask, watch]).consumed).toBe(3)
  })

  it('stops at a newly inserted prompt and reports a route that now ends early', () => {
    const edited = structuredClone(ferryEpisodes)
    edited[1]!.blocks.splice(1, 0,
      { type: 'choiceGroup', blockId: 'new-prompt', text: '要进去吗？' },
      { type: 'choiceOption', blockId: 'enter', groupId: 'new-prompt', text: '进仓库', once: false, fallback: false, conditions: {}, effects: {} },
      { type: 'choiceJoin', blockId: 'new-join', groupId: 'new-prompt', text: '' },
    )
    const interrupted = play([pass, watch], edited)
    expect(interrupted.consumed).toBe(1)
    expect(choiceIds(interrupted)).toEqual(['enter'])
    expect(interrupted.stop).toMatchObject({ issue: { code: 'changedChoiceGroup', source: { blockId: 'new-prompt' } } })

    edited[1]!.blocks.splice(1, 3, { type: 'interactiveEnd', blockId: 'closed', text: '仓库提前关闭' })
    const ended = play([pass, watch], edited)
    expect(ended.consumed).toBe(1)
    expect(lines(ended).at(-1)).toBe('仓库提前关闭')
    expect(ended.stop).toMatchObject({ kind: 'end', issue: { code: 'earlyEnd', source: { blockId: 'closed' } } })
  })

  it('returns to the choice before a broken jump and keeps other paths playable', () => {
    const edited = structuredClone(ferryEpisodes)
    edited[1]!.blocks = edited[1]!.blocks.filter(({ blockId }) => blockId !== 'pier-heading')
    const compilation = compileScreenplay(edited)
    expect(compilation).toMatchObject({
      ok: true,
      issues: [{ code: 'missingJumpTarget', source: { episodeId: 'docks', blockId: 'jump-pier' } }],
    })
    const interrupted = play([greet, ask, watch, board], edited)
    expect(interrupted.consumed).toBe(3)
    expect(choiceIds(interrupted)).toEqual(['wait', 'board'])
    expect(interrupted.stop).toMatchObject({ issue: { code: 'missingJumpTarget', source: { blockId: 'jump-pier' } } })
    expect(lines(interrupted).at(-1)).toBe('在仓库做什么？')
    expect(lines(play([pass, watch], edited)).at(-1)).toBe('错过渡轮')
  })

  it('diagnoses broken group boundaries and duplicate IDs across episodes', () => {
    const edited = structuredClone(ferryEpisodes)
    edited[0]!.blocks = edited[0]!.blocks.filter(({ blockId }) => blockId !== 'gate-join')
    edited[1]!.blocks.push({ type: 'action', blockId: 'gate-light', text: '重复块' })
    expect(compileScreenplay(edited)).toMatchObject({
      ok: false,
      issues: expect.arrayContaining([
        { code: 'invalidChoiceStructure', source: { episodeId: 'gate', blockId: 'gate-choice' } },
        { code: 'duplicateBlockId', source: { episodeId: 'docks', blockId: 'gate-light' } },
      ]),
    })
  })

  it('keeps linear text readable when legacy prose shares an ID', () => {
    const episodes: EpisodeSnapshot[] = [{
      episodeId: 'linear', title: '线性剧本',
      blocks: [
        { type: 'action', blockId: 'legacy', text: '第一盏灯亮了。' },
        { type: 'action', blockId: 'legacy', text: '第二盏灯也亮了。' },
      ],
    }]
    expect(compileScreenplay(episodes)).toMatchObject({
      ok: true,
      issues: [{ code: 'duplicateBlockId', source: { episodeId: 'linear', blockId: 'legacy' } }],
    })
    expect(lines(play([], episodes))).toEqual(['第一盏灯亮了。', '第二盏灯也亮了。'])

    episodes[0]!.blocks.unshift({ type: 'jump', blockId: 'jump', text: '', target: { kind: 'block', id: 'legacy' } })
    expect(play([], episodes).stop).toMatchObject({
      kind: 'error', issue: { code: 'missingJumpTarget', source: { blockId: 'jump' } },
    })
  })

  it('finishes a long automatic route as its one-time options are used up', () => {
    const groupId = 'gate'
    const draft: EpisodeSnapshot[] = [{
      episodeId: 'detour', title: '绕行',
      blocks: [
        { type: 'choiceGroup', blockId: groupId, text: '绕行' },
        ...['first', 'second', 'third'].flatMap((blockId): ScriptNode[] => [
          { type: 'choiceOption', blockId, groupId, text: blockId, once: true, fallback: true, conditions: {}, effects: {} },
          { type: 'jump', blockId: `${blockId}-jump`, target: { kind: 'block', id: 'passage-0' }, text: '' },
        ]),
        { type: 'choiceOption', blockId: 'finish', groupId, text: '离开', once: false, fallback: true, conditions: {}, effects: {} },
        { type: 'interactiveEnd', blockId: 'out', text: '雨停了。' },
        { type: 'choiceJoin', blockId: 'join', groupId, text: '' },
        ...Array.from({ length: 400 }, (_, index): ScriptNode => ({ type: 'action', blockId: `passage-${index}`, text: '' })),
        { type: 'jump', blockId: 'return', target: { kind: 'block', id: groupId }, text: '' },
      ],
    }]
    const run = play([], draft)
    expect(run.stop).toEqual({ kind: 'end' })
    expect(lines(run)).toEqual(['绕行', 'first', '绕行', 'second', '绕行', 'third', '绕行', '离开', '雨停了。'])
  })

  it('locates an automatic loop while allowing a long linear draft to finish', () => {
    const loop: EpisodeSnapshot[] = [{
      episodeId: 'loop', title: '回环',
      blocks: [
        { type: 'action', blockId: 'step', text: '脚步声响起。' },
        { type: 'jump', blockId: 'again', target: { kind: 'block', id: 'step' }, text: '' },
      ],
    }]
    const repeated = play([], loop)
    expect(repeated.stop).toMatchObject({
      kind: 'error', issue: { code: 'automaticLoop', source: { episodeId: 'loop', blockId: 'again' } },
    })
    expect(lines(repeated)).toEqual(['脚步声响起。', '脚步声响起。'])
    const linear: EpisodeSnapshot[] = [{
      episodeId: 'linear', title: '线性剧本',
      blocks: Array.from({ length: 2000 }, (_, index) => ({ type: 'action', blockId: `line-${index}`, text: '微风' })),
    }]
    const run = play([], linear)
    expect(run.stop).toEqual({ kind: 'end' })
    expect(run.lines).toHaveLength(2000)
  })
})
