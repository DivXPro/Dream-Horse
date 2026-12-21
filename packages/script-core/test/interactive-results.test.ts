import { expect, test } from 'vitest'
import {
  createDramaSession,
  createInitialDramaSession,
  DramaSnapshotSchema,
  InteractiveChallengeSchema,
  InteractiveFollowUpSchema,
} from '../src/index.js'
import type { DramaDocument, InteractiveChallenge, InteractiveResultRef } from '../src/index.js'

const unlock = {
  kind: 'unlock',
  id: 'keypad',
  label: 'Open the gate',
  openAtMs: 500,
  digits: 4,
  maxAttempts: 3,
  answerHash: `sha256:${'a'.repeat(64)}`,
  successEffects: [{ variableId: 'gateOpen', operation: 'set', value: true }],
  failureEffects: [{ variableId: 'attempts', operation: 'add', value: 1 }],
  lockedEffects: [{ variableId: 'alarm', operation: 'set', value: true }],
} satisfies InteractiveChallenge

const draw = {
  kind: 'draw',
  id: 'pass',
  label: 'Draw a pass',
  openAtMs: 200,
  closeAtMs: 2000,
  timeoutMs: 3000,
  outcomes: [
    { id: 'rare', label: 'Rare', weight: 1, effects: [{ variableId: 'alarm', operation: 'set', value: false }] },
    { id: 'common', label: 'Common', weight: 9 },
  ],
  pity: { variableId: 'misses', afterMisses: 4, outcomeId: 'rare' },
} satisfies InteractiveChallenge

const go: InteractiveResultRef = { kind: 'response', edgeId: 'answer', optionId: 'go' }
const stay: InteractiveResultRef = { kind: 'response', edgeId: 'answer', optionId: 'stay' }

function workshop() {
  const session: DramaDocument = createInitialDramaSession({ dramaId: 'workshop', medium: 'interactive', title: 'Workshop' })
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const addNode = (name: string) => ({
    flowId,
    nodeId: session.addInteractiveNode(flowId, { name, x: 0, y: 0 }).id,
  })
  const origin = addNode('Incoming call')
  const hall = addNode('Hall')
  const deck = addNode('Deck')
  session.upsertInteractiveEdge({
    id: 'answer', from: origin, to: hall, kind: 'choice', label: 'Answer', order: 2,
    followUp: {
      timeoutMs: 3000,
      defaultOptionId: 'stay',
      options: [{ id: 'go', label: 'I will go' }, { id: 'stay', label: 'I will stay' }],
    },
  })
  const flow = () => session.getInteractiveProject()!.flows[0]!
  return { session, flowId, origin, hall, deck, flow }
}

test('workshop fields survive Loro sync and a validated snapshot round trip', () => {
  const { session, origin, hall, deck } = workshop()
  const replica = createDramaSession(session.exportSnapshot())
  const baseline = replica.getVersionBytes()
  const interactionPlugin = {
    id: 'incoming-call-3d', version: '1.1.0', config: { callerName: 'Lin' }, slotBindings: { answer: 'answer' },
  }
  const onAcceptEffects = [{ variableId: 'answered', operation: 'set', value: true }] as const

  session.updateInteractiveNode(origin, { interactionTemplate: 'choice-with-follow-up', interactionPlugin })
  session.updateInteractiveNode(hall, { interactionTemplate: 'unlock', challenge: unlock })
  session.updateInteractiveNode(deck, { interactionTemplate: 'draw', challenge: draw })
  session.updateInteractiveEdge(origin.flowId, 'answer', { onAcceptEffects: [...onAcceptEffects] })
  replica.importUpdate(session.exportUpdateFrom(baseline))

  const restored = createDramaSession(DramaSnapshotSchema.parse(replica.exportSnapshot()))
  const flow = restored.getInteractiveProject()!.flows[0]!
  expect(flow.nodes).toMatchObject([
    { interactionTemplate: 'choice-with-follow-up', interactionPlugin },
    { interactionTemplate: 'unlock', challenge: unlock },
    { interactionTemplate: 'draw', challenge: draw },
  ])
  expect(flow.edges[0]!.onAcceptEffects).toEqual(onAcceptEffects)
  expect(restored.getInteractiveProject()).toEqual(session.getInteractiveProject())
})

