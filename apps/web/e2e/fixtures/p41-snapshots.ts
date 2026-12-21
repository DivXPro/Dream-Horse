import { expect } from '@playwright/test'
import type { GestureHarness } from './stage-gestures.js'

export async function checkAgentSnapshots({ edit, send, read, undo, redo, reopen }: GestureHarness) {
  const source = 'model:SnapshotSource'
  const destination = 'model:SnapshotTarget'
  const animated = 'model:RuntimeTrack'
  for (const [name, x] of [['SnapshotSource', 0], ['SnapshotTarget', 3], ['RuntimeTrack', 0]] as const) {
    await edit({ type: 'placePrimitive', kind: 'box', name, position: { x, y: 0, z: 0 } })
  }
  await edit({ type: 'executePipe', script: [
    `source = object("${source}") | keyframe("position.x", 1, 7)`,
    `destination = object("${destination}") | keyframe("position.x", 2, 9)`,
  ].join('\n') })

  const tracks = async () => (await read()).sheetsById.Scene.sequence.tracksByObject
  const original = await tracks()
  const paste = {
    type: 'pasteObjectSnapshot', sourceObjectId: source, objectId: destination, copySeconds: 1, pasteSeconds: 3,
  }
  expect((await edit(paste)).operation).toEqual(paste)
  const pasted = await tracks()
  expect(pasted.SnapshotSource).toEqual(original.SnapshotSource)
  const targetId = pasted.SnapshotTarget.trackIdByPropPath['["position","x"]']
  expect(Object.values(pasted.SnapshotTarget.trackData[targetId].keyframes.byId)).toEqual(expect.arrayContaining([
    expect.objectContaining({ position: 2, value: 9 }),
    expect.objectContaining({ position: 3, value: 7 }),
  ]))
  const { revision } = await send({ type: 'inspect' })
  await send({
    type: 'editStage', expectedRevision: revision, operation: { ...paste, objectId: source },
  }, 'INVALID_STAGE_EDIT')
  expect((await send({ type: 'inspect' })).revision).toBe(revision)

  const list = async () => (await send({ type: 'listResources', kind: 'runtimeExtensions', query: 'wind' })).entries
  const instanceId = 'wind-shot'
  expect(await list()).toEqual([expect.objectContaining({
    id: 'wind@1.0.0', details: expect.objectContaining({ mode: 'deterministic', property: 'position.x' }),
  })])
  const run = {
    type: 'runRuntimeExtension', instanceId, extension: 'wind', version: '1.0.0', objectId: animated,
    inputs: { amplitude: 2, frequency: 1 }, seed: 7, startSeconds: 0, endSeconds: 1, fps: 4,
  }
  expect((await edit(run)).operation).toEqual(run)
  const instance = async () => (await list()).find((row: { id: string }) => row.id === instanceId)?.details
  expect(await instance()).toMatchObject({ objectId: animated, enabled: true, sampleCount: 5 })
  const change = async (action: 'pause' | 'replay' | 'bake') => {
    const operation = { type: 'editRuntimeExtension', instanceId, action }
    expect((await edit(operation)).operation).toEqual(operation)
  }
  await change('pause')
  expect(await instance()).toMatchObject({ enabled: false, baked: false })
  await change('replay')
  expect(await instance()).toMatchObject({ enabled: true, baked: false })
  await change('bake')
  const baked = await tracks()
  const runtimeTrack = baked.RuntimeTrack.trackIdByPropPath['["position","x"]']
  expect(baked.RuntimeTrack.trackData[runtimeTrack].keyframes.byId).toMatchObject({
    [`runtime-${instanceId}-1`]: { position: 0.25, value: 2 },
  })
  await undo()
  expect(await tracks()).toEqual(pasted)
  expect(await instance()).toMatchObject({ enabled: true, baked: false })
  await redo()
  await reopen()
  expect(await tracks()).toEqual(baked)
  expect(await instance()).toMatchObject({ enabled: false, baked: true })
}
