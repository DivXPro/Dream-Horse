import { describe, expect, it } from 'vitest'
import { createFilmPlayer, validateFilmRelease } from '../src/index.js'
import type { FilmEdge, FilmManifestV1, FilmManifestV2, FilmManifestV3, FilmNode, FilmPlayer, FilmRule } from '../src/index.js'

const ref = (nodeId: string, flowId = 'lobby') => ({ flowId, nodeId })
type V1Node = FilmManifestV1['flows'][number]['nodes'][number]
const node = (id: string, fields: Partial<V1Node> = {}): V1Node => ({ id, name: id, ...fields })
type V1Edge = FilmManifestV1['flows'][number]['edges'][number]
const edge = (id: string, from: string, to: string, fields: Partial<V1Edge> = {}): V1Edge =>
  ({ id, from: ref(from), to: ref(to), kind: 'continue', label: id, order: 0, ...fields })
const manifest = (nodes: V1Node[], edges: V1Edge[] = []): FilmManifestV1 => ({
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

const add = (variableId: string, value: number) => ({ variableId, operation: 'add', value } as const)

function callFilm(): FilmManifestV2 {
  const film: FilmManifestV2 = {
    ...manifest([
      node('intro', { media: { kind: 'video', ref: 'clip' }, choiceWindow: { openAtMs: 100 } }),
      node('main', { ending: 'Main' }),
      node('fallback', { ending: 'Fallback' }),
    ], [edge('default', 'intro', 'fallback'), edge('conditional', 'intro', 'fallback', { rule: hasKey })]),
    schemaVersion: 2,
  }
  film.variables.push({ id: 'points', name: 'Points', type: 'integer', initial: 0 })
  film.flows[0]!.variables.push({ id: 'local', name: 'Local', type: 'integer', initial: 0 })
  film.flows.push({
    id: 'other', name: 'Other', variables: [{ id: 'local', name: 'Local', type: 'integer', initial: 100 }],
    nodes: [node('result', { ending: 'Result', effects: [add('local', 20), add('points', 100)] })], edges: [],
  })
  film.flows[0]!.edges.push({
    ...edge('answer', 'intro', 'main', { kind: 'choice', effects: [add('points', 1000)] }),
    onAcceptEffects: [getKey, add('points', 1)],
    followUp: {
      timeoutMs: 1000, defaultOptionId: 'silence',
      options: [
        { id: 'yes', label: 'Yes', resultEdgeId: 'reply', effects: [add('points', 2)] },
        { id: 'silence', label: 'Silence' },
      ],
    },
  }, {
    ...edge('reply', 'intro', 'main', { effects: [add('local', 10), add('points', 10)] }),
    kind: 'result', to: ref('result', 'other'),
  })
  return film
}

function pathFilm(): FilmManifestV3 {
  const film: FilmManifestV3 = {
    ...manifest([
      node('intro', { media: { kind: 'video', ref: 'clip' }, choiceWindow: { openAtMs: 100, closeAtMs: 500 } }),
      node('parking', { ending: 'Parking' }),
      node('stay', { ending: 'Stay' }),
    ], [
      edge('parking', 'intro', 'parking', { kind: 'choice', rule: hasKey, effects: [add('points', 10)] }),
      edge('stay', 'intro', 'stay', { kind: 'choice' }),
      edge('decline', 'intro', 'stay', { kind: 'choice' }),
      edge('default', 'intro', 'stay'),
    ]),
    schemaVersion: 3,
  }
  const intro = film.flows[0]!.nodes[0]!
  intro.interactionTemplate = 'path-choice'
  intro.interactionPlugin = {
    id: 'call', version: '1.2.0', config: {},
    pathBindings: {
      answer: {
        label: 'Answer',
        onSelectEffects: [getKey, add('points', 1)],
        responses: [{ id: 'parking', label: 'Parking' }, { id: 'stay', label: 'Stay' }],
      },
      'answer/parking': { edgeId: 'parking', onSelectEffects: [add('points', 2)] },
      'answer/stay': { edgeId: 'stay' },
      decline: { edgeId: 'decline' },
    },
  }
  film.variables.push({ id: 'points', name: 'Points', type: 'integer', initial: 0 })
  return film
}

describe('V3 component paths', () => {
  it('settles the internal selection once and locks only the leaf edge until the clip ends', () => {
    const film = pathFilm()
    expect(validateFilmRelease(film)).toEqual([])
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    player.updateMediaTime(ticket, 150)
    expect(player.view().pathOptions?.map(({ path }) => path)).toEqual(['answer', 'decline'])
    expect(player.chooseMedia('decline', ticket, 150)).toBe(false)
    expect(player.dispatch({ type: 'select-path', path: 'answer/parking' }, ticket, 150).accepted).toBe(false)
    expect(player.dispatch({ type: 'select-path', path: 'answer' }, ticket, 150)).toEqual({ accepted: true })
    expect(player.view()).toMatchObject({ globalValues: { hasKey: true, points: 1 }, pendingChoice: undefined })
    expect(player.completeMedia(ticket)).toBe(false)
    expect(player.dispatch({ type: 'select-path', path: 'answer/parking' }, ticket, 150).accepted).toBe(false)
    expect(player.openInteractionPaths(ticket)).toBe(true)
    const restored = createFilmPlayer(film, { checkpoint: JSON.parse(JSON.stringify(player.checkpoint())) })
    const nextTicket = restored.view().pendingMedia!
    expect(restored.view().pathOptions?.map(({ path }) => path)).toEqual(['answer/parking', 'answer/stay'])
    expect(restored.dispatch({ type: 'select-path', path: 'decline' }, nextTicket, 150).accepted).toBe(false)
    expect(restored.dispatch({ type: 'select-path', path: 'answer/parking' }, nextTicket, 600)).toEqual({ accepted: true })
    expect(restored.dispatch({ type: 'select-path', path: 'answer/parking' }, nextTicket, 600).accepted).toBe(false)
    expect(restored.view()).toMatchObject({ pendingChoice: { id: 'parking' }, globalValues: { points: 3 } })
    const locked = createFilmPlayer(film, { checkpoint: restored.checkpoint() })
    expect(locked.completeMedia(locked.view().pendingMedia!)).toBe(true)
    expect(locked.view()).toMatchObject({ ending: 'Parking', globalValues: { points: 13 } })
  })

  it('continues on the fallback when an opened group is dismissed', () => {
    const player = createFilmPlayer(pathFilm())
    const ticket = player.view().pendingMedia!
    expect(player.dispatch({ type: 'select-path', path: 'answer' }, ticket, 150).accepted).toBe(true)
    expect(player.skipInteractionPaths(ticket)).toBe(true)
    expect(player.completeMedia(ticket)).toBe(true)
    expect(player.view()).toMatchObject({ ending: 'Stay', globalValues: { points: 1 } })
    expect(player.view().trail.at(-1)?.edgeId).toBe('default')
  })

  it('reads dynamic response labels from the project binding instead of the child binding', () => {
    const film = pathFilm()
    const bindings = film.flows[0]!.nodes[0]!.interactionPlugin!.pathBindings!
    bindings.answer!.responses![0]!.label = 'Drive to the garage'
    bindings['answer/parking']!.label = 'Stale child label'
    expect(validateFilmRelease(film)).toEqual([])
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    player.dispatch({ type: 'select-path', path: 'answer' }, ticket, 150)
    player.openInteractionPaths(ticket)
    expect(player.view().pathOptions).toEqual([
      { path: 'answer/parking', label: 'Drive to the garage', edgeId: 'parking' },
      { path: 'answer/stay', label: 'Stay', edgeId: 'stay' },
    ])
  })

  it('rejects non-leaf, duplicate and missing edge bindings at release', () => {
    const film = pathFilm()
    const paths = film.flows[0]!.nodes[0]!.interactionPlugin!.pathBindings!
    paths.answer!.edgeId = 'stay'
    paths['answer/stay']!.edgeId = 'parking'
    paths.decline!.edgeId = 'unknown'
    expect(validateFilmRelease(film)).toEqual(expect.arrayContaining(
      ['answer', 'answer/stay', 'decline'].map((path) => ({
        code: 'invalidPathBinding', path: ['flows', 0, 'nodes', 0, 'interactionPlugin', 'pathBindings', path, 'edgeId'],
      })),
    ))
  })

  it('requires a binding for every declared response', () => {
    const film = pathFilm()
    const paths = film.flows[0]!.nodes[0]!.interactionPlugin!.pathBindings!
    delete paths['answer/stay']
    expect(validateFilmRelease(film)).toContainEqual({
      code: 'invalidPathBinding',
      path: ['flows', 0, 'nodes', 0, 'interactionPlugin', 'pathBindings', 'answer/stay'],
    })
  })
})

describe('V2 result settlement', () => {
  it('settles main choice and response immediately and restores the pending result across flows', () => {
    const film = callFilm()
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    player.updateMediaTime(ticket, 150)
    expect(choices(player)).toEqual(['answer'])
    expect(player.chooseMedia('reply', ticket, 150)).toBe(false)
    expect(player.chooseMedia('answer', ticket, 150)).toBe(true)
    expect(player.view().globalValues).toEqual({ hasKey: true, points: 1 })
    expect(player.chooseMedia('answer', ticket, 150)).toBe(false)
    expect(player.completeMedia(ticket)).toBe(false)
    expect(player.openFollowUp(ticket)?.defaultOptionId).toBe('silence')
    expect(player.completeMedia(ticket)).toBe(false)
    expect(player.dispatch({ type: 'respond', optionId: 'yes' }, ticket, 150)).toEqual({ accepted: true })
    expect(player.dispatch({ type: 'respond', optionId: 'yes' }, ticket, 150)).toEqual({
      accepted: false, reason: 'choice-locked',
    })
    expect(player.view().globalValues.points).toBe(3)
    const checkpoint = player.checkpoint()
    expect(checkpoint).toMatchObject({ schemaVersion: 2, pendingResultEdgeId: 'reply' })
    expect(() => createFilmPlayer(film, { checkpoint: { ...checkpoint, pendingResultEdgeId: 'conditional' } })).toThrow(/checkpoint/i)
    const restored = createFilmPlayer(film, { checkpoint: JSON.parse(JSON.stringify(checkpoint)) })
    expect(restored.completeMedia(restored.view().pendingMedia!)).toBe(true)
    expect(restored.view()).toMatchObject({
      ending: 'Result', globalValues: { hasKey: true, points: 113 }, flowValues: { local: 120 },
    })
    expect(restored.checkpoint().flowValues.lobby).toEqual({ local: 10 })
  })

  it('uses the locked main line for the default response', () => {
    const player = createFilmPlayer(callFilm())
    const ticket = player.view().pendingMedia!
    player.chooseMedia('answer', ticket, 150)
    const followUp = player.openFollowUp(ticket)!
    expect(followUp.defaultOptionId).toBe('silence')
    expect(player.dispatch({ type: 'respond', optionId: 'silence' }, ticket, 150)).toEqual({ accepted: true })
    expect(player.completeMedia(ticket)).toBe(true)
    expect(player.view()).toMatchObject({ ending: 'Main', globalValues: { hasKey: true, points: 1001 } })
  })

  it('rejects a substituted result edge even if it starts at the same node', () => {
    const film = callFilm()
    const source = film.flows[0]!
    source.edges.push({ ...source.edges.at(-1)!, id: 'other-reply' })
    source.edges.find(({ id }) => id === 'answer')!.followUp!.options[1]!.resultEdgeId = 'other-reply'
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    player.chooseMedia('answer', ticket, 150)
    player.openFollowUp(ticket)
    player.dispatch({ type: 'respond', optionId: 'yes' }, ticket, 150)

    expect(() => createFilmPlayer(film, {
      checkpoint: { ...player.checkpoint(), pendingResultEdgeId: 'other-reply' },
    })).toThrow(/checkpoint.*result/i)
  })

  it.each([
    [add('points', Number.MAX_SAFE_INTEGER + 1), 'value'],
    [add('hasKey', 1), 'operation'],
    [add('points', 0.5), 'value'],
    [add('missing', 1), 'variableId'],
  ] as const)('rejects a whole choice batch containing %j', (invalid, reason) => {
    const film = callFilm()
    film.flows[0]!.edges.find(({ id }) => id === 'answer')!.onAcceptEffects = [getKey, add('points', 1), invalid]
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    const before = player.checkpoint()
    expect(player.dispatch({ type: 'choose', edgeId: 'answer' }, ticket, 150)).toMatchObject({
      accepted: false, reason: 'invalid-effect',
      diagnostic: {
        source: ref('intro'), edgeId: 'answer', variableId: invalid.variableId,
        effectPath: ['onAcceptEffects', 2, reason],
      },
    })
    expect(player.checkpoint()).toEqual(before)
  })

  it('applies a post-clip choice’s acceptance effects before its edge and target effects', () => {
    const film = callFilm()
    delete film.flows[0]!.nodes[0]!.choiceWindow
    const answer = film.flows[0]!.edges.find(({ id }) => id === 'answer')!
    delete answer.followUp
    answer.effects = [add('points', 10)]
    film.flows[0]!.nodes[1]!.effects = [add('points', 100)]
    const player = createFilmPlayer(film)
    player.completeMedia(player.view().pendingMedia!)
    expect(choices(player)).toEqual(['answer'])
    expect(choose(player, 'answer')).toBe(true)
    expect(player.view()).toMatchObject({ ending: 'Main', globalValues: { hasKey: true, points: 111 } })
  })

  it.each([
    { source: 'post-video', overflowAt: 'edge' },
    { source: 'text', overflowAt: 'edge' },
    { source: 'text', overflowAt: 'target' },
  ])('preserves $source choices when their $overflowAt effects overflow', ({ source, overflowAt }) => {
    const initial = Number.MAX_SAFE_INTEGER - 1
    const film: FilmManifestV2 = {
      ...manifest([
        node('intro', source === 'post-video' ? { media: { kind: 'video', ref: 'clip' } } : {}),
        node('overflow', { ending: 'Overflow', ...(overflowAt === 'target' && { effects: [add('points', 1)] }) }),
        node('alternate', { ending: 'Alternate' }),
      ]),
      schemaVersion: 2,
    }
    film.variables.push({ id: 'points', name: 'Points', type: 'integer', initial })
    film.flows[0]!.edges.push({
      ...edge('overflow', 'intro', 'overflow', {
        kind: 'choice', ...(overflowAt === 'edge' && { effects: [add('points', 1)] }),
      }),
      onAcceptEffects: [getKey, add('points', 1)],
    }, edge('alternate', 'intro', 'alternate', {
      kind: 'choice', order: 1, effects: [add('points', -1)],
      rule: { mode: 'all', checks: [{ variableId: 'hasKey', operator: 'eq', value: false }] },
    }))
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia
    if (ticket) expect(player.completeMedia(ticket)).toBe(true)
    const before = player.checkpoint()
    const visit = player.view().visitToken!
    expect(choices(player)).toEqual(['overflow', 'alternate'])
    expect(player.choose('overflow', visit)).toBe(false)
    expect(player.checkpoint()).toEqual(before)
    expect(choices(player)).toEqual(['overflow', 'alternate'])
    expect(player.choose('alternate', visit)).toBe(true)
    expect(player.view()).toMatchObject({
      ending: 'Alternate', globalValues: { hasKey: false, points: initial - 1 },
    })
  })

  it('preserves an unused action and its values when an addition overflows', () => {
    const film = callFilm()
    film.variables[1]!.initial = Number.MAX_SAFE_INTEGER
    film.flows[0]!.nodes[0]!.action = { id: 'pick-up', label: 'Pick up', openAtMs: 0, effects: [getKey, add('points', 1)] }
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    player.updateMediaTime(ticket, 150)
    const before = player.checkpoint()
    expect(player.triggerAction('pick-up', ticket, 150)).toMatchObject({
      accepted: false, reason: 'invalid-effect', diagnostic: { effectPath: ['action', 'effects', 1, 'value'] },
    })
    expect(player.checkpoint()).toEqual(before)
    expect(player.view().actions.map(({ id }) => id)).toEqual(['pick-up'])
  })

  it('diagnoses an invalid automatic edge without applying earlier effects or entering the target', () => {
    const film = callFilm()
    film.flows[0]!.edges[0]!.effects = [getKey, add('missing', 1)]
    film.flows[0]!.edges.find(({ id }) => id === 'answer')!.rule = hasKey
    const player = createFilmPlayer(film)
    player.completeMedia(player.view().pendingMedia!)
    expect(player.view()).toMatchObject({
      current: ref('intro'), globalValues: { hasKey: false },
      diagnostic: { code: 'invalidEffect', edgeId: 'default', source: ref('intro'), variableId: 'missing',
        effectPath: ['effects', 1, 'variableId'] },
    })
    expect(createFilmPlayer(film, { checkpoint: player.checkpoint() }).view().diagnostic).toEqual(player.view().diagnostic)
  })

  it('deduplicates password attempts across restore and routes lockout after failure and locked effects', () => {
    const film: FilmManifestV2 = {
      ...challengeFilm({ ...pin, successEffects: [getKey] }), schemaVersion: 2,
    }
    film.variables.push({ id: 'points', name: 'Points', type: 'integer', initial: 0 })
    Object.assign(film.flows[0]!.nodes[0]!.challenge!, {
      failureEffects: [add('points', 1)],
      lockedEffects: [{ variableId: 'points', operation: 'set', value: 10 }, add('points', 3)],
      lockedResultEdgeId: 'locked',
    })
    film.flows[0]!.edges.push({ ...edge('locked', 'intro', 'opened', { effects: [add('points', 2)] }), kind: 'result' })
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    player.dispatch({ type: 'open', challengeId: 'safe' }, ticket, 150)
    const wrong = { type: 'submit', challengeId: 'safe', value: '0000' } as const
    expect(player.dispatch(wrong, ticket, 150)).toEqual({ accepted: false, reason: 'invalid-input' })
    expect(player.dispatch({ ...wrong, expectedAttemptsRemaining: 2 }, ticket, 150))
      .toMatchObject({ accepted: true, outcome: { status: 'incorrect', attemptsRemaining: 1 } })
    const restored = createFilmPlayer(film, { checkpoint: player.checkpoint() })
    const restoredTicket = restored.view().pendingMedia!
    const before = restored.checkpoint()
    expect(restored.dispatch({ ...wrong, expectedAttemptsRemaining: 2 }, restoredTicket, 150))
      .toEqual({ accepted: false, reason: 'invalid-input' })
    expect(restored.dispatch({ ...wrong, expectedAttemptsRemaining: 1, value: '123' }, restoredTicket, 150))
      .toEqual({ accepted: false, reason: 'invalid-input' })
    expect(restored.checkpoint()).toEqual(before)
    expect(restored.dispatch({ ...wrong, expectedAttemptsRemaining: 1 }, restoredTicket, 150))
      .toMatchObject({ accepted: true, outcome: { status: 'locked', attemptsRemaining: 0 } })
    expect(restored.view().globalValues.points).toBe(13)
    expect(restored.completeMedia(restoredTicket)).toBe(false)
    restored.dispatch({ type: 'close', challengeId: 'safe' }, restoredTicket, 150)
    const locked = createFilmPlayer(film, { checkpoint: restored.checkpoint() })
    expect(locked.completeMedia(locked.view().pendingMedia!)).toBe(true)
    expect(locked.view()).toMatchObject({ ending: 'Opened', globalValues: { hasKey: false, points: 15 } })
  })

  it('atomically rejects the final failure and lockout effects, then accepts a valid PIN with the same attempt identity', () => {
    const film: FilmManifestV2 = {
      ...challengeFilm({ ...pin, maxAttempts: 1, successEffects: [getKey] }), schemaVersion: 2,
    }
    film.variables.push({ id: 'points', name: 'Points', type: 'integer', initial: 0 })
    Object.assign(film.flows[0]!.nodes[0]!.challenge!, {
      failureEffects: [add('points', 1)], lockedEffects: [add('hasKey', 1)], successResultEdgeId: 'unlocked',
    })
    film.flows[0]!.edges.push({ ...edge('unlocked', 'intro', 'left'), kind: 'result' })
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    player.dispatch({ type: 'open', challengeId: 'safe' }, ticket, 150)
    const submit = { type: 'submit', challengeId: 'safe', expectedAttemptsRemaining: 1 } as const
    const before = player.checkpoint()
    expect(player.dispatch({ ...submit, value: '0000' }, ticket, 150)).toMatchObject({
      accepted: false, reason: 'invalid-effect',
      diagnostic: { effectPath: ['challenge', 'lockedEffects', 0, 'operation'] },
    })
    expect(player.checkpoint()).toEqual(before)
    expect(player.dispatch({ ...submit, value: '0420' }, ticket, 150))
      .toMatchObject({ accepted: true, outcome: { status: 'unlocked', attemptsRemaining: 0 } })
    player.dispatch({ type: 'close', challengeId: 'safe' }, ticket, 150)
    player.completeMedia(ticket)
    expect(player.view()).toMatchObject({ ending: 'Left', globalValues: { hasKey: true, points: 0 } })
  })

  it('rolls back an invalid draw without consuming RNG or pity and keeps a committed result on restore', () => {
    const film: FilmManifestV2 = {
      ...challengeFilm({
        kind: 'draw', id: 'cards', label: 'Cards', openAtMs: 0,
        outcomes: [{ id: 'card', label: 'Card', weight: 1 }],
      }),
      schemaVersion: 2,
    }
    film.variables.push({ id: 'misses', name: 'Misses', type: 'integer', initial: 1 })
    const config = film.flows[0]!.nodes[0]!.challenge!
    if (config.kind !== 'draw') throw new Error('Expected a draw')
    config.outcomes.push({ id: 'rare', label: 'Rare', weight: 0 })
    config.pity = { variableId: 'misses', afterMisses: 5, outcomeId: 'rare' }
    config.outcomes[0]!.resultEdgeId = 'card-result'
    config.outcomes[0]!.effects = [getKey, add('misses', 1)]
    film.flows[0]!.edges.push({ ...edge('card-result', 'intro', 'left'), kind: 'result' })
    const draw = { type: 'draw', challengeId: 'cards' } as const
    const open = { type: 'open', challengeId: 'cards' } as const
    const player = createFilmPlayer(film, { seed: 123 })
    const ticket = player.view().pendingMedia!
    player.dispatch(open, ticket, 0)
    const before = player.checkpoint()
    expect(player.dispatch(draw, ticket, 0)).toMatchObject({
      accepted: false, reason: 'invalid-effect',
      diagnostic: { effectPath: ['challenge', 'outcomes', 0, 'effects', 1, 'variableId'] },
    })
    expect(player.checkpoint()).toEqual(before)

    config.outcomes[0]!.effects = [getKey]
    const valid = createFilmPlayer(film, { seed: 123 })
    const validTicket = valid.view().pendingMedia!
    valid.dispatch(open, validTicket, 0)
    expect(valid.dispatch(draw, validTicket, 0)).toMatchObject({ accepted: true, outcome: { outcomeId: 'card' } })
    const restored = createFilmPlayer(film, { checkpoint: valid.checkpoint() })
    const restoredTicket = restored.view().pendingMedia!
    expect(restored.dispatch(draw, restoredTicket, 0)).toEqual({ accepted: false, reason: 'challenge-complete' })
    restored.dispatch({ type: 'close', challengeId: 'cards' }, restoredTicket, 0)
    restored.completeMedia(restoredTicket)
    expect(restored.view()).toMatchObject({ ending: 'Left', globalValues: { hasKey: true, misses: 2 } })
  })
})

describe('interactive challenges', () => {
  it('keeps a required draw available after the video and restores that wait', () => {
    const film = challengeFilm({
      kind: 'draw', id: 'cards', label: 'Cards', openAtMs: 100, closeAtMs: 500,
      outcomes: [{ id: 'sun', label: 'Sun', weight: 1, effects: [getKey] }],
    })
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    player.updateMediaTime(ticket, 900)
    expect(player.completeMedia(ticket)).toBe(false)
    expect(player.view()).toMatchObject({ mediaEnded: true, challenge: { open: false, complete: false } })
    expect(player.view().globalValues.hasKey).toBe(false)

    const restored = createFilmPlayer(film, { checkpoint: player.checkpoint() })
    const resumed = restored.view().pendingMedia!
    expect(restored.dispatch({ type: 'open', challengeId: 'cards' }, resumed, 900).accepted).toBe(true)
    expect(restored.dispatch({ type: 'close', challengeId: 'cards' }, resumed, 900).accepted).toBe(false)
    expect(restored.dispatch({ type: 'draw', challengeId: 'cards' }, resumed, 900)).toMatchObject({
      accepted: true, outcome: { outcomeId: 'sun' },
    })
    expect(restored.completeMedia(resumed)).toBe(false)
    expect(restored.dispatch({ type: 'close', challengeId: 'cards' }, resumed, 900).accepted).toBe(true)
    expect(restored.completeMedia(resumed)).toBe(true)
    expect(restored.view()).toMatchObject({ ending: 'Opened', globalValues: { hasKey: true } })
  })

  it('routes an opted-in unfinished draw separately from a fixed result', () => {
    const challenge = {
      kind: 'draw', id: 'cards', label: 'Cards', openAtMs: 0, allowIncomplete: true,
      fixedOutcomeId: 'sun', incompleteResultEdgeId: 'incomplete',
      outcomes: [
        { id: 'moon', label: 'Moon', weight: 1 },
        { id: 'sun', label: 'Sun', weight: 0, imageRef: 'sun-art', effects: [getKey], resultEdgeId: 'sun-result' },
      ],
    } satisfies NonNullable<FilmNode['challenge']>
    const film: FilmManifestV2 = {
      ...challengeFilm(challenge), schemaVersion: 2,
    }
    film.flows[0]!.edges.push(
      { ...edge('incomplete', 'intro', 'left'), kind: 'result' },
      { ...edge('sun-result', 'intro', 'opened'), kind: 'result' },
    )
    expect(validateFilmRelease(film)).toEqual([])

    const skipped = createFilmPlayer(film)
    const pending = skipped.view().pendingMedia!
    skipped.dispatch({ type: 'open', challengeId: 'cards' }, pending, 0)
    expect(skipped.dispatch({ type: 'close', challengeId: 'cards' }, pending, 0).accepted).toBe(true)
    expect(skipped.view().challenge).toBeUndefined()
    expect(skipped.completeMedia(pending)).toBe(true)
    expect(skipped.view()).toMatchObject({ ending: 'Left', globalValues: { hasKey: false } })
    expect(skipped.view().trail.at(-1)?.edgeId).toBe('incomplete')

    const completed = createFilmPlayer(film)
    const ticket = completed.view().pendingMedia!
    expect(completed.view().challenge).toMatchObject({
      allowIncomplete: true, outcomes: [{ id: 'moon' }, { id: 'sun', imageRef: 'sun-art' }],
    })
    completed.dispatch({ type: 'open', challengeId: 'cards' }, ticket, 0)
    expect(completed.dispatch({ type: 'draw', challengeId: 'cards' }, ticket, 0)).toMatchObject({
      accepted: true, outcome: { outcomeId: 'sun' },
    })
    completed.dispatch({ type: 'close', challengeId: 'cards' }, ticket, 0)
    expect(completed.completeMedia(ticket)).toBe(true)
    expect(completed.view()).toMatchObject({ ending: 'Opened', globalValues: { hasKey: true } })
    expect(completed.view().trail.at(-1)?.edgeId).toBe('sun-result')
  })

  it('closes an opted-in draw at its video deadline and preserves that result across a seek and restore', () => {
    const film: FilmManifestV2 = {
      ...challengeFilm({
        kind: 'draw', id: 'cards', label: 'Cards', openAtMs: 100, closeAtMs: 500,
        allowIncomplete: true, incompleteResultEdgeId: 'incomplete',
        outcomes: [{ id: 'key', label: 'Key', weight: 1, effects: [getKey] }],
      }),
      schemaVersion: 2,
    }
    film.flows[0]!.edges.push({ ...edge('incomplete', 'intro', 'left'), kind: 'result' })
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    const open = { type: 'open', challengeId: 'cards' } as const
    expect(player.dispatch(open, ticket, 100).accepted).toBe(true)
    expect(player.dispatch({ type: 'draw', challengeId: 'cards' }, ticket, 500))
      .toEqual({ accepted: false, reason: 'window-closed' })
    expect(player.updateMediaTime(ticket, 500)).toBe(true)
    expect(player.view().challenge).toBeUndefined()
    expect(player.updateMediaTime(ticket, 250)).toBe(false)

    const restored = createFilmPlayer(film, { checkpoint: player.checkpoint() })
    const resumed = restored.view().pendingMedia!
    expect(restored.dispatch(open, resumed, 250).accepted).toBe(false)
    expect(restored.completeMedia(resumed)).toBe(true)
    expect(restored.view()).toMatchObject({ ending: 'Left', globalValues: { hasKey: false } })
    expect(restored.view().trail.at(-1)?.edgeId).toBe('incomplete')
  })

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

  it.each([0, pin.maxAttempts + 1])('rejects a V1 checkpoint with %i attempts for an unfinished PIN', (attemptsRemaining) => {
    const film = challengeFilm({ ...pin, successEffects: [...pin.successEffects] })
    const checkpoint = createFilmPlayer(film).checkpoint()
    expect(() => createFilmPlayer(film, {
      checkpoint: { ...checkpoint, challenge: { ...checkpoint.challenge!, attemptsRemaining } },
    })).toThrow('Film player checkpoint has an invalid challenge state.')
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
  it('requires an explicit choice and reply even after the video and the legacy response window', () => {
    const film = callFilm()
    film.flows[0]!.nodes[0]!.choiceWindow!.closeAtMs = 200
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
    player.updateMediaTime(ticket, 10_000)
    expect(choices(player)).toEqual([])
    expect(player.completeMedia(ticket)).toBe(false)
    expect(choices(player)).toEqual(['answer'])
    expect(player.chooseMedia('answer', ticket, 10_000)).toBe(true)
    expect(player.openFollowUp(ticket)).toBeDefined()
    expect(player.skipFollowUp(ticket)).toBe(false)
    expect(player.completeMedia(ticket)).toBe(false)
    expect(player.dispatch({ type: 'respond', optionId: 'yes' }, ticket, 10_000).accepted).toBe(true)
    expect(player.completeMedia(ticket)).toBe(true)
    expect(player.view().ending).toBe('Result')
  })

  it('recovers a pending follow-up skipped by an older player and waits for a reply', () => {
    const film = callFilm()
    const player = createFilmPlayer(film)
    expect(player.chooseMedia('answer', player.view().pendingMedia!, 150)).toBe(true)
    const restored = createFilmPlayer(film, { checkpoint: { ...player.checkpoint(), followUpSkipped: true } })
    const ticket = restored.view().pendingMedia!
    expect(restored.checkpoint()).toMatchObject({ followUpOpen: true })
    expect(restored.completeMedia(ticket)).toBe(false)
    expect(restored.dispatch({ type: 'respond', optionId: 'yes' }, ticket, 150).accepted).toBe(true)
    expect(restored.completeMedia(ticket)).toBe(true)
    expect(restored.view().ending).toBe('Result')
  })

  it('restores a checkpoint with the original V1 manifest signature', () => {
    const film = manifest([node('intro', { media: { kind: 'video', ref: 'clip' } })])
    const player = createFilmPlayer(film, {
      checkpoint: {
        schemaVersion: 1,
        manifestSignature: 'sha256:4642b5f0e46634ba96445d695d4f59bca96b866706236c8b151d8d3ef9d14222',
        rngState: 123,
        globalValues: { hasKey: false },
        flowValues: { lobby: {} },
        trail: [{ ref: ref('intro'), visit: 1 }],
        mediaPending: true,
        postClipOptionIds: [],
        followUpOpen: false,
        actionUsed: false,
        mediaTimeMs: 250,
      },
    })
    expect(player.view()).toMatchObject({ current: ref('intro'), mediaTimeMs: 250, pendingMedia: { mediaRef: 'clip' } })
    expect(player.checkpoint().schemaVersion).toBe(1)
  })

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

  it('follows the fallback when rules make every choice unavailable', () => {
    const film = corridorManifest()
    for (const option of film.flows[0]!.edges.filter(({ kind }) => kind === 'choice')) option.rule = hasKey
    const player = createFilmPlayer(film)
    expect(player.completeMedia(player.view().pendingMedia!)).toBe(true)
    expect(player.view().trail.map(({ ref }) => ref.nodeId)).toEqual(['intro', 'walked', 'hall'])
    expect(player.completeMedia(player.view().pendingMedia!)).toBe(true)
    expect(choices(player)).toEqual(['leave'])
  })

  it('reopens on seek, ignores invalid timestamps, and keeps choices available after playback', () => {
    const film = corridorManifest()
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
    expect(player.completeMedia(ticket)).toBe(false)
    expect(choices(player)).toEqual(['take-key', 'walk-away'])
  })

  it('gives matching continuations priority when no choice is eligible', () => {
    const film = corridorManifest()
    for (const option of film.flows[0]!.edges.filter(({ kind }) => kind === 'choice')) option.rule = hasKey
    const rule: FilmEdge['rule'] = { mode: 'all', checks: [{ variableId: 'hasKey', operator: 'eq', value: false }] }
    film.flows[0]!.edges.push(edge('matched', 'intro', 'took-key', { order: 3, rule }))
    film.flows[0]!.edges.push(edge('later', 'intro', 'walked', { order: 4, rule }))
    const player = createFilmPlayer(film)
    const ticket = player.view().pendingMedia!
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
    for (const option of film.flows[0]!.edges.filter(({ kind }) => kind === 'choice')) option.rule = hasKey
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
    const film = manifest([
      node('intro', { media: { kind: 'video', ref: 'clip' }, choiceWindow: { openAtMs: 100 } }),
    ], [edge('again', 'intro', 'intro', { kind: 'choice' })])
    const player = createFilmPlayer(film)
    const first = player.view().pendingMedia!
    const restarted = createFilmPlayer(film)
    expect(restarted.completeMedia(first)).toBe(false)
    expect(player.completeMedia({ ...first, mediaRef: 'other-media' })).toBe(false)
    expect(player.chooseMedia('again', first, 100)).toBe(true)
    expect(player.completeMedia(first)).toBe(true)
    expect(player.view().pendingMedia?.visit).toBe(2)
    expect(player.completeMedia(first)).toBe(false)
    expect(player.updateMediaTime(first, 5000)).toBe(false)
    expect(player.chooseMedia('again', first, 5000)).toBe(false)
    expect(player.updateMediaTime(player.view().pendingMedia!, 5000)).toBe(true)
    expect(choose(player, 'again')).toBe(false)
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
    const film = manifest([node('start'), node('target')], [edge('locked', 'start', 'target', { rule: hasKey })])
    expect(createFilmPlayer({ ...film, entry: undefined }).view().diagnostic).toEqual({ code: 'missingEntry' })
    expect(createFilmPlayer(film).view().diagnostic).toEqual({ code: 'noAvailableExit', source: ref('start') })
    film.flows[0]!.nodes[0]!.media = { kind: 'video' }
    const player = createFilmPlayer(film)
    expect(player.view().diagnostic).toEqual({ code: 'missingMediaAsset', source: ref('start') })
    expect(player.completeMedia(player.view().pendingMedia!)).toBe(false)
  })

  it('finishes an unnamed terminal video after playback and restores the finished state', () => {
    const film = manifest([node('start'), node('last', {
      media: { kind: 'video', ref: 'last-clip' }, choiceWindow: { openAtMs: 1000 },
    })], [edge('continue', 'start', 'last')])
    expect(validateFilmRelease(film)).toEqual([])
    const player = createFilmPlayer(film)
    expect(player.view().finished).toBeUndefined()
    expect(player.completeMedia(player.view().pendingMedia!)).toBe(true)
    const finished = { finished: true, ending: undefined, diagnostic: undefined, current: ref('last') }
    expect(player.view()).toMatchObject(finished)
    expect(createFilmPlayer(film, { checkpoint: player.checkpoint() }).view()).toMatchObject(finished)
  })

  it('finishes an unnamed text leaf and clears an older dead-end diagnostic on restore', () => {
    const film = manifest([node('last')])
    const player = createFilmPlayer(film)
    expect(player.view()).toMatchObject({ finished: true, diagnostic: undefined })
    const checkpoint = { ...player.checkpoint(), diagnostic: { code: 'noAvailableExit', source: ref('last') } } as const
    expect(createFilmPlayer(film, { checkpoint }).view()).toMatchObject({ finished: true, diagnostic: undefined })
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
