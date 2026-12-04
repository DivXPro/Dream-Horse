import { expect, test } from 'vitest'
import {
  appendBlocks,
  createDramaSession,
  createInitialDramaSession,
  createMemoryEntityDictionary,
  createScene,
  deleteEpisode,
  DramaSnapshotSchema,
  INTERACTIVE_SCRIPT_ID,
  updateBlockText,
} from '../src/index.js'
import type { InteractiveAction, InteractiveEdge, InteractiveNode, InteractiveNodePatch, NodeRef } from '../src/index.js'

function newProject() {
  return createInitialDramaSession({ dramaId: 'ferry', medium: 'interactive', title: 'Last Ferry' })
}

function refFor(flowId: string, node: InteractiveNode): NodeRef {
  return { flowId, nodeId: node.id }
}

test('new interactive projects start with one empty flow and one empty screenplay', () => {
  const session = newProject()
  expect(session.getInteractiveProject()).toEqual({
    variables: [],
    flows: [{ id: expect.any(String), name: 'Last Ferry', variables: [], nodes: [], edges: [] }],
  })
  expect(session.getEpisodeIds()).toEqual([INTERACTIVE_SCRIPT_ID])
  expect(session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)).toEqual([])
})

test('a newly published graph snapshot reseeds the same update baseline', () => {
  const session = newProject()
  const replica = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
  expect(replica.getVersionBytes()).toEqual(session.getVersionBytes())
})

test('deleting a flow removes its scene data and cross-flow references as one undoable edit', () => {
  const session = newProject()
  const removed = session.getInteractiveProject()!.flows[0]!
  const kept = session.addInteractiveFlow('Dock')
  const start = session.addInteractiveNode(removed.id, { name: 'Start', x: 0, y: 0 })
  const end = session.addInteractiveNode(kept.id, { name: 'End', x: 0, y: 0 })
  const entry = refFor(removed.id, start)
  const destination = refFor(kept.id, end)
  const jump = session.addInteractiveJumpNode(kept.id, { jumpTarget: entry, x: 200, y: 0 })
  const jumpRef = { flowId: kept.id, nodeId: jump.id }
  session.setInteractiveEntry(entry)
  session.updateInteractiveOutline('The last ferry departs at midnight.')
  session.upsertInteractiveEdge({ id: 'direct', from: destination, to: entry, kind: 'choice', label: 'Back', order: 0 })
  session.upsertInteractiveEdge({ id: 'jump', from: destination, to: jumpRef, kind: 'continue', label: '', order: 1 })
  session.upsertInteractiveEdge({ id: 'stay', from: destination, to: destination, kind: 'choice', label: 'Stay', order: 2 })
  session.upsertProductionRoll({ id: 'removed_roll', episodeId: INTERACTIVE_SCRIPT_ID, sceneId: start.sceneId, order: 0, createdAt: 0 })
  const snapshot = DramaSnapshotSchema.parse(session.exportSnapshot())
  const editor = createDramaSession(snapshot)
  const replica = createDramaSession(snapshot)
  const before = editor.getInteractiveProject()
  const beforeBlocks = editor.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)
  const baseline = replica.getVersionBytes()

  editor.recordInteractiveEdit(() => editor.removeInteractiveFlow(removed.id))
  const after = editor.getInteractiveProject()
  expect(after).toMatchObject({
    outline: 'The last ferry departs at midnight.',
    flows: [{ id: kept.id, nodes: [end], edges: [{ id: 'stay' }] }],
  })
  expect(after?.entry).toBeUndefined()
  expect(editor.getScene(start.sceneId)).toBeUndefined()
  expect(editor.getProductionRollsByScene(start.sceneId)).toEqual([])
  expect(editor.getScene(end.sceneId)).toBeDefined()
  replica.importUpdate(editor.exportUpdateFrom(baseline))
  expect(replica.getInteractiveProject()).toEqual(after)
  expect(replica.getScene(start.sceneId)).toBeUndefined()
  expect(editor.interactiveHistory.undo()).toBe(true)
  expect(editor.getInteractiveProject()).toEqual(before)
  expect(editor.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)).toEqual(beforeBlocks)
  expect(editor.getProductionRollsByScene(start.sceneId)).toHaveLength(1)
  expect(editor.interactiveHistory.redo()).toBe(true)
  expect(editor.getInteractiveProject()).toEqual(after)
})

test('deleting the last legacy flow keeps its inherited project outline', () => {
  const snapshot = newProject().exportSnapshot()
  const session = createDramaSession(DramaSnapshotSchema.parse({
    ...snapshot,
    interactiveProject: {
      variables: [],
      flows: [{ id: 'warehouse', name: 'Warehouse', outline: 'Look for the key.', variables: [], nodes: [], edges: [] }],
    },
  }))

  session.removeInteractiveFlow('warehouse')

  expect(session.getInteractiveProject()).toEqual({ variables: [], outline: 'Look for the key.', flows: [] })
})

