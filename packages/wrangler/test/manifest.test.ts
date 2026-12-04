import { describe, expect, it } from 'vitest'
import { parseFilmManifest, validateFilmRelease } from '../src/index.js'
import type { FilmEdge, FilmManifestV1, FilmManifestV2, FilmPluginRef } from '../src/index.js'

const intro = { flowId: 'lobby', nodeId: 'intro' }
const hall = { flowId: 'building', nodeId: 'hall' }
const manifest: FilmManifestV1 = {
  schemaVersion: 1,
  entry: intro,
  variables: [{ id: 'key', name: 'Key', type: 'boolean', initial: false }],
  flows: [
    {
      id: 'lobby',
      name: 'Lobby',
      variables: [],
      nodes: [{ id: 'intro', name: 'Intro', media: { kind: 'video', ref: 'intro-video' }, choiceWindow: { openAtMs: 500 } }],
      edges: [{
        id: 'default', from: intro, to: hall, kind: 'continue', label: '', order: 0,
        rule: { mode: 'all', checks: [] },
      }],
    },
    {
      id: 'building', name: 'Building', variables: [], edges: [],
      nodes: [{ id: 'hall', name: 'Hall', ending: 'Finish' }],
    },
  ],
}
const interactionPlugin: FilmPluginRef = {
  id: 'incoming-call',
  version: '1.0.0',
  config: {
    callerName: '林遥',
    avatarText: '遥',
    leftEdgeId: 'decline-call',
    rightEdgeId: 'answer-call',
    presentation: [null, { ring: true, opacity: 0.75 }],
  },
}

function withPlugin(plugin: unknown): unknown {
  const draft = structuredClone(manifest)
  Object.assign(draft.flows[0]!.nodes[0]!, { interactionPlugin: plugin })
  return draft
}