test('links, retargets and clears a response route as a single graph edit', () => {
  const { session, flowId, origin, hall, deck, flow } = workshop()
  const replica = createDramaSession(session.exportSnapshot())
  const baseline = replica.getVersionBytes()
  const updates: Uint8Array[] = []
  const stop = session.subscribeLocalUpdates((update) => updates.push(update))

  session.recordInteractiveEdit(() => session.setInteractiveResultTarget(origin, go, deck))
  stop()
  expect(updates).toHaveLength(1)
  const result = flow().edges[1]!
  const response = () => flow().edges[0]!.followUp!.options[0]!
  expect(result).toMatchObject({ from: origin, to: deck, kind: 'result', label: 'I will go', order: 3 })
  expect(response()).toEqual({ id: 'go', label: 'I will go', resultEdgeId: result.id })
  replica.importUpdate(session.exportUpdateFrom(baseline))
  expect(replica.getInteractiveProject()).toEqual(session.getInteractiveProject())

  const effects = [{ variableId: 'visits', operation: 'add', value: 1 }] as const
  session.updateInteractiveEdge(flowId, result.id, { effects: [...effects] })
  session.recordInteractiveEdit(() => session.setInteractiveResultTarget(origin, go, hall))
  expect(flow().edges[1]).toEqual({ ...result, to: hall, effects })
  expect(response().resultEdgeId).toBe(result.id)
  session.recordInteractiveEdit(() => session.setInteractiveResultTarget(origin, go, undefined))
  expect(flow().edges.map(({ id }) => id)).toEqual(['answer'])
  expect(response()).toEqual({ id: 'go', label: 'I will go' })
  expect(session.interactiveHistory.undo()).toBe(true)
  expect(flow().edges[1]).toEqual({ ...result, to: hall, effects })
  expect(response().resultEdgeId).toBe(result.id)
  expect(session.interactiveHistory.redo()).toBe(true)
  expect(response().resultEdgeId).toBeUndefined()
})

test('deleting a result edge in the graph clears its response and is undoable in the same edit', () => {
  const { session, flowId, origin, deck, flow } = workshop()
  session.setInteractiveResultTarget(origin, go, deck)
  const edgeId = flow().edges[1]!.id
  const before = session.getInteractiveProject()

  session.recordInteractiveEdit(() => session.removeInteractiveEdge(flowId, edgeId))
  expect(flow().edges).toHaveLength(1)
  expect(flow().edges[0]!.followUp!.options[0]).not.toHaveProperty('resultEdgeId')
  expect(session.interactiveHistory.undo()).toBe(true)
  expect(session.getInteractiveProject()).toEqual(before)
})

test('creating a response route after clearing it starts with fresh edge effects', () => {
  const { session, flowId, origin, hall, deck, flow } = workshop()
  session.setInteractiveResultTarget(origin, go, deck)
  session.updateInteractiveEdge(flowId, flow().edges[1]!.id, {
    effects: [{ variableId: 'visits', operation: 'add', value: 1 }],
  })

  session.setInteractiveResultTarget(origin, go, undefined)
  session.setInteractiveResultTarget(origin, go, hall)

  expect(flow().edges[1]).toMatchObject({ kind: 'result', to: hall })
  expect(flow().edges[1]).not.toHaveProperty('effects')
})