test('flow history undoes and redoes creation of the first node and its scene', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const node = session.recordInteractiveEdit(() => session.addInteractiveNode(flowId, { name: 'Start', x: 0, y: 0 }))
  const nodes = () => session.getInteractiveProject()!.flows[0]!.nodes
  expect(session.interactiveHistory.undo()).toBe(true)
  expect(nodes()).toEqual([])
  expect(session.getScene(node.sceneId)).toBeUndefined()
  expect(session.interactiveHistory.redo()).toBe(true)
  expect(nodes()).toEqual([node])
  expect(session.getScene(node.sceneId)).toBeDefined()
})

test('flow history restores a deleted node, its screenplay and incident connections together', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const start = session.addInteractiveNode(flowId, { name: 'Start', x: 0, y: 0 })
  const end = session.addInteractiveNode(flowId, { name: 'End', x: 200, y: 0 })
  const destination = refFor(flowId, end)
  const edge: InteractiveEdge = {
    id: 'route', from: refFor(flowId, start), to: destination, kind: 'choice', label: 'Go', order: 0,
  }
  session.upsertInteractiveEdge(edge)
  const before = session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)

  expect(session.interactiveHistory.canUndo()).toBe(false)
  session.recordInteractiveEdit(() => session.removeInteractiveNode(destination))
  session.updateInteractiveOutline('Keep the outline edit')
  expect(session.getScene(end.sceneId)).toBeUndefined()
  expect(session.interactiveHistory.undo()).toBe(true)
  expect(session.getInteractiveProject()).toMatchObject({
    outline: 'Keep the outline edit',
    flows: [{ nodes: [start, end], edges: [edge] }],
  })
  expect(session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)).toEqual(before)
  expect(session.interactiveHistory.canUndo()).toBe(false)
  expect(session.undo()).toBe(true)
  expect(session.getInteractiveProject()?.outline).toBeUndefined()
  expect(session.getScene(end.sceneId)).toBeDefined()
  expect(session.interactiveHistory.redo()).toBe(true)
  expect(session.getInteractiveProject()?.flows[0]).toMatchObject({ nodes: [start], edges: [] })
  expect(session.getScene(end.sceneId)).toBeUndefined()
})

test('flow history moves several nodes at once and drops redo after a new edit', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const start = session.addInteractiveNode(flowId, { name: 'Start', x: 0, y: 0 })
  const end = session.addInteractiveNode(flowId, { name: 'End', x: 200, y: 0 })
  const positions = [{ id: start.id, x: 10, y: 20 }, { id: end.id, x: 210, y: 20 }]
  const nodes = () => session.getInteractiveProject()!.flows[0]!.nodes

  session.recordInteractiveEdit(() => session.moveInteractiveNodes(flowId, positions))
  expect(nodes()).toMatchObject(positions)
  expect(session.interactiveHistory.undo()).toBe(true)
  expect(nodes()).toEqual([start, end])
  expect(session.interactiveHistory.canUndo()).toBe(false)
  session.recordInteractiveEdit(() => session.moveInteractiveNodes(flowId, [positions[0]!]))
  expect(session.interactiveHistory.canRedo()).toBe(false)
  expect(nodes()).toMatchObject([positions[0], end])
})

test.each(['film', 'series'] as const)('new %s drafts retain their existing screenplay structure', (medium) => {
  const session = createInitialDramaSession({ dramaId: 'ferry', medium, title: 'Last Ferry' })
  expect(session.getInteractiveProject()).toBeUndefined()
  expect(session.exportSnapshot()).not.toHaveProperty('interactiveProject')
  expect(session.getEpisodeBlocks(session.getEpisodeIds()[0]!).map(({ type }) => type))
    .toEqual(['sceneHeading', 'action'])
})

test('legacy snapshots retain their saved text and omit the graph field', () => {
  const stored = DramaSnapshotSchema.parse({
    dramaId: 'legacy',
    episodes: {
      script: {
        episodeId: 'script',
        title: 'Legacy text',
        blocks: [{ type: 'action', blockId: 'legacy_action', text: 'The ferry leaves.' }],
      },
    },
  })
  const session = createDramaSession(stored)
  expect(session.getInteractiveProject()).toBeUndefined()
  expect(session.getBlockText('legacy_action')).toBe('The ferry leaves.')
  expect(session.exportSnapshot()).not.toHaveProperty('interactiveProject')
})

test('creating a node and its scene emits one update', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const replica = createDramaSession(session.exportSnapshot())
  const updates: Uint8Array[] = []
  const stop = session.subscribeLocalUpdates((update) => updates.push(update))
  const node = session.addInteractiveNode(flowId, { name: 'Warehouse', x: 12, y: -4 })
  stop()

  expect(updates).toHaveLength(1)
  replica.importUpdate(updates[0]!)
  expect(replica.getInteractiveProject()?.flows[0]?.nodes).toEqual([node])
  expect(node.media).toEqual({ kind: 'video' })
  expect(node).toMatchObject({ interactionTemplate: 'choice', choiceWindow: { openAtMs: 1000 } })
  expect(replica.getScene(node.sceneId)?.episodeId).toBe(INTERACTIVE_SCRIPT_ID)
  expect(replica.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)).toMatchObject([
    { type: 'sceneHeading', sceneId: node.sceneId, text: '' },
    { type: 'action', text: '' },
  ])
})

