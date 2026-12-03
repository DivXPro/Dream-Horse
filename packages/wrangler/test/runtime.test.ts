import { describe, expect, it } from 'vitest'
import { createFilmPlayer, validateFilmRelease } from '../src/index.js'
import type { FilmEdge, FilmManifestV1, FilmNode, FilmPlayer, FilmRule } from '../src/index.js'

const ref = (nodeId: string, flowId = 'lobby') => ({ flowId, nodeId })
const node = (id: string, fields: Partial<FilmNode> = {}): FilmNode => ({ id, name: id, ...fields })
const edge = (id: string, from: string, to: string, fields: Partial<FilmEdge> = {}): FilmEdge =>
  ({ id, from: ref(from), to: ref(to), kind: 'continue', label: id, order: 0, ...fields })
const manifest = (nodes: FilmNode[], edges: FilmEdge[] = []): FilmManifestV1 => ({
  schemaVersion: 1,
  entry: ref(nodes[0]!.id),
  variables: [{ id: 'hasKey', name: 'Has key', type: 'boolean', initial: false }],
  flows: [{ id: 'lobby', name: 'Lobby', nodes, edges, variables: [] }],
})
const hasKey = { mode: 'all', checks: [{ variableId: 'hasKey', operator: 'eq', value: true }] } satisfies FilmRule
const getKey = { variableId: 'hasKey', operation: 'set', value: true } as const
const choose = (player: FilmPlayer, edgeId: string) => player.choose(edgeId, player.view().visitToken!)
const choices = (player: FilmPlayer) => player.view().options.map(({ id }) => id)

const pin = {
  kind: 'unlock', id: 'safe', label: 'Safe', openAtMs: 100, closeAtMs: 500,
  digits: 4, maxAttempts: 2, answerHash: 'sha256:5335c1c78b99ea77b73cc03f735adc472835dc47c10e553d20f6e7ba338c0da3',
  successEffects: [getKey],
} as const

function challengeFilm(challenge: NonNullable<FilmNode['challenge']>) {
  return manifest([
    node('intro', { media: { kind: 'video', ref: 'clip' }, challenge }),
    node('opened', { ending: 'Opened' }),
    node('left', { ending: 'Left' }),
  ], [
    edge('opened', 'intro', 'opened', { rule: hasKey }),
    edge('default', 'intro', 'left'),
  ])
}

