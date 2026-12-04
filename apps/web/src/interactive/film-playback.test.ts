import { describe, expect, it } from 'vitest'
import { createDramaSession, createInitialDramaSession, DramaSnapshotSchema } from '@dreamloom/script-core'
import type { InteractiveChallenge, InteractiveProject, ScriptNode } from '@dreamloom/script-core'
import { createFilmPlayer, parseFilmManifest, validateFilmRelease } from '@dreamloom/wrangler'
import { captureFilmPlayback, toFilmManifest } from './film-playback.js'

const start = { flowId: 'warehouse', nodeId: 'door' }
const exit = { flowId: 'dock', nodeId: 'end' }

const unlock = {
  kind: 'unlock', id: 'lock', label: 'Open the door', openAtMs: 400, digits: 4, maxAttempts: 3,
  answerHash: `sha256:${'a'.repeat(64)}`,
  successEffects: [{ variableId: 'key', operation: 'set', value: true }],
  failureEffects: [{ variableId: 'visits', operation: 'add', value: 1 }],
} satisfies InteractiveChallenge

const draw = {
  kind: 'draw', id: 'deck', label: 'Take a card', openAtMs: 400, closeAtMs: 900, timeoutMs: 3000,
  outcomes: [
    { id: 'rare', label: 'Rare', weight: 1, effects: [{ variableId: 'key', operation: 'set', value: true }] },
    { id: 'common', label: 'Common', weight: 10 },
  ],
  pity: { variableId: 'visits', afterMisses: 4, outcomeId: 'rare' },
} satisfies InteractiveChallenge

function draft(): InteractiveProject {
  return {
    entry: start,
    variables: [{ id: 'key', name: 'Key', type: 'boolean', initial: false }],
    flows: [
      {
        id: start.flowId,
        name: 'Warehouse',
        variables: [{ id: 'visits', name: 'Visits', type: 'integer', initial: 0 }],
        nodes: [{
          id: start.nodeId,
          sceneId: 'door-scene',
          name: 'Door',
          x: 40,
          y: 80,
          prompt: 'What next?',
          choiceStyle: 'cards',
          media: { kind: 'video', assetId: 'door-asset' },
          choiceWindow: { openAtMs: 500, closeAtMs: 1500 },
          action: {
            id: 'pick-key', label: 'Pick up key', openAtMs: 100, closeAtMs: 350,
            rule: { mode: 'all', checks: [{ variableId: 'key', operator: 'eq', value: false }] },
            effects: [{ variableId: 'key', operation: 'set', value: true }],
          },
          effects: [{ variableId: 'visits', operation: 'add', value: 1 }],
        }],
        edges: [{
          id: 'depart', from: start, to: exit, kind: 'choice', label: 'Depart', order: 2,
          rule: { mode: 'all', checks: [{ variableId: 'visits', operator: 'gte', value: 1 }] },
          effects: [{ variableId: 'key', operation: 'set', value: true }],
        }],
      },
      {
        id: exit.flowId, name: 'Dock', variables: [], edges: [],
        nodes: [{ id: exit.nodeId, sceneId: 'end-scene', name: 'End', x: 0, y: 80, ending: 'Left' }],
      },
    ],
  }
}