test('an explicit video selection survives sync and snapshots alongside a legacy binding', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const node = session.addInteractiveNode(flowId, { name: 'Warehouse', x: 0, y: 0 })
  const ref = refFor(flowId, node)
  const replica = createDramaSession(session.exportSnapshot())
  const baseline = replica.getVersionBytes()
  const media = {
    kind: 'video' as const,
    assetId: 'legacy_take',
    selectedVideo: { dramaId: 'another_drama', assetId: 'library_take', title: 'Night exterior' },
  }
  session.updateInteractiveNode(ref, { media })
  replica.importUpdate(session.exportUpdateFrom(baseline))

  expect(replica.getInteractiveProject()?.flows[0]?.nodes[0]?.media).toEqual(media)
  const restored = createDramaSession(DramaSnapshotSchema.parse(replica.exportSnapshot()))
  expect(restored.getInteractiveProject()?.flows[0]?.nodes[0]?.media).toEqual(media)
})

test('persists cross-flow references without creating or owning screenplay scenes', () => {
  const session = newProject()
  const source = session.getInteractiveProject()!.flows[0]!
  const destination = session.addInteractiveFlow('Pier')
  const arrival = session.addInteractiveNode(destination.id, { name: 'Arrival', x: 0, y: 0 })
  const departure = session.addInteractiveNode(destination.id, { name: 'Departure', x: 200, y: 0 })
  const arrivalRef = refFor(destination.id, arrival)
  const departureRef = refFor(destination.id, departure)
  const blocks = session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)
  const jump = session.addInteractiveJumpNode(source.id, { jumpTarget: arrivalRef, x: 100, y: 0 })
  const jumpRef = { flowId: source.id, nodeId: jump.id }
  expect(session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)).toEqual(blocks)
  expect(() => session.setInteractiveEntry(jumpRef)).toThrow()
  expect(() => session.addInteractiveJumpNode(destination.id, { jumpTarget: arrivalRef, x: 0, y: 0 })).toThrow()
  expect(() => session.upsertInteractiveEdge({
    id: 'invalid', from: jumpRef, to: departureRef, label: 'Continue', kind: 'continue', order: 0,
  })).toThrow()
  session.updateInteractiveJumpTarget(jumpRef, departureRef)
  session.updateInteractiveNode(departureRef, { name: 'Board the ferry' })
  const restored = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
  expect(restored.getInteractiveProject()?.flows[0]?.nodes).toEqual([
    { ...jump, name: 'Board the ferry', jumpTarget: departureRef },
  ])
  restored.removeInteractiveNode(jumpRef)
  expect(restored.getScene(departure.sceneId)).toBeDefined()
  expect(restored.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)).toEqual(blocks)
})

test('syncs and restores the project outline across flows', () => {
  const session = newProject()
  session.addInteractiveFlow('Pier')
  const replica = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
  const baseline = replica.getVersionBytes()
  const outline = '# Last Ferry\n\nFind the key and catch the ferry.'

  session.updateInteractiveOutline(outline)
  replica.importUpdate(session.exportUpdateFrom(baseline))
  const restored = createDramaSession(DramaSnapshotSchema.parse(replica.exportSnapshot()))

  expect(restored.getInteractiveProject()?.outline).toBe(outline)
  expect(restored.getInteractiveProject()?.flows).toHaveLength(2)
})

test('reads legacy flow outlines as one document and preserves an explicit clear', () => {
  const snapshot = newProject().exportSnapshot()
  const legacy = {
    ...snapshot,
    interactiveProject: {
      variables: [],
      flows: [
        { id: 'warehouse', name: 'Warehouse', outline: 'Look for the key.', variables: [], nodes: [], edges: [] },
        { id: 'pier', name: 'Pier', outline: '- Board the ferry', variables: [], nodes: [], edges: [] },
      ],
    },
  }
  const session = createDramaSession(DramaSnapshotSchema.parse(legacy))

  expect(session.getInteractiveProject()?.outline).toBe('## Warehouse\n\nLook for the key.\n\n## Pier\n\n- Board the ferry')
  expect(session.getInteractiveProject()?.flows[0]).not.toHaveProperty('outline')
  expect(session.exportSnapshot().interactiveProject).toEqual(legacy.interactiveProject)

  const replica = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
  const baseline = replica.getVersionBytes()
  session.updateInteractiveOutline('')
  replica.importUpdate(session.exportUpdateFrom(baseline))
  expect(replica.getInteractiveProject()?.outline).toBe('')
  expect(createDramaSession(DramaSnapshotSchema.parse(replica.exportSnapshot())).getInteractiveProject()?.outline).toBe('')
})