describe('interactive challenges', () => {
  it('checks PIN length and time, preserves attempts on reload and uses success only at the end', () => {
    const film = challengeFilm({ ...pin, successEffects: [...pin.successEffects] })
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    const open = { type: 'open', challengeId: 'safe' } as const
    expect(player.dispatch(open, ticket, 500)).toEqual({ accepted: false, reason: 'window-closed' })
    expect(player.dispatch(open, ticket, 150)).toEqual({ accepted: true })
    const submit = (value: string) => player.dispatch({ type: 'submit', challengeId: 'safe', value }, ticket, 150)
    expect(submit('420')).toEqual({ accepted: false, reason: 'invalid-input' })
    expect(submit('0000')).toMatchObject({ accepted: true, outcome: { kind: 'unlock', status: 'incorrect', attemptsRemaining: 1 } })
    expect(player.completeMedia(ticket)).toBe(false)
    const saved = JSON.stringify(player.checkpoint())
    expect(saved).not.toContain('0000')
    const restored = createFilmPlayer(film, { checkpoint: JSON.parse(saved) })
    expect(restored.view().challenge).toMatchObject({ open: true, attemptsRemaining: 1 })
    expect(restored.dispatch(open, ticket, 150)).toEqual({ accepted: false, reason: 'stale-media' })
    const restoredTicket = restored.view().pendingMedia!
    expect(restored.dispatch({ type: 'submit', challengeId: 'safe', value: '0420' }, restoredTicket, 150))
      .toMatchObject({ accepted: true, outcome: { kind: 'unlock', status: 'unlocked', attemptsRemaining: 0 } })
    expect(restored.view()).toMatchObject({ current: ref('intro'), globalValues: { hasKey: true } })
    restored.dispatch({ type: 'close', challengeId: 'safe' }, restoredTicket, 150)
    expect(restored.completeMedia(restoredTicket)).toBe(true)
    expect(restored.view().ending).toBe('Opened')
  })

  it('keeps a lockout after closing or reloading and applies failure effects once per valid attempt', () => {
    const film = challengeFilm({
      ...pin, successEffects: [getKey],
      failureEffects: [{ variableId: 'attempts', operation: 'add', value: 1 }],
    })
    film.variables.push({ id: 'attempts', name: 'Attempts', type: 'integer', initial: 0 })
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    player.dispatch({ type: 'open', challengeId: 'safe' }, ticket, 100)
    const wrong = { type: 'submit', challengeId: 'safe', value: '0000' } as const
    player.dispatch(wrong, ticket, 100)
    expect(player.dispatch(wrong, ticket, 100))
      .toMatchObject({ accepted: true, outcome: { kind: 'unlock', status: 'locked', attemptsRemaining: 0 } })
    const restored = createFilmPlayer(film, { checkpoint: player.checkpoint() })
    const next = restored.view().pendingMedia!
    expect(restored.dispatch({ ...wrong, value: '0420' }, next, 100))
      .toEqual({ accepted: false, reason: 'challenge-complete' })
    restored.dispatch({ type: 'close', challengeId: 'safe' }, next, 100)
    expect(restored.view().globalValues).toEqual({ attempts: 2, hasKey: false })
    expect(restored.view().challenge).toBeUndefined()
    expect(restored.completeMedia(next)).toBe(true)
    expect(restored.view().ending).toBe('Left')
  })

  it('restores the RNG and pity counter and prevents a second draw on the same visit', () => {
    const film = challengeFilm({
      kind: 'draw', id: 'cards', label: 'Cards', openAtMs: 0,
      outcomes: [{ id: 'blank', label: 'Blank', weight: 100 }, { id: 'key', label: 'Key', weight: 0, effects: [getKey] }],
      pity: { variableId: 'misses', afterMisses: 1, outcomeId: 'key' },
    })
    film.variables.push({ id: 'misses', name: 'Misses', type: 'integer', initial: 0 })
    film.flows[0]!.edges[1]!.to = ref('intro')
    const player = createFilmPlayer(film, { seed: 123 })
    const open = { type: 'open', challengeId: 'cards' } as const
    const draw = { type: 'draw', challengeId: 'cards' } as const
    let ticket = player.view().pendingMedia!
    player.dispatch(open, ticket, 200)
    const saved = player.checkpoint()
    const first = player.dispatch(draw, ticket, 200)
    expect(first).toMatchObject({ accepted: true, outcome: { kind: 'draw', outcomeId: 'blank' } })
    const restored = createFilmPlayer(film, { checkpoint: saved })
    expect(restored.dispatch(draw, restored.view().pendingMedia!, 200)).toEqual(first)
    expect(player.dispatch(draw, ticket, 200)).toEqual({ accepted: false, reason: 'challenge-complete' })
    player.dispatch({ type: 'close', challengeId: 'cards' }, ticket, 200)
    player.completeMedia(ticket)
    const resumed = createFilmPlayer(film, { checkpoint: player.checkpoint() })
    ticket = resumed.view().pendingMedia!
    resumed.dispatch(open, ticket, 200)
    expect(resumed.dispatch(draw, ticket, 200))
      .toMatchObject({ accepted: true, outcome: { kind: 'draw', outcomeId: 'key' } })
    expect(resumed.view().globalValues).toEqual({ hasKey: true, misses: 0 })
  })

  it('validates challenge exits and rejects checkpoints from a changed manifest', () => {
    const film = challengeFilm({ ...pin, successEffects: [getKey] })
    expect(validateFilmRelease(film)).toEqual([])
    const saved = createFilmPlayer(film, { seed: 0 }).checkpoint()
    film.flows[0]!.edges.pop()
    expect(validateFilmRelease(film)).toContainEqual({
      code: 'invalidFallbackCount', path: ['flows', 0, 'nodes', 0, 'challenge'],
    })
    expect(() => createFilmPlayer(film, { checkpoint: saved })).toThrow(/checkpoint.*manifest/i)
  })

  it('continues the weighted random sequence after restoring a checkpoint', () => {
    const film = challengeFilm({
      kind: 'draw', id: 'cards', label: 'Cards', openAtMs: 0,
      outcomes: [{ id: 'blank', label: 'Blank', weight: 90 }, { id: 'key', label: 'Key', weight: 10, effects: [getKey] }],
    })
    film.flows[0]!.edges[1]!.to = ref('intro')
    const player = createFilmPlayer(film, { seed: 123 })
    const open = { type: 'open', challengeId: 'cards' } as const
    const draw = { type: 'draw', challengeId: 'cards' } as const
    const firstTicket = player.view().pendingMedia!
    player.dispatch(open, firstTicket, 100)
    expect(player.dispatch(draw, firstTicket, 100)).toMatchObject({ outcome: { outcomeId: 'blank' } })
    player.dispatch({ type: 'close', challengeId: 'cards' }, firstTicket, 100)
    player.completeMedia(firstTicket)
    const restored = createFilmPlayer(film, { checkpoint: player.checkpoint() })
    const restoredTicket = restored.view().pendingMedia!
    restored.dispatch(open, restoredTicket, 100)
    expect(restored.dispatch(draw, restoredTicket, 100)).toMatchObject({ outcome: { outcomeId: 'key' } })
  })
})

