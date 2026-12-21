import { applySharedEdits, bindEdit } from '@dreamerbird/workbench/collaboration'
import { type ActionEditorChannel } from '@camera-sdk/actionEditor/keys.js'
import { createActionEditorSession } from '@camera-sdk/actionEditor/session.js'
import { animation } from '@camera-sdk/collaboration/domainAnimation.js'
import { readScene } from '@camera-sdk/collaboration/domainScene.js'
import { expect, test } from 'vitest'
import { pipeActionCommands, sharedActionCommands } from './sharedAgentActions.js'

const uid = 'film'
const fps = 24
const durationMs = 1032
const strip = {
  id: 'slide', assetId: 'local:object-transform', baked: true, actionId: 'travel',
  startMs: 0, sourceInMs: 0, sourceOutMs: durationMs, sourceDurationMs: durationMs,
  objectChannels: ['position', 'scale'],
}
const channels: ActionEditorChannel[] = [
  { kind: 'position', keys: [
    { id: 'a', timeMs: 137, value: { x: 2, y: 0, z: 0 }, interpolation: 'hold' },
    { id: 'c', timeMs: 239, value: { x: 3, y: 0, z: 0 }, componentCurves: { 'position.x': { interpolation: 'hold' } } },
  ] },
  { kind: 'scale', keys: [
    { id: 'b', timeMs: 239, value: { x: 2, y: 2, z: 2 } },
  ] },
]
const raw = JSON.stringify({
  version: 2, tracks: [{ id: 'main', kind: 'object', strips: [strip] }],
  actions: [{ id: strip.actionId, channels }],
})
const position = { x: 0, y: 0, z: 0 }
const state = { sheetsById: { Scene: {
  staticOverrides: { byObject: {
    Placements: { list: JSON.stringify([{ key: 'Film', uid, position, primitive: 'box' }]) },
    Film: { animationTracks: raw },
  } },
  sequence: { type: 'PositionalSequence', length: 10, subUnitsPerUnit: fps, tracksByObject: {} },
} } }
const keys = [
  { timeMs: 137, channel: { kind: 'position' } },
  { timeMs: 239, channel: { kind: 'scale' } },
] as const

test('preserves key identities and curves when moving through selected times', () => {
  const plan = sharedActionCommands(uid, raw, {
    type: 'editActionKeys', objectId: 'model:Film', clipId: strip.id,
    keys: [keys[0], { timeMs: 239, channel: { kind: 'position' } }],
    edit: { kind: 'move', deltaMs: 102 },
  }, fps)
  const updated = applySharedEdits(state, plan.commands.map(edit => bindEdit(edit.uid, edit))).state
  const item = readScene(updated).items.get(uid)
  expect(animation(item?.props.animationTracks)?.actions?.[0]?.channels[0]?.keys).toEqual([
    { ...channels[0]!.keys[0], timeMs: 239 },
    { ...channels[0]!.keys[1], timeMs: 341 },
  ])
})

test('rejects two times that resolve to the same selected key', () => {
  expect(() => sharedActionCommands(uid, raw, {
    type: 'editActionKeys', objectId: 'model:Film', clipId: strip.id,
    keys: [keys[0], { ...keys[0], timeMs: keys[0].timeMs + 0.0000001 }],
    edit: { kind: 'move', deltaMs: 50 },
  }, fps)).toThrow(expect.objectContaining({ code: 'INVALID_STAGE_EDIT' }))
})

test.each([
  { edit: { kind: 'move', deltaMs: 21 }, command: 'action_move_keys', seconds: 0.021 },
  { edit: { kind: 'move', deltaMs: 791 }, command: 'action_move_keys', seconds: 0.791 },
  { edit: { kind: 'duplicate', deltaMs: 200 }, command: 'action_duplicate_keys', seconds: 0.2 },
  { edit: { kind: 'copy', toTimeMs: 342 }, command: 'action_copy_keys', seconds: 0.342 },
] as const)('matches Studio snapping for $edit', ({ edit, command, seconds }) => {
  const studio = createActionEditorSession({
    strip, channels, durationMs, sceneTimeMs: 0, framesPerSecond: fps,
    sample: () => ({ object: {}, bones: {} }), onApply: () => {},
  })
  expect(studio.selectKeys([{ kind: 'position', keyId: 'a' }, { kind: 'scale', keyId: 'b' }])).toBe(true)
  const edited = edit.kind === 'move' ? studio.moveKeys(edit.deltaMs)
    : edit.kind === 'duplicate' ? studio.duplicateKeys(edit.deltaMs)
      : studio.copyKeys() && studio.pasteKeys(edit.toTimeMs)
  expect(edited).toBe(true)
  const expected = studio.getSnapshot().channels.map(channel => channel.keys)
  const structured = sharedActionCommands(uid, raw, {
    type: 'editActionKeys', objectId: 'model:Film', clipId: strip.id, keys: [...keys], edit, snapToFrame: true,
  }, fps)
  const pipe = pipeActionCommands(uid, raw, strip.id, {
    text: command,
    args: [keys.map(({ channel, timeMs }) => [channel.kind, timeMs / 1000]), seconds],
    options: new Map([['snap', true]]),
  }, fps)
  for (const { commands } of [structured, pipe]) {
    const updated = applySharedEdits(state, commands.map(edit => bindEdit(edit.uid, edit))).state
    const item = readScene(updated).items.get(uid)
    const actual = animation(item?.props.animationTracks)?.actions?.[0]?.channels.map(channel => channel.keys)
    expect(actual?.map(channel => channel.length)).toEqual(expected.map(channel => channel.length))
    expected.forEach((channel, index) => channel.forEach(({ timeMs, value, interpolation }, keyIndex) => {
      const key = actual?.[index]?.[keyIndex]
      expect(key?.timeMs).toBeCloseTo(timeMs, 6)
      expect(key?.value).toEqual(value)
      expect(key?.interpolation).toEqual(interpolation)
    }))
  }
})

test('rejects unknown grouped action names instead of generating duplicates', () => {
  expect(() => pipeActionCommands(uid, raw, strip.id, {
    text: 'action_typo_keys',
    args: [keys.map(({ channel, timeMs }) => [channel.kind, timeMs / 1000]), 0.2],
    options: new Map(),
  }, fps)).toThrow(expect.objectContaining({ code: 'INVALID_STAGE_EDIT' }))
})