test('concurrent first saves do not duplicate the project outline', () => {
  const snapshot = newProject().exportSnapshot()
  const browser = createDramaSession(snapshot)
  const agent = createDramaSession(snapshot)
  const baseline = browser.getVersionBytes()
  const outline = 'Find the key and board the ferry.'

  browser.updateInteractiveOutline(outline)
  agent.updateInteractiveOutline(outline)
  const agentUpdate = agent.exportUpdateFrom(baseline)
  agent.importUpdate(browser.exportUpdateFrom(baseline))
  browser.importUpdate(agentUpdate)

  expect(browser.getInteractiveProject()?.outline).toBe(outline)
  expect(agent.getInteractiveProject()?.outline).toBe(outline)
})

test('round-trips a video choice window through Loro updates and snapshots', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const node = session.addInteractiveNode(flowId, { name: 'Warehouse', x: 12, y: -4 })
  const ref = refFor(flowId, node)
  const replica = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
  const baseline = replica.getVersionBytes()
  const choiceWindow = { openAtMs: 1_500, closeAtMs: 3_750 }

  session.updateInteractiveNode(ref, { media: { kind: 'video' }, choiceWindow })
  replica.importUpdate(session.exportUpdateFrom(baseline))
  expect(replica.getInteractiveProject()?.flows[0]?.nodes[0]?.choiceWindow).toEqual(choiceWindow)
  const restored = createDramaSession(DramaSnapshotSchema.parse(replica.exportSnapshot()))
  expect(restored.getInteractiveProject()?.flows[0]?.nodes[0]?.choiceWindow).toEqual(choiceWindow)

  restored.updateInteractiveNode(ref, { choiceWindow: undefined })
  expect(restored.getInteractiveProject()?.flows[0]?.nodes[0]).not.toHaveProperty('choiceWindow')
})

test('saves, edits and removes a video action through Loro updates and snapshots', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const node = session.addInteractiveNode(flowId, { name: 'Warehouse', x: 12, y: -4 })
  const ref = refFor(flowId, node)
  const replica = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
  const baseline = replica.getVersionBytes()
  const action = {
    id: 'pick-key', label: 'Pick up key', openAtMs: 500, closeAtMs: 1500,
    rule: { mode: 'all', checks: [{ variableId: 'key', operator: 'eq', value: false }] },
    effects: [{ variableId: 'key', operation: 'set', value: true }],
  } satisfies InteractiveAction

  expect(() => session.updateInteractiveNode(ref, { action: { ...action, closeAtMs: 500 } })).toThrow()
  session.updateInteractiveNode(ref, { action })
  replica.importUpdate(session.exportUpdateFrom(baseline))
  const restored = createDramaSession(DramaSnapshotSchema.parse(replica.exportSnapshot()))
  const readAction = () => restored.getInteractiveProject()?.flows[0]?.nodes[0]?.action
  expect(readAction()).toEqual(action)

  restored.updateInteractiveNode(ref, { action: { ...action, closeAtMs: undefined, rule: undefined } })
  expect(DramaSnapshotSchema.parse(restored.exportSnapshot()).interactiveProject?.flows[0]?.nodes[0]?.action)
    .toEqual({ id: 'pick-key', label: 'Pick up key', openAtMs: 500, effects: action.effects })
  restored.updateInteractiveNode(ref, { action: undefined })
  expect(readAction()).toBeUndefined()
})

test('syncs, restores and resets an interactive node border color', () => {
  const draft = newProject()
  const flowId = draft.getInteractiveProject()!.flows[0]!.id
  const node = draft.addInteractiveNode(flowId, { name: 'Warehouse', x: 12, y: -4 })
  const ref = refFor(flowId, node)
  const snapshot = DramaSnapshotSchema.parse(draft.exportSnapshot())
  const session = createDramaSession(snapshot)
  const replica = createDramaSession(snapshot)
  const baseline = replica.getVersionBytes()

  expect(() => session.updateInteractiveNode(ref, { borderColor: 'red' })).toThrow()
  session.updateInteractiveNode(ref, { borderColor: '#14b8a6' })
  replica.importUpdate(session.exportUpdateFrom(baseline))
  const restored = createDramaSession(DramaSnapshotSchema.parse(replica.exportSnapshot()))
  expect(restored.getInteractiveProject()?.flows[0]?.nodes[0]?.borderColor).toBe('#14b8a6')

  const beforeReset = replica.getVersionBytes()
  replica.updateInteractiveNode(ref, { borderColor: undefined })
  session.importUpdate(replica.exportUpdateFrom(beforeReset))
  expect(session.getInteractiveProject()?.flows[0]?.nodes[0]).not.toHaveProperty('borderColor')
})

test.each([
  { openAtMs: -1 },
  { openAtMs: 0.5 },
  { openAtMs: 1500, closeAtMs: 1500 },
  { openAtMs: 1500, closeAtMs: 1499 },
])('rejects an invalid choice window %o before changing the node', (choiceWindow) => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const node = session.addInteractiveNode(flowId, { name: 'Warehouse', x: 12, y: -4 })
  expect(() => session.updateInteractiveNode(refFor(flowId, node), { choiceWindow })).toThrow()
  expect(session.getInteractiveProject()?.flows[0]?.nodes[0]).toEqual(node)
})