describe('FilmManifestV1', () => {
  it('reads incomplete drafts and rejects unsupported versions', () => {
    const draft = parseFilmManifest({ schemaVersion: 1, variables: [], flows: [] })
    expect(validateFilmRelease(draft)).toEqual([{ code: 'missingEntry', path: ['entry'] }])
    expect(() => parseFilmManifest({ ...draft, schemaVersion: 4 })).toThrow()
  })

  it('rejects invalid windows and unknown fields on nested objects', () => {
    const invalidWindow = structuredClone(manifest)
    invalidWindow.flows[0]!.nodes[0]!.choiceWindow = { openAtMs: 500, closeAtMs: 500 }
    expect(() => parseFilmManifest(invalidWindow)).toThrow()
    const editorNode = structuredClone(manifest)
    Object.assign(editorNode.flows[0]!.nodes[0]!, { sceneId: 'scene' })
    expect(() => parseFilmManifest(editorNode)).toThrow()
  })

  it('uses a stable reference to a different flow', () => {
    expect(validateFilmRelease(parseFilmManifest(JSON.parse(JSON.stringify(manifest))))).toEqual([])
  })

  it.each([
    [{ outcomes: [{ id: 'card', label: 'Card', weight: 0 }] }, ['outcomes']],
    [{ outcomes: [{ id: 'card', label: 'First', weight: 1 }, { id: 'card', label: 'Second', weight: 1 }] }, ['outcomes']],
    [{ pity: { variableId: 'misses', afterMisses: 2, outcomeId: 'missing' } }, ['pity', 'outcomeId']],
    [{ openAtMs: 500, closeAtMs: 500 }, ['closeAtMs']],
  ])('rejects invalid draw configuration %j', (patch, path) => {
    const draft = structuredClone(manifest)
    const node = draft.flows[0]!.nodes[0]!
    delete node.choiceWindow
    node.challenge = {
      kind: 'draw', id: 'pool', label: 'Draw', openAtMs: 0,
      outcomes: [{ id: 'card', label: 'Card', weight: 1 }],
      ...patch,
    }
    expect(() => parseFilmManifest(draft)).toThrow(expect.objectContaining({
      issues: expect.arrayContaining([expect.objectContaining({ path: ['flows', 0, 'nodes', 0, 'challenge', ...path] })]),
    }))
  })

  it('reports card effects that write the reserved pity counter in a V1 release', () => {
    const draft = structuredClone(manifest)
    const node = draft.flows[0]!.nodes[0]!
    delete node.choiceWindow
    draft.variables.push({ id: 'misses', name: 'Misses', type: 'integer', initial: 0 })
    node.challenge = {
      kind: 'draw', id: 'pool', label: 'Draw', openAtMs: 0,
      outcomes: [
        { id: 'rare', label: 'Rare', weight: 1 },
        { id: 'common', label: 'Common', weight: 1, effects: [{ variableId: 'misses', operation: 'add', value: 2 }] },
      ],
      pity: { variableId: 'misses', afterMisses: 2, outcomeId: 'rare' },
    }

    expect(validateFilmRelease(parseFilmManifest(draft))).toEqual([{
      code: 'invalidEffect', path: ['flows', 0, 'nodes', 0, 'challenge', 'outcomes', 1, 'effects', 0, 'variableId'],
    }])
  })

  it('preserves a versioned plugin and its nested JSON configuration in V1', () => {
    const parsed = parseFilmManifest(withPlugin(interactionPlugin))
    expect(parsed.schemaVersion).toBe(1)
    expect(parsed.flows[0]!.nodes[0]!.interactionPlugin).toEqual(interactionPlugin)
    expect(validateFilmRelease(parsed)).toEqual([])
  })

  it('validates the interaction template against the video node’s outgoing choices', () => {
    const draft = structuredClone(manifest)
    const flow = draft.flows[0]!
    Object.assign(flow.nodes[0]!, { interactionTemplate: 'choice-with-follow-up' })
    expect(validateFilmRelease(parseFilmManifest(draft))).toEqual([
      { code: 'invalidInteractionTemplate', path: ['flows', 0, 'nodes', 0, 'interactionTemplate'] },
    ])

    flow.edges.push({
      id: 'answer', from: intro, to: hall, order: 1, kind: 'choice', label: 'Answer',
      followUp: {
        timeoutMs: 4000, defaultOptionId: 'yes', options: [{ id: 'yes', label: 'Yes' }],
      },
    })
    const parsed = parseFilmManifest(draft)
    expect(parsed.flows[0]?.nodes[0]?.interactionTemplate).toBe('choice-with-follow-up')
    expect(validateFilmRelease(parsed)).toEqual([])
  })

  it.each([
    ['an invalid ID', { id: 'Incoming_Call' }, 'id'],
    ['an oversized ID', { id: 'a'.repeat(65) }, 'id'],
    ['a floating version', { version: 'latest' }, 'version'],
    ['a version with leading zeros', { version: '01.0.0' }, 'version'],
    ['a module URL', { moduleUrl: 'https://example.test/plugin.mjs' }, undefined],
    ['an array as configuration', { config: [] }, 'config'],
    ['a non-finite nested number', { config: { presentation: [{ opacity: Infinity }] } }, 'config'],
    ['an undefined nested value', { config: { presentation: [undefined] } }, 'config'],
    ['a non-JSON object', { config: { pattern: /ring/ } }, 'config'],
  ])('rejects %s in a plugin reference', (_description, patch, field) => {
    expect(() => parseFilmManifest(withPlugin({ ...interactionPlugin, ...patch }))).toThrow(
      expect.objectContaining({
        issues: expect.arrayContaining([
          expect.objectContaining({ path: ['flows', 0, 'nodes', 0, 'interactionPlugin', ...(field ? [field] : [])] }),
        ]),
      }),
    )
  })

  it('accepts draft plugin bindings and reports invalid release placements at the node reference', () => {
    const draft = structuredClone(manifest)
    const introNode = draft.flows[0]!.nodes[0]!
    const endingNode = draft.flows[1]!.nodes[0]!
    delete introNode.choiceWindow
    introNode.interactionPlugin = interactionPlugin
    endingNode.interactionPlugin = interactionPlugin
    endingNode.media = { kind: 'video', ref: 'ending-video' }
    endingNode.action = { id: 'silence', label: 'Silence', openAtMs: 500, effects: [] }
    expect(validateFilmRelease(parseFilmManifest(draft))).toEqual([
      { code: 'invalidInteractionPlugin', path: ['flows', 0, 'nodes', 0, 'interactionPlugin'] },
      { code: 'invalidAction', path: ['flows', 1, 'nodes', 0, 'action'] },
      { code: 'invalidInteractionPlugin', path: ['flows', 1, 'nodes', 0, 'interactionPlugin'] },
    ])

    introNode.action = { id: 'silence', label: 'Silence', openAtMs: 500, effects: [] }
    expect(validateFilmRelease(parseFilmManifest(draft))).toEqual([
      { code: 'invalidAction', path: ['flows', 1, 'nodes', 0, 'action'] },
      { code: 'invalidInteractionPlugin', path: ['flows', 1, 'nodes', 0, 'interactionPlugin'] },
    ])
  })

  it('reports missing media and dangling or misplaced edges with their paths', () => {
    const draft = structuredClone(manifest)
    draft.flows[0]!.nodes[0]!.media = { kind: 'video' }
    draft.flows[0]!.edges[0]!.to = { ...hall, nodeId: 'missing' }
    draft.flows[1]!.edges.push({ ...draft.flows[0]!.edges[0]!, to: hall })
    expect(validateFilmRelease(parseFilmManifest(draft))).toEqual([
      { code: 'missingMediaRef', path: ['flows', 0, 'nodes', 0, 'media', 'ref'] },
      { code: 'invalidEdgeRef', path: ['flows', 0, 'edges', 0, 'to'] },
      { code: 'invalidEdgeRef', path: ['flows', 1, 'edges', 0, 'from'] },
    ])
  })

  it('requires exactly one unconditional continuation on a timed node', () => {
    const draft = structuredClone(manifest)
    const edge = draft.flows[0]!.edges[0]!
    const expected = [{ code: 'invalidFallbackCount', path: ['flows', 0, 'nodes', 0, 'choiceWindow'] }]
    edge.rule = { mode: 'any', checks: [] }
    expect(validateFilmRelease(draft)).toEqual(expected)
    edge.rule = { mode: 'all', checks: [] }
    draft.flows[0]!.edges.push({ ...edge, id: 'second-default' })
    expect(validateFilmRelease(draft)).toEqual(expected)
  })

  it('locates duplicate IDs and variables outside the source scope', () => {
    const draft = structuredClone(manifest)
    const flow = draft.flows[0]!
    draft.variables.push(draft.variables[0]!)
    draft.flows[1]!.variables.push({ id: 'local', name: 'Local', type: 'integer', initial: 0 })
    flow.edges[0]!.effects = [{ variableId: 'local', operation: 'add', value: 1 }]
    flow.nodes.push({ id: 'intro', name: 'Duplicate' })
    expect(validateFilmRelease(draft)).toEqual([
      { code: 'duplicateId', path: ['variables', 1, 'id'] },
      { code: 'duplicateId', path: ['flows', 0, 'nodes', 1, 'id'] },
      { code: 'unknownVariable', path: ['flows', 0, 'edges', 0, 'effects', 0, 'variableId'] },
    ])
  })

  it('validates an action window and its variable references', () => {
    const draft = structuredClone(manifest)
    draft.flows[0]!.nodes[0]!.action = {
      id: 'pick-key', label: 'Pick key', openAtMs: 400, closeAtMs: 800,
      rule: { mode: 'all', checks: [{ variableId: 'missing', operator: 'eq', value: true }] },
      effects: [{ variableId: 'key', operation: 'set', value: true }],
    }
    expect(validateFilmRelease(parseFilmManifest(draft))).toEqual([
      { code: 'unknownVariable', path: ['flows', 0, 'nodes', 0, 'action', 'rule', 'checks', 0, 'variableId'] },
    ])
    draft.flows[0]!.nodes[0]!.ending = 'Ended'
    expect(validateFilmRelease(parseFilmManifest(draft))).toContainEqual({
      code: 'invalidAction', path: ['flows', 0, 'nodes', 0, 'action'],
    })
  })

  it('uses the declared source scope when diagnosing a misplaced edge', () => {
    const draft = structuredClone(manifest)
    const [source, target] = draft.flows
    source!.variables = [{ id: 'source-only', name: 'Source', type: 'integer', initial: 0 }]
    target!.variables = [{ id: 'target-only', name: 'Target', type: 'integer', initial: 0 }]
    target!.edges.push({
      id: 'misplaced', from: intro, to: hall, kind: 'choice', label: '', order: 1,
      rule: { mode: 'all', checks: [{ variableId: 'source-only', operator: 'eq', value: 0 }] },
      effects: [{ variableId: 'target-only', operation: 'add', value: 1 }],
    })
    expect(validateFilmRelease(draft)).toEqual([
      { code: 'invalidEdgeRef', path: ['flows', 1, 'edges', 0, 'from'] },
      { code: 'unknownVariable', path: ['flows', 1, 'edges', 0, 'effects', 0, 'variableId'] },
    ])
  })
})