describe('film playback from an interactive draft', () => {
  it('preserves the project aspect ratio through snapshot restore and manifest export', () => {
    const session = createInitialDramaSession({ dramaId: 'portrait', medium: 'interactive', title: 'Portrait' })
    const original = toFilmManifest(session.getInteractiveProject()!)
    expect(original).not.toHaveProperty('aspectRatio')

    session.setInteractiveAspectRatio('9:16')
    const restored = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
    expect(restored.getInteractiveProject()?.aspectRatio).toBe('9:16')
    expect(parseFilmManifest(toFilmManifest(restored.getInteractiveProject()!))).toMatchObject({
      schemaVersion: 3,
      aspectRatio: '9:16',
    })
  })

  it('preserves custom component placement in a restored project and its manifest', () => {
    const session = createInitialDramaSession({ dramaId: 'placement', medium: 'interactive', title: 'Placement' })
    const flowId = session.getInteractiveProject()!.flows[0]!.id
    const node = session.addInteractiveNode(flowId, { name: 'Opening', x: 0, y: 0 })
    const interactionPlacement = { anchor: 'bottom-right', offsetX: -10, offsetY: -5, size: 50 } as const
    session.updateInteractiveNode({ flowId, nodeId: node.id }, { interactionPlacement })
    const restored = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
    expect(parseFilmManifest(toFilmManifest(restored.getInteractiveProject()!))).toMatchObject({
      schemaVersion: 3,
      flows: [{ nodes: [{ interactionPlacement }] }],
    })
  })

  it('exports the default choice window only for a video node with branch options', () => {
    const session = createInitialDramaSession({ dramaId: 'default-choice', medium: 'interactive', title: 'Warehouse' })
    const flowId = session.getInteractiveProject()!.flows[0]!.id
    const opening = session.addInteractiveNode(flowId, { name: 'Opening', x: 0, y: 0 })
    const ending = session.addInteractiveNode(flowId, { name: 'Ending', x: 100, y: 0 })
    const from = { flowId, nodeId: opening.id }
    const to = { flowId, nodeId: ending.id }
    session.updateInteractiveNode(from, { media: { kind: 'video', assetId: 'opening-video' } })
    session.updateInteractiveNode(to, { media: { kind: 'video', assetId: 'ending-video' }, ending: 'The end' })
    session.setInteractiveEntry(from)
    const manifest = () => parseFilmManifest(toFilmManifest(session.getInteractiveProject()!))

    const onward = { id: 'onward', from, to, kind: 'continue', label: 'Continue', order: 0 } as const
    session.upsertInteractiveEdge(onward)
    expect(manifest().flows[0]!.nodes.map(({ choiceWindow }) => choiceWindow)).toEqual([undefined, undefined])
    expect(validateFilmRelease(manifest())).toEqual([])

    session.upsertInteractiveEdge({ ...onward, id: 'branch', kind: 'choice', label: 'Choose', order: 1 })
    expect(manifest().flows[0]!.nodes[0]).toMatchObject({ interactionTemplate: 'choice', choiceWindow: { openAtMs: 1000 } })
    expect(validateFilmRelease(manifest())).toEqual([])
  })

  it('projects playback data and stable cross-flow links without editor fields', () => {
    const project = draft()
    const manifest = parseFilmManifest(toFilmManifest(project))
    const flow = manifest.flows[0]!
    expect(manifest.schemaVersion).toBe(1)
    expect(manifest.entry).toEqual(start)
    expect(manifest.variables).toEqual(project.variables)
    expect(flow.variables).toEqual(project.flows[0]!.variables)
    expect(flow.edges).toEqual(project.flows[0]!.edges)
    expect(flow.nodes[0]).toEqual({
      id: 'door', name: 'Door', prompt: 'What next?', choiceStyle: 'cards',
      media: { kind: 'video', ref: 'door-asset' }, choiceWindow: { openAtMs: 500, closeAtMs: 1500 },
      action: {
        id: 'pick-key', label: 'Pick up key', openAtMs: 100, closeAtMs: 350,
        rule: { mode: 'all', checks: [{ variableId: 'key', operator: 'eq', value: false }] },
        effects: [{ variableId: 'key', operation: 'set', value: true }],
      },
      effects: [{ variableId: 'visits', operation: 'add', value: 1 }],
    })
    expect(manifest.flows[1]!.nodes[0]).toEqual({ id: 'end', name: 'End', ending: 'Left' })
  })

  it('projects a plugin binding after a project snapshot round trip', () => {
    const session = createInitialDramaSession({ dramaId: 'call', medium: 'interactive', title: 'Call' })
    const flowId = session.getInteractiveProject()!.flows[0]!.id
    const node = session.addInteractiveNode(flowId, { name: 'Phone rings', x: 0, y: 0 })
    const interactionPlugin = {
      id: 'incoming-call',
      version: '1.0.0',
      config: { callerName: '林遥', avatarText: '遥', leftEdgeId: 'decline-call', rightEdgeId: 'answer-call' },
    }
    session.updateInteractiveNode({ flowId, nodeId: node.id }, { interactionPlugin })

    const restored = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
    const manifest = parseFilmManifest(toFilmManifest(restored.getInteractiveProject()!))
    expect(manifest.flows[0]!.nodes[0]!.interactionPlugin).toEqual(interactionPlugin)
  })

  it('round-trips component paths through the project and exports flat choice edges in V3', () => {
    const project = draft()
    const flow = project.flows[0]!
    flow.edges.push({ id: 'default', from: start, to: exit, kind: 'continue', label: '', order: 3 })
    const session = createDramaSession({ dramaId: 'call', episodes: {}, interactiveProject: project })
    session.updateInteractiveNode(start, {
      interactionTemplate: 'path-choice',
      interactionPlugin: {
        id: 'incoming-call-3d', version: '1.2.0', config: { callerName: '林遥' },
        pathBindings: {
          answer: {
            label: 'Answer', audioRef: 'call-dialogue',
            onSelectEffects: [{ variableId: 'key', operation: 'set', value: true }],
            responses: [{ id: 'go', label: 'Go' }],
          },
          'answer/go': { edgeId: 'depart' },
        },
      },
    })
    const restored = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
    const manifest = parseFilmManifest(toFilmManifest(restored.getInteractiveProject()!))
    expect(validateFilmRelease(manifest)).toEqual([])
    expect(manifest.schemaVersion).toBe(3)
    expect(manifest.flows[0]!.edges.map(({ id, kind }) => [id, kind])).toEqual([
      ['depart', 'choice'], ['default', 'continue'],
    ])
    const run = createFilmPlayer(manifest)
    const ticket = run.view().pendingMedia!
    expect(run.dispatch({ type: 'select-path', path: 'answer' }, ticket, 700).accepted).toBe(true)
    expect(run.view()).toMatchObject({ globalValues: { key: true }, pendingChoice: undefined })
    run.openInteractionPaths(ticket)
    expect(run.dispatch({ type: 'select-path', path: 'answer/go' }, ticket, 700).accepted).toBe(true)
    run.completeMedia(ticket)
    expect(run.view()).toMatchObject({ current: exit, ending: 'Left' })
  })

  it('preserves a follow-up template and its variable effects through a script snapshot', () => {
    const project = draft()
    const session = createDramaSession({ dramaId: 'call', episodes: {}, interactiveProject: project })
    session.updateInteractiveNode(start, { interactionTemplate: 'choice-with-follow-up' })
    session.upsertInteractiveEdge({
      ...project.flows[0]!.edges[0]!,
      followUp: {
        prompt: 'Where will you go?', introAudioRef: 'opening-dialogue',
        timeoutMs: 3000, defaultOptionId: 'stay',
        options: [
          { id: 'go', label: 'I will go', audioRef: 'go-dialogue',
            effects: [{ variableId: 'visits', operation: 'add', value: 2 }] },
          { id: 'stay', label: 'I will stay', audioRef: undefined, effects: undefined },
        ],
      },
    })
    const restored = createDramaSession(DramaSnapshotSchema.parse(session.exportSnapshot()))
    const restoredProject = restored.getInteractiveProject()!
    const manifest = toFilmManifest(restoredProject)
    expect(manifest.schemaVersion).toBe(1)
    restoredProject.flows[0]!.edges[0]!.followUp!.options[0]!.effects![0]!.value = 9
    const call = parseFilmManifest(manifest).flows[0]!
    expect(call.nodes[0]!.interactionTemplate).toBe('choice-with-follow-up')
    expect(call.edges).toHaveLength(1)
    expect(call.edges[0]!.followUp).toEqual({
      prompt: 'Where will you go?', introAudioRef: 'opening-dialogue',
      timeoutMs: 3000, defaultOptionId: 'stay',
      options: [
        { id: 'go', label: 'I will go', audioRef: 'go-dialogue',
          effects: [{ variableId: 'visits', operation: 'add', value: 2 }] },
        { id: 'stay', label: 'I will stay' },
      ],
    })
    const { followUp: _removed, ...edge } = restoredProject.flows[0]!.edges[0]!
    restored.upsertInteractiveEdge(edge)
    expect(restored.getInteractiveProject()!.flows[0]!.edges[0]!.followUp).toBeUndefined()
  })

  it.each([unlock, draw])('projects a legacy $kind challenge as strict V1', (challenge) => {
    const project = draft()
    const node = project.flows[0]!.nodes[0]!
    node.action = undefined
    node.choiceWindow = undefined
    node.challenge = challenge
    node.interactionTemplate = challenge.kind
    project.flows[0]!.edges = [{ id: 'default', from: start, to: exit, kind: 'continue', label: 'Continue', order: 0 }]

    const manifest = toFilmManifest(project)

    expect(manifest.schemaVersion).toBe(1)
    expect(parseFilmManifest(manifest).flows[0]!.nodes[0]).toMatchObject({
      interactionTemplate: challenge.kind, challenge,
    })
  })

  it('suspends a draw and its result line in screenplay mode and restores them with the video', () => {
    const project = draft()
    const flow = project.flows[0]!
    const node = flow.nodes[0]!
    node.challenge = { ...draw, outcomes: [{ ...draw.outcomes[0]!, resultEdgeId: 'result' }, draw.outcomes[1]!] }
    node.interactionTemplate = 'draw'
    node.action = undefined
    node.choiceWindow = undefined
    node.effects = undefined
    flow.edges = [
      { id: 'default', from: start, to: exit, kind: 'continue', label: 'Continue', order: 0 },
      { id: 'result', from: start, to: exit, kind: 'result', label: 'Rare', order: 1 },
    ]
    const session = createDramaSession({ dramaId: 'screenplay-mode', episodes: {}, interactiveProject: project })
    session.updateInteractiveNode(start, { media: undefined })

    const screenplay = toFilmManifest(session.getInteractiveProject()!)
    expect(screenplay.flows[0]!.nodes[0]).not.toHaveProperty('challenge')
    expect(screenplay.flows[0]!.nodes[0]).not.toHaveProperty('interactionTemplate')
    expect(screenplay.flows[0]!.edges.map(({ id }) => id)).toEqual(['default'])
    expect(validateFilmRelease(screenplay)).toEqual([])
    expect(createFilmPlayer(screenplay).view().ending).toBe('Left')

    session.updateInteractiveNode(start, { media: { kind: 'video', assetId: 'door-asset' } })
    const restored = toFilmManifest(session.getInteractiveProject()!)
    expect(restored.flows[0]!.nodes[0]!.challenge).toEqual(node.challenge)
    expect(restored.flows[0]!.edges.map(({ id }) => id)).toEqual(['default', 'result'])
  })

  it('keeps text choices and immediate effects while suspending the timed follow-up and its line', () => {
    const project = draft()
    const flow = project.flows[0]!
    const node = flow.nodes[0]!
    node.media = undefined
    node.interactionTemplate = 'choice-with-follow-up'
    node.interactionPlugin = { id: 'incoming-call', version: '1.0.0', config: {} }
    const choice = flow.edges[0]!
    choice.onAcceptEffects = [{ variableId: 'key', operation: 'set', value: true }]
    choice.followUp = {
      timeoutMs: 3000, defaultOptionId: 'go',
      options: [{ id: 'go', label: 'Go', resultEdgeId: 'result' }],
    }
    flow.edges.push({ id: 'result', from: start, to: exit, kind: 'result', label: 'Reply', order: 1 })

    const manifest = toFilmManifest(project)

    expect(manifest.flows[0]!.nodes[0]).not.toHaveProperty('interactionPlugin')
    expect(manifest.flows[0]!.nodes[0]).not.toHaveProperty('choiceWindow')
    expect(manifest.flows[0]!.nodes[0]).not.toHaveProperty('action')
    expect(manifest.flows[0]!.edges).toMatchObject([{ id: 'depart', onAcceptEffects: choice.onAcceptEffects }])
    expect(manifest.flows[0]!.edges[0]).not.toHaveProperty('followUp')
    expect(validateFilmRelease(manifest)).toEqual([])
  })

  it('projects a call with slot bindings, immediate effects, and a response route to a cross-flow jump as V2', () => {
    const project = draft()
    const flow = project.flows[0]!
    const node = flow.nodes[0]!
    node.action = undefined
    node.interactionTemplate = 'choice-with-follow-up'
    node.interactionPlugin = {
      id: 'incoming-call-3d', version: '1.1.0', config: { callerName: 'Lin' }, slotBindings: { answer: 'depart' },
    }
    const choice = flow.edges[0]!
    choice.onAcceptEffects = [{ variableId: 'key', operation: 'set', value: true }]
    choice.followUp = {
      timeoutMs: 3000, defaultOptionId: 'stay',
      options: [
        { id: 'go', label: 'Go to the dock', resultEdgeId: 'reply-to-dock',
          effects: [{ variableId: 'visits', operation: 'add', value: 1 }] },
        { id: 'stay', label: 'Stay here' },
      ],
    }
    const jump = { flowId: start.flowId, nodeId: 'dock-jump' }
    flow.nodes.push({ id: jump.nodeId, name: 'Dock', x: 200, y: 0, jumpTarget: exit })
    flow.edges.push(
      { id: 'default', from: start, to: exit, kind: 'continue', label: 'Continue', order: 1 },
      { id: 'reply-to-dock', from: start, to: jump, kind: 'result', label: 'Go to the dock', order: 3,
        effects: [{ variableId: 'key', operation: 'set', value: false }] },
    )
    const session = createDramaSession(DramaSnapshotSchema.parse({
      dramaId: 'workshop', episodes: {}, interactiveProject: project,
    }))
    const { manifest } = captureFilmPlayback(session.getInteractiveProject()!, new Map())

    expect(manifest.schemaVersion).toBe(2)
    const call = parseFilmManifest(manifest).flows[0]!
    expect(call.nodes).toHaveLength(1)
    expect(call.nodes[0]!.interactionPlugin).toEqual(node.interactionPlugin)
    expect(call.edges).toEqual([flow.edges[1], choice, { ...flow.edges[2], to: exit }])
  })

  it('isolates V2 slot bindings, response effects, and immediate effects from draft changes', () => {
    const project = draft()
    const flow = project.flows[0]!
    const slotBindings = { answer: 'depart' }
    flow.nodes[0]!.interactionPlugin = { id: 'incoming-call', version: '1.1.0', config: {}, slotBindings }
    const choice = flow.edges[0]!
    choice.onAcceptEffects = [{ variableId: 'key', operation: 'set', value: true }]
    choice.followUp = {
      timeoutMs: 3000, defaultOptionId: 'go',
      options: [{ id: 'go', label: 'Go', effects: [{ variableId: 'visits', operation: 'add', value: 1 }] }],
    }

    const { manifest } = captureFilmPlayback(project, new Map())
    slotBindings.answer = 'other'
    choice.onAcceptEffects[0]!.value = false
    choice.followUp.options[0]!.effects![0]!.value = 10

    expect(manifest.schemaVersion).toBe(2)
    const captured = manifest.flows[0]!
    expect(captured.nodes[0]!.interactionPlugin).toHaveProperty('slotBindings', { answer: 'depart' })
    expect(captured.edges[0]).toMatchObject({
      onAcceptEffects: [{ variableId: 'key', operation: 'set', value: true }],
      followUp: { options: [{ id: 'go', effects: [{ variableId: 'visits', operation: 'add', value: 1 }] }] },
    })
  })

  it.each([
    { ...unlock, lockedEffects: [{ variableId: 'key', operation: 'set', value: false }] },
    { ...unlock, successResultEdgeId: 'result' },
    { ...unlock, lockedResultEdgeId: 'result' },
    { ...draw, outcomes: [{ ...draw.outcomes[0]!, resultEdgeId: 'result' }, draw.outcomes[1]!] },
  ] satisfies InteractiveChallenge[])('retains new $kind fields even with a missing result edge', (challenge) => {
    const project = draft()
    project.flows[0]!.nodes[0]!.challenge = challenge

    const manifest = toFilmManifest(project)

    expect(manifest.schemaVersion).toBe(2)
    expect(manifest.flows[0]!.nodes[0]!.challenge).toEqual(challenge)
  })

  it.each([
    { ...draw, allowIncomplete: true },
    { ...draw, allowIncomplete: false },
    { ...draw, fixedOutcomeId: 'rare' },
    { ...draw, outcomes: [{ ...draw.outcomes[0]!, imageRef: 'rare-image' }, draw.outcomes[1]!] },
  ] satisfies InteractiveChallenge[])('projects V2 draw configuration without losing fields (%j)', (challenge) => {
    const project = draft()
    const flow = project.flows[0]!
    flow.nodes[0]!.challenge = challenge
    delete flow.nodes[0]!.choiceWindow
    delete flow.nodes[0]!.action
    flow.edges[0]!.kind = 'continue'

    const manifest = parseFilmManifest(toFilmManifest(project))

    expect(manifest.schemaVersion).toBe(2)
    expect(manifest.flows[0]!.nodes[0]!.challenge).toEqual(challenge)
  })

  it('exports the incomplete draw link separately from regular continuation', () => {
    const project = draft()
    const flow = project.flows[0]!
    const challenge = { ...draw, allowIncomplete: true, incompleteResultEdgeId: 'unopened' }
    flow.nodes[0]!.challenge = challenge
    delete flow.nodes[0]!.choiceWindow
    delete flow.nodes[0]!.action
    const onward = flow.edges[0]!
    onward.kind = 'continue'
    flow.edges.push({ ...onward, kind: 'result', id: 'unopened', order: 3, label: 'Unopened' })

    const manifest = parseFilmManifest(toFilmManifest(project))

    expect(manifest.flows[0]!.nodes[0]!.challenge).toEqual(challenge)
    expect(manifest.flows[0]!.edges.map(({ id, kind }) => ({ id, kind })))
      .toEqual([{ id: 'depart', kind: 'continue' }, { id: 'unopened', kind: 'result' }])
  })

  it('exports a manual follow-up with V2 and without automatic response settings', () => {
    const project = draft()
    const followUp = { options: [{ id: 'go', label: 'Go' }] }
    project.flows[0]!.edges[0]!.followUp = followUp

    const manifest = parseFilmManifest(toFilmManifest(project))

    expect(manifest.schemaVersion).toBe(2)
    expect(manifest.flows[0]!.edges[0]!.followUp).toEqual(followUp)
  })

  it('selects V2 when a slot binding, an immediate effect list or a result edge is the only new field', () => {
    const slots = draft()
    slots.flows[0]!.nodes[0]!.interactionPlugin = {
      id: 'incoming-call', version: '1.1.0', config: {}, slotBindings: {},
    }
    const effects = draft()
    effects.flows[0]!.edges[0]!.onAcceptEffects = []
    const route = draft()
    route.flows[0]!.edges[0]!.kind = 'result'
    const response = draft()
    response.flows[0]!.edges[0]!.followUp = {
      timeoutMs: 3000, defaultOptionId: 'go',
      options: [{ id: 'go', label: 'Go', resultEdgeId: 'result' }],
    }

    expect([slots, effects, route, response].map((project) => toFilmManifest(project).schemaVersion))
      .toEqual([2, 2, 2, 2])
  })

  it('isolates a captured plugin config from nested changes to the authoring draft', () => {
    const project = draft()
    const presentation = [{ ring: true }]
    project.flows[0]!.nodes[0]!.interactionPlugin = {
      id: 'incoming-call', version: '1.0.0', config: { presentation },
    }

    const { manifest } = captureFilmPlayback(project, new Map())
    presentation[0]!.ring = false
    presentation.push({ ring: false })

    expect(manifest.flows[0]!.nodes[0]!.interactionPlugin).toEqual({
      id: 'incoming-call', version: '1.0.0', config: { presentation: [{ ring: true }] },
    })
  })

  it('keeps an incomplete video so the runtime can diagnose it during preview', () => {
    const project = draft()
    project.flows[0]!.nodes[0]!.media = { kind: 'video' }
    const manifest = toFilmManifest(project)
    expect(manifest.flows[0]!.nodes[0]!.media).toEqual({ kind: 'video' })
    expect(createFilmPlayer(manifest).view().diagnostic?.code).toBe('missingMediaAsset')
  })

  it('prefers the scene production roll over a legacy manual video binding', () => {
    const project = draft()
    const manifest = toFilmManifest(project, (sceneId) =>
      sceneId === 'door-scene' ? 'roll-asset' : undefined)

    expect(manifest.flows[0]!.nodes[0]!.media).toEqual({ kind: 'video', ref: 'roll-asset' })
    expect(manifest.flows[1]!.nodes[0]!.media).toBeUndefined()
  })

  it('projects the chosen project video ahead of the production roll and legacy binding', () => {
    const project = draft()
    project.flows[0]!.nodes[0]!.media = {
      kind: 'video', assetId: 'door-asset', selectedVideo: { assetId: 'chosen-project-video' },
    }
    const { manifest } = captureFilmPlayback(project, new Map(), () => 'roll-asset')
    expect(createFilmPlayer(manifest).view().pendingMedia?.mediaRef).toBe('chosen-project-video')
  })

  it('retains the source drama in an exported library video reference', () => {
    const project = draft()
    project.flows[0]!.nodes[0]!.media = {
      kind: 'video', selectedVideo: { dramaId: 'shared drama', assetId: 'library/take' },
    }
    const manifest = parseFilmManifest(toFilmManifest(project, () => 'roll-asset'))
    expect(manifest.flows[0]!.nodes[0]!.media?.ref).toBe('drama-asset:shared%20drama/library%2Ftake')
  })

  it('captures script blocks for later visits and takes fresh edits on restart', () => {
    const project = draft()
    const block: ScriptNode = { type: 'action', blockId: 'end-action', text: 'The ferry pulls away.' }
    const blocks = new Map([['end-scene', [block]]])
    const preview = captureFilmPlayback(project, blocks)
    project.flows[1]!.nodes[0]!.sceneId = 'updated-scene'
    project.flows[1]!.nodes[0]!.ending = 'Changed'
    block.text = 'The ferry waits.'
    blocks.set('updated-scene', [block])
    const player = createFilmPlayer(preview.manifest)
    const ticket = player.view().pendingMedia!
    expect(player.chooseMedia('depart', ticket, 800)).toBe(true)
    expect(player.completeMedia(ticket)).toBe(true)
    expect(player.view().ending).toBe('Left')
    expect(preview.blocksForNode(player.view().current!)[0]?.text).toBe('The ferry pulls away.')
    const restarted = captureFilmPlayback(project, blocks)
    expect(createFilmPlayer(restarted.manifest, { startAt: exit }).view().ending).toBe('Changed')
    expect(restarted.blocksForNode(exit)[0]?.text).toBe('The ferry waits.')
  })

  it('routes a cross-flow reference directly to the original scene after applying the source edge effects', () => {
    const project = draft()
    const source = project.flows[0]!
    const destination = project.flows[1]!
    source.nodes.push({ id: 'jump', name: 'End', x: 300, y: 80, jumpTarget: exit })
    source.edges[0]!.to = { flowId: source.id, nodeId: 'jump' }
    destination.nodes[0]!.effects = [{ variableId: 'key', operation: 'set', value: false }]
    const preview = captureFilmPlayback(project, new Map([
      ['end-scene', [{ type: 'action', blockId: 'end-action', text: 'On the pier.' }]],
    ]))
    expect(preview.manifest.flows[0]!.nodes.map(({ id }) => id)).toEqual([start.nodeId])
    expect(preview.manifest.flows[0]!.edges[0]!.to).toEqual(exit)
    const player = createFilmPlayer(preview.manifest)
    const ticket = player.view().pendingMedia!
    expect(player.chooseMedia('depart', ticket, 800)).toBe(true)
    expect(player.completeMedia(ticket)).toBe(true)
    expect(player.view().trail.map(({ ref }) => ref)).toEqual([start, exit])
    expect(preview.blocksForNode(exit)[0]?.text).toBe('On the pier.')
  })
})