test.each([[1, 2], [2, 1]])('merges a concurrent scene append and graph node creation (%i, %i)', (writerPeer, graphPeer) => {
  const draft = newProject()
  const flowId = draft.getInteractiveProject()!.flows[0]!.id
  const opening = draft.addInteractiveNode(flowId, { name: 'Warehouse', x: 0, y: 0 })
  const snapshot = draft.exportSnapshot()
  const writer = createDramaSession(snapshot)
  const graph = createDramaSession(snapshot)
  writer.getEditorBinding(INTERACTIVE_SCRIPT_ID).doc.setPeerId(writerPeer)
  graph.getEditorBinding(INTERACTIVE_SCRIPT_ID).doc.setPeerId(graphPeer)
  const dictionary = createMemoryEntityDictionary()
  const baseline = writer.getVersionBytes()
  const action = appendBlocks(writer, dictionary, {
    sceneId: opening.sceneId,
    blocks: [{ type: 'action', text: 'A door opens.' }],
  })
  if (!action.ok) throw new Error(action.code)
  const [blockId] = action.value.blockIds
  const arrival = graph.addInteractiveNode(flowId, { name: 'Deck', x: 50, y: 0 })
  const textUpdate = writer.exportUpdateFrom(baseline)
  const graphUpdate = graph.exportUpdateFrom(baseline)
  writer.importUpdate(graphUpdate)
  graph.importUpdate(textUpdate)

  expect(writer.exportSnapshot()).toEqual(graph.exportSnapshot())
  for (const session of [writer, createDramaSession(writer.exportSnapshot())]) {
    expect(session.getSceneProjection(dictionary, opening.sceneId)?.blockIds).toContain(blockId)
    expect(session.getSceneProjection(dictionary, arrival.sceneId)?.blockIds).not.toContain(blockId)
  }
})

test('standalone scene creation in an interactive graph leaves the screenplay and set catalog intact', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const node = session.addInteractiveNode(flowId, { name: 'Warehouse', x: 0, y: 0 })
  const dictionary = createMemoryEntityDictionary()
  const before = session.exportSnapshot()
  const input = {
    episodeId: INTERACTIVE_SCRIPT_ID,
    afterSceneId: node.sceneId,
    reuseEmptyOpening: true,
    heading: { intExt: 'EXT', timeOfDay: 'NIGHT', set: 'Deck' },
  } as const

  expect(createScene(session, input, dictionary)).toEqual({ ok: false, code: 'INVALID_INPUT' })
  expect(dictionary.getSets()).toEqual([])
  expect(session.exportSnapshot()).toEqual(before)
})

test('an Agent-style scene command can fill the existing blank graph heading', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const node = session.addInteractiveNode(flowId, { name: 'Warehouse', x: 0, y: 0 })
  const dictionary = createMemoryEntityDictionary()

  const result = createScene(session, {
    episodeId: INTERACTIVE_SCRIPT_ID,
    reuseEmptyOpening: true,
    heading: { intExt: 'EXT', timeOfDay: 'NIGHT', set: 'Deck' },
  }, dictionary)

  expect(result).toEqual({ ok: true, value: node.sceneId })
  expect(session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)).toMatchObject([
    { type: 'sceneHeading', sceneId: node.sceneId, intExt: 'EXT', timeOfDay: 'NIGHT' },
    { type: 'action', text: '' },
  ])
  expect(session.getInteractiveProject()?.flows[0]?.nodes).toEqual([node])
})

test('the graph screenplay is not deletable like an episode', () => {
  const session = newProject()
  const before = session.exportSnapshot()
  expect(() => deleteEpisode(session, { episodeId: INTERACTIVE_SCRIPT_ID })).toThrow('interactive screenplay')
  expect(session.exportSnapshot()).toEqual(before)
})

test('the lower-level scene writer cannot insert a stray heading into the graph screenplay', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  session.addInteractiveNode(flowId, { name: 'Warehouse', x: 0, y: 0 })
  const before = session.exportSnapshot()
  expect(() => session.insertSceneHeading({
    episodeId: INTERACTIVE_SCRIPT_ID,
    afterSceneId: undefined,
    heading: { intExt: 'EXT', timeOfDay: 'NIGHT' },
  })).toThrow('add an interactive node')
  expect(session.exportSnapshot()).toEqual(before)
})