test('persists the incomplete draw route separately and removes it when the draw becomes required', () => {
  const { session, deck, hall, origin } = workshop()
  const challenge = {
    ...draw, allowIncomplete: true, fixedOutcomeId: 'rare',
    outcomes: [{ ...draw.outcomes[0]!, imageRef: 'rare-image' }, draw.outcomes[1]!],
  }
  session.updateInteractiveNode(deck, { challenge })
  session.upsertInteractiveEdge({ id: 'onward', from: deck, to: hall, kind: 'continue', label: 'Continue', order: 0 })
  session.setInteractiveResultTarget(deck, { kind: 'draw-incomplete' }, origin)

  const restored = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
  const flow = () => restored.getInteractiveProject()!.flows[0]!
  const saved = flow().nodes.find(({ id }) => id === deck.nodeId)?.challenge
  expect(saved).toMatchObject({ ...challenge, incompleteResultEdgeId: expect.any(String) })
  expect(flow().edges).toContainEqual(expect.objectContaining({ from: deck, to: origin, kind: 'result' }))

  restored.updateInteractiveNode(deck, { challenge: { ...challenge, allowIncomplete: false } })
  expect(flow().nodes.find(({ id }) => id === deck.nodeId)?.challenge).not.toHaveProperty('incompleteResultEdgeId')
  expect(flow().edges.filter(({ from }) => from.nodeId === deck.nodeId)).toMatchObject([{ id: 'onward', kind: 'continue' }])
})

test('validates the selected fixed outcome and reads both manual and legacy follow-ups', () => {
  expect(InteractiveChallengeSchema.safeParse({ ...draw, fixedOutcomeId: 'missing' }).error?.issues)
    .toContainEqual(expect.objectContaining({ path: ['fixedOutcomeId'] }))
  const options = [{ id: 'go', label: 'Go' }]
  expect(InteractiveFollowUpSchema.parse({ options })).toEqual({ options })
  expect(InteractiveFollowUpSchema.parse({ options, timeoutMs: 6000, defaultOptionId: 'go' }))
    .toEqual({ options, timeoutMs: 6000, defaultOptionId: 'go' })
})

test('persists unlock and draw links and clears the binding when a graph target is removed', () => {
  const { session, origin, hall, deck } = workshop()
  const destination = session.addInteractiveFlow('Guard post')
  const guard = session.addInteractiveNode(destination.id, { name: 'Guard', x: 0, y: 0 })
  const jump = session.addInteractiveJumpNode(hall.flowId, {
    x: 200, y: 0, jumpTarget: { flowId: destination.id, nodeId: guard.id },
  })
  const jumpRef = { flowId: hall.flowId, nodeId: jump.id }
  session.updateInteractiveNode(hall, { interactionTemplate: 'unlock', challenge: unlock })
  session.updateInteractiveNode(deck, { interactionTemplate: 'draw', challenge: draw })
  session.setInteractiveResultTarget(hall, { kind: 'unlock-success' }, deck)
  session.setInteractiveResultTarget(hall, { kind: 'unlock-locked' }, jumpRef)
  session.setInteractiveResultTarget(deck, { kind: 'draw', outcomeId: 'rare' }, origin)

  const snapshot = DramaSnapshotSchema.parse(session.exportSnapshot())
  const restored = createDramaSession(snapshot)
  const flow = () => restored.getInteractiveProject()!.flows[0]!
  const keypad = flow().nodes[1]!.challenge
  const cards = flow().nodes[2]!.challenge
  expect(keypad).toMatchObject({
    ...unlock, successResultEdgeId: expect.any(String), lockedResultEdgeId: expect.any(String),
  })
  expect(cards).toMatchObject({ ...draw, outcomes: [
    { ...draw.outcomes[0], resultEdgeId: expect.any(String) }, draw.outcomes[1],
  ] })
  if (keypad?.kind !== 'unlock' || cards?.kind !== 'draw') throw new Error('Expected unlock and draw challenges')
  expect(flow().edges.find(({ id }) => id === keypad.successResultEdgeId)).toMatchObject({ from: hall, to: deck, kind: 'result' })
  expect(flow().edges.find(({ id }) => id === keypad.lockedResultEdgeId)).toMatchObject({ from: hall, to: jumpRef, kind: 'result' })
  expect(flow().edges.find(({ id }) => id === cards.outcomes[0]!.resultEdgeId)).toMatchObject({ from: deck, to: origin, kind: 'result' })

  restored.recordInteractiveEdit(() => restored.removeInteractiveFlow(destination.id))
  expect(flow().nodes[1]!.challenge).not.toHaveProperty('lockedResultEdgeId')
  expect(flow().nodes[1]!.challenge).toHaveProperty('successResultEdgeId', keypad.successResultEdgeId)
  expect(flow().edges.map(({ id }) => id)).not.toContain(keypad.lockedResultEdgeId)
  expect(restored.interactiveHistory.undo()).toBe(true)
  expect(restored.exportSnapshot()).toEqual(snapshot)
})

