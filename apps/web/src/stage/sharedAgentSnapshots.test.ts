import {
  applySharedEdits, bindEdit, createSharedAuthority, type SharedActor, type SharedIntent, type SharedResult,
} from '@dreamerbird/workbench/collaboration'
import { readScene } from '@camera-sdk/collaboration/domainScene.js'
import { parseCameraAgentCommand, type SnapshotOperation } from '@dreamloom/script-core'
import { expect, test } from 'vitest'
import { runtimeResources, snapshotCommands } from './sharedAgentSnapshots.js'

const position = { x: 0, y: 0, z: 0 }
function scene() {
  return {
    definitionVersion: '0.4.0', revisionHistory: ['initial'],
    sheetsById: { Scene: {
      staticOverrides: { byObject: {
        Placements: { list: JSON.stringify([
          { key: 'Source:Box', uid: 'source-uid', position, primitive: 'box' },
          { key: 'Destination', uid: 'destination-uid', position, primitive: 'box' },
          { key: 'Sphere', uid: 'sphere-uid', position, primitive: 'sphere' },
        ]) },
        Anchors: { list: JSON.stringify(['Origin', 'Endpoint']) },
        Origin: { position: { x: 4 } }, Endpoint: { position: { x: 2 } },
      } },
      sequence: { type: 'PositionalSequence', length: 8, subUnitsPerUnit: 24, tracksByObject: {} },
    } },
  }
}

function edits(state: unknown, operation: SnapshotOperation) {
  const command = parseCameraAgentCommand({ type: 'editStage', sceneId: 'stage', expectedRevision: 0, operation })
  expect(command).toMatchObject({ operation })
  return snapshotCommands(state, operation).map(edit => bindEdit(edit.uid, edit))
}

test('pastes the sampled frame into the destination curve using the registered object identities', () => {
  const key = (uid: string, id: string, time: number, value: number) =>
    bindEdit(uid, { operation: 'transform_key', args: ['add_key', 'position.x', id, time, value] })
  const initial = applySharedEdits(scene(), [
    key('source-uid', 'source-key', 1, 7), key('destination-uid', 'earlier-key', 2, 9),
  ]).state
  const operation = {
    type: 'pasteObjectSnapshot', objectId: 'model:Destination', sourceObjectId: 'model:Source:Box',
    copySeconds: 1, pasteSeconds: 3,
  } as const
  const { state } = applySharedEdits(initial, edits(initial, operation))
  expect(readScene(state).tracks['Source:Box']).toEqual(readScene(initial).tracks['Source:Box'])
  expect(readScene(state).tracks.Destination).toMatchObject({ trackData: {
    'curve-position.x': { keyframes: { byId: {
      'earlier-key': { position: 2, value: 9 }, 'paste-3': { position: 3, value: 7 },
    } } },
  } })
  expect(() => applySharedEdits(initial, edits(initial, { ...operation, objectId: 'model:Sphere' }))).toThrow()
  expect(() => edits(initial, { ...operation, objectId: operation.sourceObjectId }))
    .toThrow(expect.objectContaining({ code: 'INVALID_STAGE_EDIT' }))
})

test('pastes a scene resource snapshot through the same native command', () => {
  const initial = scene()
  const { state } = applySharedEdits(initial, edits(initial, {
    type: 'pasteObjectSnapshot', objectId: 'anchor:Endpoint', sourceObjectId: 'anchor:Origin',
    copySeconds: 0, pasteSeconds: 0,
  }))
  expect(readScene(state).objects.Endpoint).toEqual({ position: { x: 4 } })
})

test('runs a registered extension through delegated authority and restores recorded history', () => {
  const human: SharedActor = { scene: 'stage', id: 'editor', session: 'editor', type: 'human' }
  const authority = createSharedAuthority({ scene: human.scene, state: scene(), now: () => 1, ttl: 50 })
  const success = (result: SharedResult) => {
    if (!result.ok) throw new Error(`${result.code} ${result.message}`)
    return result
  }
  const acquire = (actor: SharedActor, intent: SharedIntent) => {
    const { revision, incarnation } = authority.record()
    return success(authority.handle(actor, { kind: 'acquire', base: revision, incarnation, intent })).lease!
  }
  const commit = (actor: SharedActor, intent: SharedIntent) => {
    const { id, fence } = acquire(actor, intent)
    return success(authority.handle(actor, { kind: 'commit', id, fence, requestId: String(fence) })).receipt
  }
  const apply = (operation: SnapshotOperation) => {
    const { state, revision, incarnation } = authority.record()
    const intent = { kind: 'edit', edits: edits(state, operation) } as const
    const { scope } = success(authority.handle(human, { kind: 'preflight', base: revision, incarnation, intent }))
    if (!scope) throw new Error('Missing preflight scope')
    expect(authority.record().revision).toBe(revision)
    const agent: SharedActor = {
      scene: human.scene, id: 'agent', session: 'agent', type: 'agent',
      delegation: {
        from: human.id, issuerHistory: true, expires: 50, maxEdits: 1, operations: ['runtime_extension'],
        resources: scope.exclusive ? ['*'] : [...new Set([...scope.reads, ...scope.writes])],
      },
    }
    expect(commit(agent, intent)).toMatchObject({ from: human.id, revision: revision + 1 })
  }

  const operation = {
    type: 'runRuntimeExtension', instanceId: 'wind-1', extension: 'wind', version: '1.0.0', objectId: 'model:Destination',
    inputs: { amplitude: 2, frequency: 1 }, seed: 7, startSeconds: 0, endSeconds: 1, fps: 4,
  } as const
  apply(operation)
  const recorded = authority.record().state
  expect(runtimeResources(recorded).catalog).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'wind', version: '1.0.0', property: 'position.x' }),
  ]))
  expect(runtimeResources(recorded).instances).toMatchObject([{
    objectId: operation.objectId, instanceId: operation.instanceId, sampleCount: 5, enabled: true,
  }])
  apply({ type: 'editRuntimeExtension', instanceId: operation.instanceId, action: 'bake' })
  const baked = authority.record().state
  expect(readScene(baked).tracks.Destination).toMatchObject({ trackData: {
    'curve-position.x': { keyframes: { byId: { 'runtime-wind-1-1': { position: 0.25, value: 2 } } } },
  } })
  expect(runtimeResources(baked).instances).toMatchObject([{ enabled: false, baked: true }])
  commit(human, { kind: 'undo' })
  expect(authority.record().state).toEqual(recorded)
  commit(human, { kind: 'redo' })
  expect(authority.record().state).toEqual(baked)
})