test('round-trips cross-flow links, variable definitions and node settings with stable scene ids', () => {
  const session = newProject()
  const firstFlow = session.getInteractiveProject()!.flows[0]!
  const secondFlow = session.addInteractiveFlow('The crossing')
  const first = session.addInteractiveNode(firstFlow.id, { name: 'Warehouse', x: 0, y: 0 })
  const second = session.addInteractiveNode(secondFlow.id, { name: 'Deck', x: 100, y: 20 })
  const entry = refFor(firstFlow.id, first)
  const secondRef = refFor(secondFlow.id, second)
  const key = { id: 'key', name: 'Has key', type: 'boolean', initial: false } as const
  const replays = { id: 'replays', name: 'Replays', type: 'integer', initial: 2 } as const
  session.setInteractiveEntry(entry)
  session.upsertInteractiveVariable(null, key)
  session.upsertInteractiveVariable(firstFlow.id, replays)
  session.updateInteractiveNode(entry, {
    name: 'Old warehouse',
    x: 16,
    y: 32,
    prompt: 'Where now?',
    choiceStyle: 'cards',
    effects: [{ variableId: 'replays', operation: 'add', value: 1 }],
  })
  session.updateInteractiveNode(secondRef, { ending: 'Across the river', media: { kind: 'video', assetId: 'take_1' } })
  const toDeck: InteractiveEdge = {
    id: 'to_deck',
    from: entry,
    to: secondRef,
    kind: 'choice',
    label: 'Board',
    order: 4,
    rule: {
      mode: 'any',
      checks: [
        { variableId: 'key', operator: 'eq', value: true },
        { variableId: 'replays', operator: 'gte', value: 2 },
      ],
    },
    effects: [{ variableId: 'key', operation: 'set', value: false }],
  }
  session.upsertInteractiveEdge(toDeck)

  const restored = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
  expect(restored.getInteractiveProject()).toEqual({
    entry,
    variables: [key],
    flows: [
      {
        id: firstFlow.id, name: 'Last Ferry', variables: [replays], edges: [toDeck],
        nodes: [{
          id: first.id, sceneId: first.sceneId, name: 'Old warehouse', x: 16, y: 32,
          media: { kind: 'video' },
          interactionTemplate: 'choice', choiceWindow: { openAtMs: 1000 },
          prompt: 'Where now?', choiceStyle: 'cards',
          effects: [{ variableId: 'replays', operation: 'add', value: 1 }],
        }],
      },
      {
        id: secondFlow.id, name: 'The crossing', variables: [], edges: [],
        nodes: [{ ...second, ending: 'Across the river', media: { kind: 'video', assetId: 'take_1' } }],
      },
    ],
  })
  expect(restored.getScene(first.sceneId)).toBeDefined()
  expect(restored.getScene(second.sceneId)).toBeDefined()
  restored.updateInteractiveNode(secondRef, { media: undefined, ending: undefined })
  expect(restored.getInteractiveProject()?.flows[1]?.nodes).toEqual([{ ...second, media: undefined }])
  expect(restored.getInteractiveProject()?.flows[1]?.nodes[0]).not.toHaveProperty('media')
})

test('a patch cannot clear required node data or write changes partially', () => {
  const session = newProject()
  const flow = session.getInteractiveProject()!.flows[0]!
  const node = session.addInteractiveNode(flow.id, { name: 'Warehouse', x: 0, y: 0 })
  const ref = refFor(flow.id, node)
  session.updateInteractiveNode(ref, { prompt: 'Where next?' })
  const before = session.getVersionBytes()
  const invalid = { x: undefined, prompt: undefined } as unknown as InteractiveNodePatch
  expect(() => session.updateInteractiveNode(ref, invalid)).toThrow()
  expect(session.getVersionBytes()).toEqual(before)
  expect(session.getInteractiveProject()?.flows[0]?.nodes).toEqual([{ ...node, prompt: 'Where next?' }])
})

test('round-trips a scene plugin binding through a project snapshot and removes it with a node patch', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const node = session.addInteractiveNode(flowId, { name: 'Phone rings', x: 0, y: 0 })
  const ref = refFor(flowId, node)
  const interactionPlugin = {
    id: 'incoming-call',
    version: '1.0.0',
    config: { callerName: '林遥', presentation: [null, { ring: true, opacity: 0.75 }] },
  }
  session.updateInteractiveNode(ref, { interactionPlugin })

  const snapshot = DramaSnapshotSchema.parse(JSON.parse(JSON.stringify(session.exportSnapshot())))
  const restored = createDramaSession(snapshot)
  expect(restored.getInteractiveProject()?.flows[0]?.nodes).toEqual([{ ...node, interactionPlugin }])
  restored.updateInteractiveNode(ref, { interactionPlugin: undefined })
  expect(restored.exportSnapshot().interactiveProject?.flows[0]?.nodes).toEqual([node])
})

test('preserves JSON keys that also exist on JavaScript prototypes through Loro sync', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const node = session.addInteractiveNode(flowId, { name: 'Phone rings', x: 0, y: 0 })
  const ref = refFor(flowId, node)
  const replica = createDramaSession(session.exportSnapshot())
  const baseline = replica.getVersionBytes()
  const config = { nested: [{ ['__proto__']: { preserved: true } }] }
  session.updateInteractiveNode(ref, {
    interactionPlugin: { id: 'incoming-call', version: '1.0.0', config },
  })
  replica.importUpdate(session.exportUpdateFrom(baseline))
  replica.updateInteractiveNode(ref, { prompt: 'Answer?' })

  const saved = replica.exportSnapshot().interactiveProject?.flows[0]?.nodes[0]?.interactionPlugin?.config
  expect(JSON.stringify(saved)).toBe('{"nested":[{"__proto__":{"preserved":true}}]}')
})

