import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { scenes, start, choose, rewind, view, connections, draft, createStory } = createRequire(import.meta.url)('./story.js')

function run(...choices) {
  return choices.reduce(choose, start())
}

function lastText(run) {
  return view(run).transcript.findLast(({ kind }) => kind === 'text')?.text
}

test('the chosen branch preserves screenplay block types and continues through the shared block once', () => {
  const greeted = view(run('greet')).transcript
  const passed = view(run('pass')).transcript
  assert.deepEqual(greeted.filter(({ kind, sceneId }) => kind === 'text' && sceneId === 'gate').map(({ blockId }) => blockId), [
    'gate-opening', 'gate-greet-action', 'gate-greet-cue', 'gate-greet-dialogue', 'gate-common',
  ])
  assert.equal(greeted.find(({ blockId }) => blockId === 'gate-greet-dialogue').type, 'dialogue')
  assert(passed.some(({ blockId }) => blockId === 'gate-pass-action'))
  assert(!passed.some(({ blockId }) => blockId === 'gate-greet-dialogue'))
  assert.equal(passed.filter(({ blockId }) => blockId === 'gate-common').length, 1)
})

test('a nested choice pauses inside its selected branch and rewinds independently', () => {
  const nested = run('greet', 'rescue', 'testify', 'call')
  assert.equal(view(nested).groupId, 'warehouse-call-options')
  assert.deepEqual(view(nested).choices.map(({ id }) => id), ['askCargo', 'askTime'])
  const answered = choose(nested, 'askCargo')
  assert.equal(view(answered).groupId, 'warehouse-options')
  assert.equal(answered.current.trail.at(-1).edgeId, 'askCargo')
  assert(view(answered).transcript.some(({ blockId }) => blockId === 'warehouse-call-common'))
  assert.deepEqual(rewind(answered), nested)
})

test('editing typed blocks and jump targets changes the new preview and the derived map', () => {
  const edited = structuredClone(draft)
  const group = edited.scenes.gate.blocks.find(({ id }) => id === 'gate-options')
  const greet = group.options.find(({ id }) => id === 'greet')
  greet.label = '请保安帮忙'
  greet.blocks.find(({ type }) => type === 'dialogue').text = '渡轮要开了。'
  group.options.reverse()
  edited.scenes.gate.blocks.find(({ id }) => id === 'gate-to-pier').target.id = 'ferry'

  const preview = createStory(edited)
  assert.deepEqual(preview.view(preview.start()).choices.map(({ id }) => id), ['pass', 'greet'])
  const progressed = preview.choose(preview.start(), 'greet')
  assert.equal(progressed.current.sceneId, 'ferry')
  assert.equal(preview.view(progressed).transcript.find(({ blockId }) => blockId === 'gate-greet-dialogue').text, '渡轮要开了。')
  assert(preview.connections().some(({ id, to, label }) => id === 'greet' && to === 'ferry' && label === '请保安帮忙'))
  assert.equal(run('greet').current.sceneId, 'pier')
})

test('two local choices share the pier and retain different output', () => {
  const greet = run('greet')
  const pass = run('pass')
  assert.equal(greet.current.sceneId, 'pier')
  assert.equal(pass.current.sceneId, 'pier')
  assert.notDeepEqual(view(greet).transcript, view(pass).transcript)
})

test('the two warehouse routes carry different state and rewind restores it', () => {
  const witness = run('greet', 'rescue', 'testify')
  const alarm = run('pass', 'chase', 'smash')
  assert.equal(witness.current.sceneId, 'warehouse')
  assert.equal(alarm.current.sceneId, 'warehouse')
  assert.equal(witness.current.flags.witness, true)
  assert.equal(alarm.current.flags.alarm, true)
  assert.equal(view(witness).choices.find(({ id }) => id === 'call').blocked, undefined)
  assert.match(view(alarm).choices.find(({ id }) => id === 'call').blocked, /证人/)
  assert.match(lastText(alarm), /清空仓库/)
  const previous = rewind(alarm)
  assert.equal(previous.current.sceneId, 'bridge')
  assert.equal(previous.current.flags.alarm, false)
  assert.equal(previous.current.visits.warehouse, undefined)
  assert.equal(choose(previous, 'tail').current.flags.manifest, false)
})

