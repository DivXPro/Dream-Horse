import { describe, expect, it } from 'vitest'
import { parseFilmManifest, validateFilmRelease } from '../src/index.js'
import type { FilmManifestV1 } from '../src/index.js'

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

describe('FilmManifestV1', () => {
  it('reads incomplete drafts and rejects unsupported versions', () => {
    const draft = parseFilmManifest({ schemaVersion: 1, variables: [], flows: [] })
    expect(validateFilmRelease(draft)).toEqual([{ code: 'missingEntry', path: ['entry'] }])
    expect(() => parseFilmManifest({ ...draft, schemaVersion: 2 })).toThrow()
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