test('removing a reply or its main choice removes its independent result edge', () => {
  const { session, flowId, origin, deck, flow } = workshop()
  session.setInteractiveResultTarget(origin, go, deck)
  session.setInteractiveResultTarget(origin, stay, origin)
  const followUp = flow().edges[0]!.followUp!
  const remaining = followUp.options[1]!

  session.updateInteractiveEdge(flowId, 'answer', { followUp: { ...followUp, options: [remaining] } })
  expect(flow().edges.map(({ id }) => id)).toEqual(['answer', remaining.resultEdgeId])
  session.removeInteractiveEdge(flowId, 'answer')
  expect(flow().edges).toEqual([])
})

test('concurrent routes for distinct replies merge alongside a follow-up text edit', () => {
  const { session, origin, hall, deck } = workshop()
  const base = session.exportSnapshot()
  const left = createDramaSession(base)
  const right = createDramaSession(base)
  const version = left.getVersionBytes()

  left.setInteractiveResultTarget(origin, go, deck)
  right.setInteractiveResultTarget(origin, stay, hall)
  const followUp = right.getInteractiveProject()!.flows[0]!.edges[0]!.followUp!
  right.updateInteractiveEdge(origin.flowId, 'answer', { followUp: { ...followUp, prompt: 'Where next?' } })
  const leftUpdate = left.exportUpdateFrom(version)
  const rightUpdate = right.exportUpdateFrom(version)
  left.importUpdate(rightUpdate)
  right.importUpdate(leftUpdate)

  expect(left.getInteractiveProject()).toEqual(right.getInteractiveProject())
  const { edges } = left.getInteractiveProject()!.flows[0]!
  expect(edges).toHaveLength(3)
  expect(edges[0]!.followUp!.prompt).toBe('Where next?')
  const [goReply, stayReply] = edges[0]!.followUp!.options
  expect(edges.find(({ id }) => id === goReply!.resultEdgeId)?.to).toEqual(deck)
  expect(edges.find(({ id }) => id === stayReply!.resultEdgeId)?.to).toEqual(hall)
})

test('saving older follow-up text keeps a route received while editing', () => {
  const { session, origin, deck, flow } = workshop()
  const draft = flow().edges[0]!.followUp!
  const snapshot = session.exportSnapshot()
  const editor = createDramaSession(snapshot)
  const replica = createDramaSession(snapshot)
  const version = replica.getVersionBytes()
  replica.setInteractiveResultTarget(origin, go, deck)
  editor.importUpdate(replica.exportUpdateFrom(version))
  expect(editor.getInteractiveProject()!.flows[0]!.edges).toHaveLength(2)

  editor.updateInteractiveEdge(origin.flowId, 'answer', { followUp: { ...draft, prompt: 'Where next?' } })

  const { edges } = editor.getInteractiveProject()!.flows[0]!
  expect(edges).toHaveLength(2)
  expect(edges[0]!.followUp).toMatchObject({
    prompt: 'Where next?',
    options: [{ id: 'go', resultEdgeId: edges[1]!.id }, { id: 'stay' }],
  })
  expect(edges[1]!.to).toEqual(deck)
})

test('saving an older follow-up text draft does not resurrect a deleted route', () => {
  const { session, origin, deck, flow } = workshop()
  session.setInteractiveResultTarget(origin, go, deck)
  const draft = flow().edges[0]!.followUp!
  const snapshot = session.exportSnapshot()
  const editor = createDramaSession(snapshot)
  const replica = createDramaSession(snapshot)
  const version = replica.getVersionBytes()

  replica.setInteractiveResultTarget(origin, go, undefined)
  editor.importUpdate(replica.exportUpdateFrom(version))
  expect(editor.getInteractiveProject()!.flows[0]!.edges).toHaveLength(1)

  editor.updateInteractiveEdge(origin.flowId, 'answer', { followUp: { ...draft, prompt: 'Where next?' } })

  const { edges } = editor.getInteractiveProject()!.flows[0]!
  expect(edges).toHaveLength(1)
  expect(edges[0]!.followUp!.options[0]).not.toHaveProperty('resultEdgeId')
})