function corridorManifest() {
  const hall = ref('hall', 'building')
  const film = manifest([
    node('intro', { media: { kind: 'video', ref: 'intro-video' }, choiceWindow: { openAtMs: 500, closeAtMs: 2500 } }),
    node('took-key'),
    node('walked'),
  ], [
    edge('default', 'intro', 'walked'),
    edge('take-key', 'intro', 'took-key', { kind: 'choice', effects: [getKey] }),
    edge('walk-away', 'intro', 'walked', { kind: 'choice' }),
    edge('join-with-key', 'took-key', 'hall', { to: hall }),
    edge('join-without-key', 'walked', 'hall', { to: hall }),
  ])
  film.flows.push({
    id: hall.flowId,
    name: 'Building',
    variables: [],
    nodes: [
      node('hall', { media: { kind: 'video', ref: 'hall-video' } }),
      node('locker', { media: { kind: 'video', ref: 'locker-video' }, ending: 'Opened' }),
      node('exit', { ending: 'Left' }),
    ],
    edges: [
      edge('open', 'hall', 'locker', { from: hall, to: ref('locker', hall.flowId), kind: 'choice', rule: { ...hasKey, checks: [...hasKey.checks] } }),
      edge('leave', 'hall', 'exit', { from: hall, to: ref('exit', hall.flowId), kind: 'choice' }),
    ],
  })
  return film
}