test('rejects invalid scene plugin patches before writing any fields', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const node = session.addInteractiveNode(flowId, { name: 'Phone rings', x: 0, y: 0 })
  const ref = refFor(flowId, node)
  const plugin = { id: 'incoming-call', version: '1.0.0', config: {} }
  for (const interactionPlugin of [
    { ...plugin, version: 'latest' },
    { ...plugin, moduleUrl: 'https://example.test/plugin.mjs' },
    { ...plugin, config: { nested: [NaN] } },
  ]) {
    expect(() => session.updateInteractiveNode(ref, { name: 'Invalid edit', interactionPlugin })).toThrow()
  }
  expect(session.getInteractiveProject()?.flows[0]?.nodes).toEqual([node])
})

test('rejects a plugin binding in a jump node patch', () => {
  const session = newProject()
  const source = session.getInteractiveProject()!.flows[0]!
  const target = session.addInteractiveFlow('Target')
  const scene = session.addInteractiveNode(target.id, { name: 'Arrival', x: 0, y: 0 })
  const jump = session.addInteractiveJumpNode(source.id, { jumpTarget: refFor(target.id, scene), x: 0, y: 0 })
  expect(() => session.updateInteractiveNode({ flowId: source.id, nodeId: jump.id }, {
    interactionPlugin: { id: 'incoming-call', version: '1.0.0', config: {} },
  })).toThrow()
  expect(session.getInteractiveProject()?.flows[0]?.nodes).toEqual([jump])
})

test('merges concurrent edits to independently keyed nodes, edges and variables', () => {
  const draft = newProject()
  const flowId = draft.getInteractiveProject()!.flows[0]!.id
  const first = draft.addInteractiveNode(flowId, { name: 'First', x: 0, y: 0 })
  const second = draft.addInteractiveNode(flowId, { name: 'Second', x: 1, y: 2 })
  const firstRef = refFor(flowId, first)
  const secondRef = refFor(flowId, second)
  const base = draft.exportSnapshot()
  const left = createDramaSession(base)
  const right = createDramaSession(base)
  const version = left.getVersionBytes()

  left.updateInteractiveNode(firstRef, { x: 5, y: 10 })
  left.upsertInteractiveEdge({ id: 'out', from: firstRef, to: secondRef, kind: 'continue', label: '', order: 0 })
  left.upsertInteractiveVariable(flowId, { id: 'count', name: 'Count', type: 'integer', initial: 3 })
  right.updateInteractiveNode(firstRef, { name: 'Opening' })
  right.updateInteractiveNode(secondRef, { x: 20 })
  right.upsertInteractiveEdge({ id: 'back', from: secondRef, to: firstRef, kind: 'continue', label: '', order: 0 })
  right.upsertInteractiveVariable(flowId, { id: 'key', name: 'Key', type: 'boolean', initial: true })
  const leftUpdate = left.exportUpdateFrom(version)
  const rightUpdate = right.exportUpdateFrom(version)
  left.importUpdate(rightUpdate)
  right.importUpdate(leftUpdate)

  expect(left.getInteractiveProject()).toEqual(right.getInteractiveProject())
  const flow = left.getInteractiveProject()!.flows[0]!
  expect(flow.nodes).toEqual([
    { ...first, name: 'Opening', x: 5, y: 10 },
    { ...second, x: 20 },
  ])
  expect(flow.edges.map(({ id }) => id)).toEqual(['back', 'out'])
  expect(flow.variables.map(({ id }) => id)).toEqual(['count', 'key'])
})

test('reorders all outlets in one undoable edit, breaks ties by id and keeps remaining orders on delete', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const source = refFor(flowId, session.addInteractiveNode(flowId, { name: 'Start', x: 0, y: 0 }))
  const destination = refFor(flowId, session.addInteractiveNode(flowId, { name: 'End', x: 10, y: 10 }))
  for (const id of ['z', 'a']) {
    session.upsertInteractiveEdge({ id, from: source, to: destination, kind: 'choice', label: id, order: 8 })
  }
  session.upsertInteractiveEdge({ id: 'return', from: destination, to: source, kind: 'continue', label: '', order: 20 })
  const edges = () => session.getInteractiveProject()!.flows[0]!.edges.map(({ id, order }) => [id, order])
  expect(edges()).toEqual([['a', 8], ['z', 8], ['return', 20]])
  expect(() => session.reorderInteractiveEdges(source, ['z', 'z'])).toThrow()
  expect(() => session.reorderInteractiveEdges(source, ['z', 'return'])).toThrow()
  expect(edges()).toEqual([['a', 8], ['z', 8], ['return', 20]])

  session.reorderInteractiveEdges(source, ['z', 'a'])
  expect(edges()).toEqual([['z', 0], ['a', 1], ['return', 20]])
  expect(session.undo()).toBe(true)
  expect(edges()).toEqual([['a', 8], ['z', 8], ['return', 20]])
  expect(session.redo()).toBe(true)
  session.removeInteractiveEdge(flowId, 'z')
  expect(edges()).toEqual([['a', 1], ['return', 20]])
})