test('warehouse loop supports one-time, repeatable and visit-dependent content', () => {
  const first = run('greet', 'rescue', 'testify', 'search', 'review')
  assert.match(lastText(first), /装货/)
  const second = choose(first, 'review')
  assert.match(lastText(second), /销毁/)
  assert.match(view(second).choices.find(({ id }) => id === 'search').blocked, /已经/)
  assert.equal(choose(second, 'search'), second)
  assert.match(lastText(rewind(second)), /装货/)
})

test('play output accumulates every scene, choice and response', () => {
  const started = start()
  assert.deepEqual(view(started).transcript.map(({ kind }) => kind), ['scene', 'text'])
  assert.equal(view(started).transcript[0].sceneId, 'gate')

  const progressed = run('greet', 'rescue', 'testify')
  const transcript = view(progressed).transcript
  const sceneIds = transcript.filter(({ kind }) => kind === 'scene').map(({ sceneId }) => sceneId)
  const choiceLabels = transcript.filter(({ kind }) => kind === 'choice').map(({ label }) => label)
  assert.deepEqual(sceneIds, ['gate', 'pier', 'clinic', 'warehouse'])
  assert.deepEqual(choiceLabels, ['跟保安打招呼', '救落水者', '说服他作证'])
  assert(transcript.some(({ kind, text }) => kind === 'text' && text.includes('今晚风大')))
  assert(transcript.some(({ kind, text }) => kind === 'text' && text.includes('号码')))
  assert.match(transcript.map(({ text }) => text ?? '').join(''), /渡轮鸣笛/)
  assert.match(transcript.filter(({ kind }) => kind === 'scene').map(({ title }) => title).join(''), /医务室/)
})

test('rewind and in-scene loops restore or append transcript without duplicating scenes', () => {
  const first = run('pass', 'chase', 'smash', 'review')
  const beforeRewind = view(first).transcript
  const second = choose(first, 'review')
  const afterSecond = view(second).transcript
  assert.equal(afterSecond.filter(({ kind, sceneId }) => kind === 'scene' && sceneId === 'warehouse').length, 1)
  assert.equal(afterSecond.filter(({ kind, text }) => kind === 'text' && text.includes('销毁')).length, 1)
  assert.deepEqual(rewind(second).current.transcript, first.current.transcript)
  assert.deepEqual(beforeRewind, view(rewind(second)).transcript)
  const fallback = run('pass', 'chase', 'smash', 'leave')
  const fallbackTranscript = view(fallback).transcript
  assert(fallbackTranscript.some(({ kind, label }) => kind === 'choice' && /自动继续/.test(label)))
  assert(fallbackTranscript.some(({ kind, text }) => kind === 'text' && /警报封锁/.test(text)))
  assert.equal(fallbackTranscript.at(-1).sceneId, 'blocked')
})

test('conditional routes, automatic fallback and endings are represented in the trail', () => {
  const enough = run('greet', 'rescue', 'testify', 'search', 'leave', 'mainExit')
  assert.equal(enough.current.sceneId, 'police')
  assert.equal(view(enough).ending, '警方立案')
  const blocked = run('pass', 'chase', 'smash', 'leave')
  assert.equal(blocked.current.sceneId, 'blocked')
  assert.equal(blocked.current.trail.at(-1).edgeId, 'fallback')
  assert.equal(rewind(blocked).current.sceneId, 'warehouse')
  const key = run('greet', 'rescue', 'protect', 'leave')
  assert.equal(view(key).choices.find(({ id }) => id === 'serviceExit').blocked, undefined)
  assert.equal(view(run('pass', 'ferry')).ending, '抵达对岸')
  assert.equal(view(run('pass', 'chase', 'report')).ending, '目送货船离港')
  assert.equal(view(run('pass', 'chase', 'tail', 'search', 'leave', 'mainExit')).ending, '线索暂存')
})

test('the map uses the same connections as play, including loops and fallback', () => {
  const edges = connections()
  assert.equal(new Set(edges.map(({ id }) => id)).size, edges.length)
  assert(edges.every(({ from, to }) => scenes[from] && scenes[to]))
  assert(edges.some(({ id, from, to }) => id === 'review' && from === to))
  assert(edges.some(({ id, automatic }) => id === 'fallback' && automatic))
  assert.equal(edges.filter(({ from, to }) => from === 'gate' && to === 'pier').length, 2)
})