test('saving an older unlock draft does not resurrect a deleted route', () => {
  const { session, hall, deck, flow } = workshop()
  session.updateInteractiveNode(hall, { interactionTemplate: 'unlock', challenge: unlock })
  session.setInteractiveResultTarget(hall, { kind: 'unlock-success' }, deck)
  const draft = flow().nodes[1]!.challenge
  if (draft?.kind !== 'unlock') throw new Error('Expected unlock challenge')
  const snapshot = session.exportSnapshot()
  const editor = createDramaSession(snapshot)
  const replica = createDramaSession(snapshot)
  const version = replica.getVersionBytes()

  replica.setInteractiveResultTarget(hall, { kind: 'unlock-success' }, undefined)
  editor.importUpdate(replica.exportUpdateFrom(version))
  expect(editor.getInteractiveProject()!.flows[0]!.nodes[1]!.challenge).not.toHaveProperty('successResultEdgeId')

  editor.updateInteractiveNode(hall, { challenge: { ...draft, label: 'Changed after deletion' } })

  const restored = editor.getInteractiveProject()!.flows[0]!
  expect(restored.nodes[1]!.challenge).not.toHaveProperty('successResultEdgeId')
  expect(restored.edges.map(({ id }) => id)).toEqual(['answer'])
})

test('adopts inline result links from an upsert without a prior clear', () => {
  const { session, origin, hall, deck, flow } = workshop()
  session.setInteractiveResultTarget(origin, go, deck)
  const resultEdgeId = flow().edges[1]!.id

  session.upsertInteractiveEdge({
    id: 'imported',
    from: origin,
    to: hall,
    kind: 'choice',
    label: 'Imported',
    order: 4,
    followUp: {
      timeoutMs: 3000,
      defaultOptionId: 'take',
      options: [{ id: 'take', label: 'Take it', resultEdgeId }],
    },
  })

  expect(flow().edges.find(({ id }) => id === 'imported')!.followUp!.options[0]!.resultEdgeId).toBe(resultEdgeId)
})

test('concurrent links for the same reply converge on a single result edge', () => {
  const { session, origin, hall, deck } = workshop()
  const base = session.exportSnapshot()
  const left = createDramaSession(base)
  const right = createDramaSession(base)
  const version = left.getVersionBytes()
  left.setInteractiveResultTarget(origin, go, hall)
  right.setInteractiveResultTarget(origin, go, deck)
  const leftUpdate = left.exportUpdateFrom(version)
  const rightUpdate = right.exportUpdateFrom(version)

  left.importUpdate(rightUpdate)
  right.importUpdate(leftUpdate)

  expect(left.getInteractiveProject()).toEqual(right.getInteractiveProject())
  const { edges } = left.getInteractiveProject()!.flows[0]!
  expect(edges).toHaveLength(2)
  expect(edges[0]!.followUp!.options[0]!.resultEdgeId).toBe(edges[1]!.id)
  expect([hall, deck]).toContainEqual(edges[1]!.to)
})

test('rejects a missing result, foreign choice or missing destination before changing the graph', () => {
  const { session, origin, hall, deck } = workshop()
  const before = session.exportSnapshot()

  expect(() => session.setInteractiveResultTarget(origin, { kind: 'unlock-success' }, deck)).toThrow('unlock')
  expect(() => session.setInteractiveResultTarget(origin, { ...go, optionId: 'absent' }, deck)).toThrow('response')
  expect(() => session.setInteractiveResultTarget(hall, go, deck)).toThrow('choice')
  expect(() => session.setInteractiveResultTarget(origin, go, { ...deck, nodeId: 'absent' })).toThrow('not found')
  expect(session.exportSnapshot()).toEqual(before)
})
