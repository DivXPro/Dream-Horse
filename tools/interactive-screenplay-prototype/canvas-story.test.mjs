import assert from 'node:assert/strict'
import test from 'node:test'
import { createPlay, draft } from './canvas-story.mjs'

test('the warehouse counter belongs to the canvas and resets in a new play', () => {
  const play = createPlay(draft)
  const { globalValues, canvasValues } = play.view()
  assert.equal(globalValues.key, false)
  assert.equal(Object.hasOwn(globalValues, 'replays'), false)
  assert.equal(canvasValues.replays, 0)

  for (const edge of ['review', 'review']) assert(play.choose(edge))
  assert.equal(play.view().canvasValues.replays, 2)
  assert.equal(play.view().globalValues.code, true)
  assert.equal(createPlay(draft).view().canvasValues.replays, 0)
})

test('Play advances through opening, return and ending scenes while retaining their text', () => {
  const play = createPlay(draft)
  const visited = () => play.view().trail.map(({ node }) => node.id)
  assert.deepEqual(visited(), ['entrance', 'search'])
  assert.deepEqual(play.view().options.map(({ id }) => id), ['search-desk', 'review'])

  assert(play.choose('search-desk'))
  assert.deepEqual(visited(), ['entrance', 'search', 'key', 'search'])
  assert(play.view().globalValues.key)
  assert.deepEqual(play.view().options.map(({ id }) => id), ['review', 'open-door'])

  assert(play.choose('open-door'))
  assert.deepEqual(visited(), ['entrance', 'search', 'key', 'search', 'side-door', 'deck'])
  assert.equal(play.view().trail.at(-1).node.ending, '抵达对岸')
  assert.deepEqual(play.view().options, [])
})

test('automatic continuation waits for the current video to end', () => {
  const sample = structuredClone(draft)
  sample.canvases[0].nodes[0].media = { kind: 'video' }
  const play = createPlay(sample)
  const { current, pendingMedia, options } = play.view()
  assert.equal(current.nodeId, 'entrance')
  assert.equal(pendingMedia.kind, 'video')
  assert.deepEqual(options, [])
  assert(!play.choose('enter'))

  assert(play.completeMedia(pendingMedia.visit))
  assert.equal(play.view().current.nodeId, 'search')
  assert.deepEqual(play.view().options.map(({ id }) => id), ['search-desk', 'review'])
  assert(!play.completeMedia(pendingMedia.visit))
})

test('a video at a choice node finishes once per visit before showing its choices', () => {
  const sample = structuredClone(draft)
  const search = sample.canvases[0].nodes.find(({ id }) => id === 'search')
  search.media = { kind: 'video' }
  search.effects = [{ variableId: 'replays', operation: 'add', value: 1 }]
  const play = createPlay(sample)

  const first = play.view().pendingMedia
  assert.equal(play.view().canvasValues.replays, 1)
  assert(!play.choose('search-desk'))
  assert(play.completeMedia(first.visit))
  assert(play.choose('search-desk'))

  const second = play.view().pendingMedia
  assert.equal(play.view().canvasValues.replays, 2)
  assert(!play.completeMedia(first.visit))
  assert.deepEqual(play.view().options, [])
  assert(play.completeMedia(second.visit))
  assert.deepEqual(play.view().options.map(({ id }) => id), ['review', 'open-door'])
  assert.equal(play.view().canvasValues.replays, 2)
})

test('automatic routing uses the first eligible continuation when no choice is available', () => {
  const sample = structuredClone(draft)
  const { edges } = sample.canvases[0]
  const entrance = sample.entry
  const deck = { ...entrance, nodeId: 'deck' }
  edges.unshift({
    id: 'requires-key', from: entrance, to: deck, kind: 'continue',
    rule: { mode: 'all', checks: [{ variableId: 'key', operator: 'eq', value: true }] },
  })
  edges.push({ id: 'later', from: entrance, to: deck, kind: 'continue' })
  edges.push({ id: 'fallback', from: { ...entrance, nodeId: 'search' }, to: deck, kind: 'continue' })
  assert.equal(createPlay(sample).view().current.nodeId, 'search')

  sample.variables.find(({ id }) => id === 'key').initial = true
  assert.equal(createPlay(sample).view().trail.at(-1).edgeId, 'requires-key')

  sample.variables.find(({ id }) => id === 'key').initial = false
  sample.canvases[0].edges = edges.filter(({ kind }) => kind !== 'choice')
  assert.equal(createPlay(sample).view().trail.at(-1).edgeId, 'fallback')
})

test('automatic routing can revisit a scene when an update changes its exit condition', () => {
  const sample = structuredClone(draft)
  const warehouse = sample.canvases[0]
  const camera = { ...sample.entry, nodeId: 'camera' }
  sample.entry = camera
  warehouse.edges.unshift({
    id: 'replay-once', from: camera, to: camera, kind: 'continue',
    rule: { mode: 'all', checks: [{ variableId: 'replays', operator: 'eq', value: 1 }] },
  })
  const { trail, canvasValues, globalValues } = createPlay(sample).view()
  assert.deepEqual(trail.map(({ node }) => node.id), ['camera', 'camera', 'search'])
  assert.equal(canvasValues.replays, 2)
  assert.equal(globalValues.code, true)
})

test('an uninterrupted automatic loop pauses Play', () => {
  const sample = structuredClone(draft)
  sample.canvases[0].edges[0].to = sample.entry
  const { autoAdvancePaused, options } = createPlay(sample).view()
  assert.equal(autoAdvancePaused, true)
  assert.deepEqual(options, [])
})

test('cross-canvas edges use source variables and destination nodes use destination variables', () => {
  const sample = structuredClone(draft)
  const warehouse = sample.canvases[0]
  const camera = { canvasId: warehouse.id, nodeId: 'camera' }
  const destination = { canvasId: 'deck', nodeId: 'arrive' }
  warehouse.edges.push({
    id: 'cross', from: camera, to: destination, kind: 'choice',
    rule: { mode: 'all', checks: [{ variableId: 'replays', operator: 'eq', value: 1 }] },
    effects: [
      { variableId: 'key', operation: 'set', value: true },
      { variableId: 'replays', operation: 'add', value: 2 },
      { variableId: 'deck-only', operation: 'set', value: true },
    ],
  })
  warehouse.edges.push({
    id: 'foreign-check', from: camera, to: destination, kind: 'choice',
    rule: { mode: 'all', checks: [{ variableId: 'deck-only', operator: 'eq', value: false }] },
  })
  sample.canvases.push({
    id: 'deck',
    variables: [
      { id: 'replays', name: '回看次数', type: 'integer', initial: 10 },
      { id: 'deck-only', name: '甲板标记', type: 'boolean', initial: false },
    ],
    nodes: [{
      id: 'arrive', blocks: [],
      effects: [{ variableId: 'replays', operation: 'add', value: 1 }],
    }],
    edges: [{ id: 'back', from: destination, to: camera, kind: 'choice' }],
  })

  const play = createPlay(sample)
  assert(play.choose('review'))
  assert(!play.choose('foreign-check'))
  assert(play.choose('cross'))
  assert.equal(play.view().globalValues.key, true)
  assert.deepEqual(play.view().canvasValues, { replays: 11, 'deck-only': false })
  assert(play.choose('back'))
  assert.equal(play.view().globalValues.key, true)
  assert.deepEqual(play.view().canvasValues, { replays: 4 })
})