test('removing a variable keeps its authored uses and same-id definitions in other scopes', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const node = session.addInteractiveNode(flowId, { name: 'Warehouse', x: 0, y: 0 })
  session.upsertInteractiveVariable(null, { id: 'key', name: 'Has key', type: 'boolean', initial: false })
  session.upsertInteractiveVariable(flowId, { id: 'key', name: 'Key count', type: 'integer', initial: 1 })
  const effects = [{ variableId: 'key', operation: 'set', value: true }] as const
  session.updateInteractiveNode(refFor(flowId, node), { effects: [...effects] })
  session.removeInteractiveVariable(null, 'key')

  const project = session.getInteractiveProject()!
  expect(project.variables).toEqual([])
  expect(project.flows[0]?.variables).toEqual([{ id: 'key', name: 'Key count', type: 'integer', initial: 1 }])
  expect(project.flows[0]?.nodes[0]?.effects).toEqual(effects)
})

test('deleting a node removes its entry, cross-flow links, scene and shots as one undoable change', () => {
  const session = newProject()
  const flowId = session.getInteractiveProject()!.flows[0]!.id
  const otherFlow = session.addInteractiveFlow('Deck')
  const first = session.addInteractiveNode(flowId, { name: 'Start', x: 0, y: 0 })
  const middle = session.addInteractiveNode(flowId, { name: 'Warehouse', x: 5, y: 5 })
  const last = session.addInteractiveNode(otherFlow.id, { name: 'Board', x: 10, y: 10 })
  const middleRef = refFor(flowId, middle)
  const lastRef = refFor(otherFlow.id, last)
  session.setInteractiveEntry(middleRef)
  session.upsertInteractiveEdge({ id: 'out', from: middleRef, to: lastRef, kind: 'continue', label: '', order: 0 })
  session.upsertInteractiveEdge({ id: 'in', from: lastRef, to: middleRef, kind: 'continue', label: '', order: 0 })
  const survivor: InteractiveEdge = {
    id: 'keep', from: refFor(flowId, first), to: lastRef, kind: 'choice', label: 'Skip', order: 2,
  }
  session.upsertInteractiveEdge(survivor)

  const actions = session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID).filter(({ type }) => type === 'action')
  updateBlockText(session, { blockId: actions[0]!.blockId, text: 'Keep the opening.' })
  updateBlockText(session, { blockId: actions[1]!.blockId, text: 'Remove the warehouse.' })
  updateBlockText(session, { blockId: actions[2]!.blockId, text: 'Keep the ending.' })
  for (const node of [middle, last]) {
    session.upsertShot({
      id: `shot_${node.id}`, episodeId: INTERACTIVE_SCRIPT_ID, sceneId: node.sceneId,
      order: 0, description: node.name, createdAt: 0,
    })
  }
  session.upsertProductionRoll({ id: 'warehouse_roll', episodeId: INTERACTIVE_SCRIPT_ID, sceneId: middle.sceneId, order: 0, createdAt: 0 })
  session.upsertProductionShot({
    id: 'warehouse_production_shot', rollId: 'warehouse_roll', episodeId: INTERACTIVE_SCRIPT_ID,
    sceneId: middle.sceneId, order: 0, text: 'Warehouse', createdAt: 0,
  })
  session.setSceneStoryboardSketch(middle.sceneId, false)
  const before = session.exportSnapshot()
  const replica = createDramaSession(before)
  const updates: Uint8Array[] = []
  const stop = replica.subscribeLocalUpdates((update) => updates.push(update))

  replica.removeInteractiveNode(middleRef)
  replica.removeInteractiveNode(middleRef)
  stop()
  expect(updates).toHaveLength(1)
  const after = replica.exportSnapshot()
  expect(after.interactiveProject).not.toHaveProperty('entry')
  expect(after.interactiveProject?.flows.map(({ edges }) => edges)).toEqual([[survivor], []])
  expect(replica.getScene(middle.sceneId)).toBeUndefined()
  expect(replica.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID).map(({ text }) => text))
    .toEqual(['', 'Keep the opening.', '', 'Keep the ending.'])
  expect(replica.getShotsByScene(middle.sceneId)).toEqual([])
  expect(replica.getShotsByScene(last.sceneId)).toHaveLength(1)
  expect(replica.getProductionRollsByScene(middle.sceneId)).toEqual([])
  expect(replica.getProductionShotsByScene(middle.sceneId)).toEqual([])
  expect(replica.isSceneStoryboardSketchEnabled(middle.sceneId)).toBe(true)
  expect(replica.undo()).toBe(true)
  expect(replica.exportSnapshot()).toEqual(before)
  expect(replica.redo()).toBe(true)
  expect(replica.exportSnapshot()).toEqual(after)
})