describe('createFilmPlayer', () => {
  it('applies a follow-up option only during the open group and preserves the locked route', () => {
    const film = manifest([
      node('intro', { media: { kind: 'video', ref: 'intro-video' }, choiceWindow: { openAtMs: 100 } }),
      node('answered', { ending: 'Answered' }),
    ], [
      edge('answer', 'intro', 'answered', {
        kind: 'choice',
        followUp: {
          timeoutMs: 8000, defaultOptionId: 'wait',
          options: [{ id: 'wait', label: 'Wait' }, { id: 'agree', label: 'Agree', effects: [getKey] }],
        },
      }),
    ])
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    const response = { type: 'respond', optionId: 'agree' } as const
    expect(player.chooseMedia('answer', ticket, 500)).toBe(true)
    expect(player.dispatch(response, ticket, 500)).toEqual({ accepted: false, reason: 'choice-unavailable' })
    expect(player.openFollowUp(ticket)?.options.map(({ id }) => id)).toEqual(['wait', 'agree'])
    expect(player.dispatch({ type: 'respond', optionId: 'missing' }, ticket, 500))
      .toEqual({ accepted: false, reason: 'choice-unavailable' })
    expect(player.dispatch(response, ticket, 500)).toEqual({ accepted: true })
    expect(player.dispatch(response, ticket, 500)).toEqual({ accepted: false, reason: 'choice-locked' })
    expect(player.view()).toMatchObject({ globalValues: { hasKey: true }, pendingChoice: { id: 'answer' } })
    expect(player.completeMedia(ticket)).toBe(true)
    expect(player.dispatch(response, ticket, 500)).toEqual({ accepted: false, reason: 'stale-media' })
    expect(player.view().ending).toBe('Answered')
  })

  it('removes an unused action when the clip ends on a node with a post-video choice', () => {
    const film = manifest([
      node('pickup', {
        media: { kind: 'video', ref: 'pickup-video' },
        action: { id: 'pick-key', label: 'Pick key', openAtMs: 500, effects: [getKey] },
      }),
      node('exit', { ending: 'Left' }),
    ], [edge('leave', 'pickup', 'exit', { kind: 'choice' })])
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    player.updateMediaTime(ticket, 600)
    expect(player.view().actions.map(({ id }) => id)).toEqual(['pick-key'])

    expect(player.completeMedia(ticket)).toBe(true)
    expect(player.view().actions).toEqual([])
    expect(player.view().globalValues.hasKey).toBe(false)
    expect(choices(player)).toEqual(['leave'])
    expect(player.triggerAction('pick-key', ticket, 600)).toEqual({ accepted: false, reason: 'stale-media' })
  })

  it('ignores an action left on an ending node in a draft', () => {
    const film = manifest([
      node('exit', {
        ending: 'Left',
        media: { kind: 'video', ref: 'exit-video' },
        action: { id: 'pick-key', label: 'Pick key', openAtMs: 0, effects: [getKey] },
      }),
    ])
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    player.updateMediaTime(ticket, 100)

    expect(player.view().actions).toEqual([])
    expect(player.triggerAction('pick-key', ticket, 100)).toEqual({ accepted: false, reason: 'action-unavailable' })
    expect(player.view().globalValues.hasKey).toBe(false)
  })

  it('checks the time window, condition and active visit before applying action effects', () => {
    const film = manifest([
      node('pickup', {
        media: { kind: 'video', ref: 'pickup-video' },
        action: {
          id: 'pick-key', label: 'Pick key', openAtMs: 500, closeAtMs: 1500,
          rule: { mode: 'all', checks: [{ variableId: 'hasKey', operator: 'eq', value: false }] },
          effects: [getKey],
        },
      }),
    ], [edge('repeat', 'pickup', 'pickup')])
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    const intent = { type: 'trigger', actionId: 'pick-key' } as const
    expect(player.dispatch(intent, ticket, Number.NaN)).toEqual({ accepted: false, reason: 'invalid-time' })
    expect(player.dispatch(intent, ticket, 499)).toEqual({ accepted: false, reason: 'window-closed' })
    expect(player.dispatch(intent, ticket, 1500)).toEqual({ accepted: false, reason: 'window-closed' })
    expect(player.dispatch(intent, ticket, 500)).toEqual({ accepted: true })
    expect(player.dispatch(intent, ticket, 900)).toEqual({ accepted: false, reason: 'action-used' })

    player.completeMedia(ticket)
    const nextTicket = player.view().pendingMedia!
    expect(player.dispatch(intent, ticket, 500)).toEqual({ accepted: false, reason: 'stale-media' })
    expect(player.dispatch(intent, nextTicket, 500)).toEqual({ accepted: false, reason: 'condition-not-met' })
    expect(player.view().globalValues.hasKey).toBe(true)
  })

  it('applies one in-video action immediately and carries its variables into later choices', () => {
    const film = manifest([
      node('pickup', {
        media: { kind: 'video', ref: 'pickup-video' },
        action: {
          id: 'pick-key', label: 'Pick key', openAtMs: 500, closeAtMs: 1500,
          effects: [{ ...getKey }],
        },
      }),
      node('hall', { media: { kind: 'video', ref: 'hall-video' } }),
      node('locker', { ending: 'Opened' }),
      node('exit', { ending: 'Left' }),
    ], [
      edge('to-hall', 'pickup', 'hall'),
      edge('open', 'hall', 'locker', { kind: 'choice', rule: hasKey }),
      edge('leave', 'hall', 'exit', { kind: 'choice' }),
    ])
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    expect(player.view().actions).toEqual([])
    expect(player.updateMediaTime(ticket, 600)).toBe(true)
    expect(player.view().actions.map(({ id }) => id)).toEqual(['pick-key'])
    expect(player.view().globalValues.hasKey).toBe(false)

    expect(player.triggerAction('pick-key', ticket, 600)).toEqual({ accepted: true })
    expect(player.view().globalValues.hasKey).toBe(true)
    expect(player.view().actions).toEqual([])
    expect(player.triggerAction('pick-key', ticket, 700)).toEqual({ accepted: false, reason: 'action-used' })

    expect(player.completeMedia(ticket)).toBe(true)
    expect(player.completeMedia(player.view().pendingMedia!)).toBe(true)
    expect(choices(player)).toEqual(['leave', 'open'])
  })

  it('refreshes open choices after an action updates their condition', () => {
    const film = manifest([
      node('intro', {
        media: { kind: 'video', ref: 'intro-video' },
        choiceWindow: { openAtMs: 0, closeAtMs: 2000 },
        action: {
          id: 'pick-key', label: 'Pick key', openAtMs: 0, closeAtMs: 2000,
          effects: [{ ...getKey }],
        },
      }),
      node('locker', { ending: 'Opened' }),
      node('exit', { ending: 'Left' }),
    ], [
      edge('default', 'intro', 'exit'),
      edge('open', 'intro', 'locker', { kind: 'choice', rule: hasKey }),
      edge('leave', 'intro', 'exit', { kind: 'choice' }),
    ])
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    expect(player.updateMediaTime(ticket, 100)).toBe(true)
    expect(choices(player)).toEqual(['leave'])
    expect(player.view().actions.map(({ id }) => id)).toEqual(['pick-key'])

    expect(player.triggerAction('pick-key', ticket, 100)).toEqual({ accepted: true })
    expect(choices(player)).toEqual(['leave', 'open'])
    expect(player.chooseMedia('open', ticket, 150)).toBe(true)
    expect(player.view().actions).toEqual([])
    expect(player.completeMedia(ticket)).toBe(true)
    expect(player.view().ending).toBe('Opened')
  })

  it('commits only the first valid in-video choice at the end and keeps its effects across the merge', () => {
    const player = createFilmPlayer(corridorManifest())
    const ticket = player.view().pendingMedia!
    expect(player.chooseMedia('take-key', ticket, 499)).toBe(false)
    expect(player.chooseMedia('take-key', ticket, 2500)).toBe(false)
    expect(player.chooseMedia('take-key', ticket, 500)).toBe(true)
    expect(player.chooseMedia('walk-away', ticket, 600)).toBe(false)
    expect(player.view()).toMatchObject({ current: ref('intro'), globalValues: { hasKey: false }, pendingChoice: { id: 'take-key' } })
    expect(player.completeMedia(ticket)).toBe(true)
    expect(player.completeMedia(ticket)).toBe(false)
    expect(player.view()).toMatchObject({ current: ref('hall', 'building'), globalValues: { hasKey: true } })
    expect(player.view().trail.map(({ ref }) => ref.nodeId)).toEqual(['intro', 'took-key', 'hall'])
    expect(choices(player)).toEqual([])
    expect(player.completeMedia(player.view().pendingMedia!)).toBe(true)
    expect(choices(player)).toEqual(['leave', 'open'])
    expect(choose(player, 'open')).toBe(true)
    expect(player.view().ending).toBeUndefined()
    expect(player.completeMedia(player.view().pendingMedia!)).toBe(true)
    expect(player.view().ending).toBe('Opened')
  })

  it('follows the fallback when nobody selects a choice', () => {
    const player = createFilmPlayer(corridorManifest())
    expect(player.completeMedia(player.view().pendingMedia!)).toBe(true)
    expect(player.view().trail.map(({ ref }) => ref.nodeId)).toEqual(['intro', 'walked', 'hall'])
    expect(player.completeMedia(player.view().pendingMedia!)).toBe(true)
    expect(choices(player)).toEqual(['leave'])
  })

  it('reopens on seek, ignores invalid timestamps, and gives matching continuations priority', () => {
    const film = corridorManifest()
    const rule: FilmEdge['rule'] = { mode: 'all', checks: [{ variableId: 'hasKey', operator: 'eq', value: false }] }
    film.flows[0]!.edges.push(edge('matched', 'intro', 'took-key', { order: 3, rule }))
    film.flows[0]!.edges.push(edge('later', 'intro', 'walked', { order: 4, rule }))
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    expect(player.updateMediaTime(ticket, 500)).toBe(true)
    expect(choices(player)).toEqual(['take-key', 'walk-away'])
    for (const invalid of [-1, NaN, Infinity]) {
      expect(player.updateMediaTime(ticket, invalid)).toBe(false)
      expect(player.chooseMedia('take-key', ticket, invalid)).toBe(false)
    }
    expect(choices(player)).toEqual(['take-key', 'walk-away'])
    expect(player.updateMediaTime(ticket, 2500)).toBe(true)
    expect(choices(player)).toEqual([])
    expect(player.updateMediaTime(ticket, 1500)).toBe(true)
    expect(player.completeMedia(ticket)).toBe(true)
    expect(player.view().trail[1]?.edgeId).toBe('matched')
  })

  it('keeps a locked choice when seeking and diagnoses a timed node without a route', () => {
    const film = corridorManifest()
    film.flows[0]!.edges = film.flows[0]!.edges.filter(({ id }) => id !== 'default')
    const chosen = createFilmPlayer(film)
    const ticket = chosen.view().pendingMedia!
    expect(chosen.chooseMedia('take-key', ticket, 600)).toBe(true)
    expect(chosen.updateMediaTime(ticket, 100)).toBe(false)
    expect(chosen.view().pendingChoice?.id).toBe('take-key')
    expect(chosen.completeMedia(ticket)).toBe(true)
    expect(chosen.view().trail[1]?.edgeId).toBe('take-key')
    const skipped = createFilmPlayer(film)
    expect(skipped.completeMedia(skipped.view().pendingMedia!)).toBe(true)
    expect(skipped.view().diagnostic).toEqual({ code: 'noAvailableExit', source: ref('intro') })
  })

  it('starts a fresh trial with declared variables and applies the starting node effects', () => {
    const film = corridorManifest()
    film.flows[0]!.nodes[0]!.effects = [getKey]
    film.variables.push({ id: 'visits', name: 'Visits', type: 'integer', initial: 0 })
    film.flows[1]!.nodes[0]!.effects = [{ variableId: 'visits', operation: 'add', value: 1 }]
    const player = createFilmPlayer(film, { startAt: ref('hall', 'building') })
    expect(player.view()).toMatchObject({ current: ref('hall', 'building'), globalValues: { hasKey: false, visits: 1 } })
    expect(player.view().trail).toHaveLength(1)
    expect(player.completeMedia(player.view().pendingMedia!)).toBe(true)
    expect(choices(player)).toEqual(['leave'])
    expect(film.entry).toEqual(ref('intro'))
    expect(createFilmPlayer(film).view().globalValues.hasKey).toBe(true)
    expect(createFilmPlayer(film, { startAt: ref('absent') }).view().diagnostic)
      .toEqual({ code: 'missingEntry', target: ref('absent') })
  })

  it('ignores events from another run or a previous visit to the same media', () => {
    const film = corridorManifest()
    film.flows[0]!.edges[0]!.to = ref('intro')
    film.flows[0]!.nodes[0]!.choiceWindow = { openAtMs: 0 }
    const player = createFilmPlayer(film)
    const first = player.view().pendingMedia!
    const restarted = createFilmPlayer(film)
    expect(restarted.completeMedia(first)).toBe(false)
    expect(player.completeMedia({ ...first, mediaRef: 'other-media' })).toBe(false)
    expect(player.completeMedia(first)).toBe(true)
    expect(player.view().pendingMedia?.visit).toBe(2)
    expect(player.completeMedia(first)).toBe(false)
    expect(player.updateMediaTime(first, 5000)).toBe(false)
    expect(player.chooseMedia('take-key', first, 5000)).toBe(false)
    expect(player.updateMediaTime(player.view().pendingMedia!, 5000)).toBe(true)
    expect(choose(player, 'take-key')).toBe(false)
  })

  it('shows eligible choices after a legacy video and rejects stale text choice tokens', () => {
    const film = manifest([node('loop', { media: { kind: 'video', ref: 'clip' } })], [
      edge('again', 'loop', 'loop', { kind: 'choice' }),
    ])
    const player = createFilmPlayer(film)
    const first = player.view().pendingMedia!
    expect(choices(player)).toEqual([])
    expect(player.completeMedia(first)).toBe(true)
    expect(choose(player, 'again')).toBe(true)
    expect(player.completeMedia(player.view().pendingMedia!)).toBe(true)
    expect(player.choose('again', first)).toBe(false)
    expect(player.choose('again', createFilmPlayer(film).view().visitToken!)).toBe(false)
    expect(choices(player)).toEqual(['again'])
  })

  it('applies entry effects and orders visible options by order and ID ahead of any automatic exit', () => {
    const film = manifest([node('start', { effects: [getKey] }), node('finish', { ending: 'Done' })], [
      edge('default', 'start', 'finish'),
      edge('second', 'start', 'finish', { kind: 'choice', order: 1 }),
      edge('last', 'start', 'finish', { kind: 'choice', order: 2 }),
      edge('first', 'start', 'finish', { kind: 'choice', order: 1, rule: { ...hasKey, checks: [...hasKey.checks] } }),
      edge('empty-any', 'start', 'finish', { kind: 'choice', rule: { mode: 'any', checks: [] } }),
      edge('missing-variable', 'start', 'finish', {
        kind: 'choice', rule: { mode: 'any', checks: [{ variableId: 'missing', operator: 'ne', value: true }] },
      }),
    ])
    const player = createFilmPlayer(film)
    expect(choices(player)).toEqual(['first', 'second', 'last'])
    expect(choose(player, 'default')).toBe(false)
    expect(choose(player, 'first')).toBe(true)
    expect(player.view().ending).toBe('Done')
  })

  it('keeps local values on return and applies cross-flow effects to the source scope', () => {
    const counter = (value: number) => ({ variableId: 'visits', operation: 'add', value }) as const
    const film = manifest([node('start', { effects: [counter(1)] })], [
      edge('cross', 'start', 'arrival', {
        kind: 'choice', to: ref('arrival', 'deck'),
        effects: [counter(2), { variableId: 'deckOnly', operation: 'set', value: true }],
      }),
    ])
    film.flows[0]!.variables.push({ id: 'visits', name: 'Visits', type: 'integer', initial: 0 })
    film.flows.push({
      id: 'deck', name: 'Deck', nodes: [node('arrival', { effects: [counter(-1)] })],
      variables: [
        { id: 'visits', name: 'Visits', type: 'integer', initial: 10 },
        { id: 'deckOnly', name: 'Deck only', type: 'boolean', initial: false },
      ],
      edges: [edge('return', 'arrival', 'start', { from: ref('arrival', 'deck'), kind: 'choice' })],
    })
    const player = createFilmPlayer(film)
    expect(choose(player, 'cross')).toBe(true)
    expect(player.view().flowValues).toEqual({ visits: 9, deckOnly: false })
    expect(choose(player, 'return')).toBe(true)
    expect(player.view().flowValues).toEqual({ visits: 4 })
  })

  it('detaches its input and returned snapshots from the active run', () => {
    const film = manifest([node('start'), node('end', { ending: 'Ashore' })], [
      edge('board', 'start', 'end', { kind: 'choice' }),
    ])
    const player = createFilmPlayer(film)
    const first = player.view()
    film.flows[0]!.nodes[1]!.ending = 'Edited ending'
    film.flows[0]!.edges[0]!.label = 'Edited label'
    first.options[0]!.to.nodeId = 'broken'
    first.trail[0]!.ref.nodeId = 'edited'
    expect(player.view().options[0]?.label).toBe('board')
    expect(choose(player, 'board')).toBe(true)
    expect(player.view().ending).toBe('Ashore')
    expect(player.view().trail.map(({ ref }) => ref.nodeId)).toEqual(['start', 'end'])
    expect(first.trail).toHaveLength(1)
    const restarted = createFilmPlayer(film)
    expect(choose(restarted, 'board')).toBe(true)
    expect(restarted.view().ending).toBe('Edited ending')
  })

  it('diagnoses missing entry, a pending video with no media reference, and an exhausted exit', () => {
    const film = manifest([node('start')])
    expect(createFilmPlayer({ ...film, entry: undefined }).view().diagnostic).toEqual({ code: 'missingEntry' })
    expect(createFilmPlayer(film).view().diagnostic).toEqual({ code: 'noAvailableExit', source: ref('start') })
    film.flows[0]!.nodes[0]!.media = { kind: 'video' }
    const player = createFilmPlayer(film)
    expect(player.view().diagnostic).toEqual({ code: 'missingMediaAsset', source: ref('start') })
    expect(player.completeMedia(player.view().pendingMedia!)).toBe(false)
  })

  it.each(['choice', 'continue'] as const)('diagnoses a dangling %s without committing its effects', (kind) => {
    const film = manifest([node('start')], [edge('broken', 'start', 'missing', { kind, effects: [getKey] })])
    const player = createFilmPlayer(film)
    if (kind === 'choice') expect(choose(player, 'broken')).toBe(true)
    expect(player.view()).toMatchObject({
      current: ref('start'), options: [], globalValues: { hasKey: false },
      diagnostic: { code: 'missingTarget', source: ref('start'), target: ref('missing'), edgeId: 'broken' },
    })
  })

  it('halts a continuous automatic loop after 100 transitions', () => {
    const player = createFilmPlayer(manifest([node('loop')], [edge('again', 'loop', 'loop')]))
    expect(player.view().trail).toHaveLength(101)
    expect(player.view().diagnostic).toEqual({ code: 'automaticStepLimit', source: ref('loop') })
  })

  it.each([
    ['eq', 2, true], ['ne', 2, false], ['gt', 1, true],
    ['gte', 2, true], ['lt', 3, true], ['lte', 1, false],
  ] as const)('evaluates the %s integer guard', (operator, value, active) => {
    const film = manifest([node('start'), node('end')], [
      edge('gate', 'start', 'end', { kind: 'choice', rule: { mode: 'all', checks: [{ variableId: 'score', operator, value }] } }),
    ])
    film.flows[0]!.variables.push({ id: 'score', name: 'Score', type: 'integer', initial: 2 })
    expect(choices(createFilmPlayer(film))).toEqual(active ? ['gate'] : [])
  })
})