function workshopFilm(): FilmManifestV2 {
  const answer: FilmEdge = {
    id: 'answer', from: intro, to: hall, kind: 'choice', label: 'Answer', order: 1,
    onAcceptEffects: [{ variableId: 'key', operation: 'set', value: true }],
    followUp: {
      timeoutMs: 4000, defaultOptionId: 'yes',
      options: [{ id: 'yes', label: 'Yes', resultEdgeId: 'reply' }],
    },
  }
  const film: FilmManifestV2 = { ...structuredClone(manifest), schemaVersion: 2 }
  const source = film.flows[0]!
  source.nodes[0]!.interactionPlugin = { ...interactionPlugin, slotBindings: { answer: 'answer' } }
  source.edges.push(answer, { id: 'reply', from: intro, to: hall, kind: 'result', label: 'Reply', order: 2 })
  return film
}

describe('FilmManifestV2', () => {
  it('preserves V2 fields while V1 rejects the same nested extensions', () => {
    const film = workshopFilm()
    expect(parseFilmManifest(film)).toEqual(film)
    expect(validateFilmRelease(film)).toEqual([])
    expect(() => parseFilmManifest({ ...film, schemaVersion: 1 })).toThrow()
    Object.assign(film.flows[0]!.edges[2]!, { target: hall })
    expect(() => parseFilmManifest(film)).toThrow()
  })

  it('locates duplicate slots, wrong-kind bindings, and a result edge reused by two outcomes', () => {
    const film = workshopFilm()
    const { nodes, edges } = film.flows[0]!
    nodes[0]!.interactionPlugin!.slotBindings = { answer: 'answer', again: 'answer', decline: 'reply' }
    edges[1]!.followUp!.options.push({ id: 'also', label: 'Also', resultEdgeId: 'reply' })
    expect(validateFilmRelease(parseFilmManifest(film)).map(({ path }) => path)).toEqual(expect.arrayContaining([
      ['flows', 0, 'nodes', 0, 'interactionPlugin', 'slotBindings', 'again'],
      ['flows', 0, 'nodes', 0, 'interactionPlugin', 'slotBindings', 'decline'],
      ['flows', 0, 'edges', 1, 'followUp', 'options', 1, 'resultEdgeId'],
    ]))
  })

  it('locates dangling result references, unbound result edges, and invalid source-scope effects', () => {
    const film = workshopFilm()
    const answer = film.flows[0]!.edges[1]!
    film.flows[1]!.variables.push({ id: 'local', name: 'Local', type: 'integer', initial: 0 })
    answer.onAcceptEffects = [
      { variableId: 'local', operation: 'add', value: 1 },
      { variableId: 'key', operation: 'add', value: 1 },
    ]
    answer.followUp!.options[0]!.resultEdgeId = 'default'
    expect(validateFilmRelease(parseFilmManifest(film)).map(({ path }) => path)).toEqual(expect.arrayContaining([
      ['flows', 0, 'edges', 1, 'onAcceptEffects', 0, 'variableId'],
      ['flows', 0, 'edges', 1, 'onAcceptEffects', 1, 'operation'],
      ['flows', 0, 'edges', 1, 'followUp', 'options', 0, 'resultEdgeId'],
      ['flows', 0, 'edges', 2, 'id'],
    ]))
  })

  it('rejects writes to the declared pity counter and acceptance effects on a continuation', () => {
    const film = workshopFilm()
    const source = film.flows[0]!
    film.variables.push({ id: 'misses', name: 'Misses', type: 'integer', initial: 0 })
    source.edges[0]!.onAcceptEffects = []
    source.edges[1]!.onAcceptEffects = [{ variableId: 'misses', operation: 'add', value: 1 }]
    source.nodes.push({
      id: 'draw', name: 'Draw', media: { kind: 'video', ref: 'draw-video' },
      challenge: {
        kind: 'draw', id: 'cards', label: 'Draw', openAtMs: 0,
        outcomes: [{ id: 'rare', label: 'Rare', weight: 1 }],
        pity: { variableId: 'misses', afterMisses: 2, outcomeId: 'rare' },
      },
    })
    expect(validateFilmRelease(film).map(({ path }) => path)).toEqual(expect.arrayContaining([
      ['flows', 0, 'edges', 0, 'onAcceptEffects'],
      ['flows', 0, 'edges', 1, 'onAcceptEffects', 0, 'variableId'],
    ]))
  })
})
