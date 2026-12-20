// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { expect, test } from 'vitest'
import { bindEdit, createSharedAuthority, type SharedActor } from '@dreamerbird/workbench/collaboration'
import { validateGlb } from '@camera-sdk/collaboration/domainAssets.js'
import { readScene } from '@camera-sdk/collaboration/domainScene.js'
import { modelCommand, poseCommand } from '@camera-sdk/collaboration/projectModels.js'
import { parseCameraAgentCommand, parseCameraAgentResult, type AssetOperation } from '@dreamloom/script-core'
import { assetCommands, assetResources } from './sharedAgentAssets.js'

const scene = 'stage'
const human: SharedActor = { id: 'user', session: 'user', scene, type: 'human', canEdit: true }
const models = new Set(['bench', 'chair'])
const missingModel = 'model-' + 'a'.repeat(64)

function setup(placements: Array<{ key: string; uid: string; libraryEntryId: string }> = []) {
  const entries = placements.map(placement => ({ ...placement, position: { x: 0, y: 0, z: 0 } }))
  const authority = createSharedAuthority({
    scene, now: Date.now, ttl: 6000, domainContext: { models },
    state: {
      definitionVersion: '0.4.0', revisionHistory: ['baseline'],
      sheetsById: { Scene: { staticOverrides: { byObject: { Placements: { list: JSON.stringify(entries) } } },
        sequence: { type: 'PositionalSequence', length: 10, subUnitsPerUnit: 24, tracksByObject: {} } } },
    },
  })
  const snapshot = () => authority.record()
  const submit = (actor: SharedActor, edits: ReturnType<typeof bindEdit>[]) => {
    const { revision: base, incarnation } = snapshot()
    const acquired = authority.handle(actor, { kind: 'acquire', base, incarnation, intent: { kind: 'edit', edits } })
    if (!acquired.ok || !acquired.lease) return acquired
    return authority.handle(actor, { kind: 'commit', id: acquired.lease.id, fence: acquired.lease.fence, requestId: 'edit-' + base })
  }
  const execute = (operation: AssetOperation) => {
    const { state, revision: expectedRevision, incarnation } = snapshot()
    const command = parseCameraAgentCommand({ type: 'editStage', sceneId: scene, expectedRevision, operation })
    if (command.type !== 'editStage') throw new Error('Expected editStage')
    const commands = assetCommands(state, operation)
    const edits = commands.map(command => bindEdit(command.uid, command))
    const preflight = authority.handle(human, { kind: 'preflight', base: expectedRevision, incarnation, intent: { kind: 'edit', edits } })
    if (!preflight.ok || !preflight.scope) return preflight
    const { reads, writes, exclusive } = preflight.scope
    const actor: SharedActor = {
      id: 'agent', session: 'agent-' + expectedRevision, scene, type: 'agent', canEdit: true,
      delegation: { from: human.id, operations: commands.map(command => command.operation),
        resources: exclusive ? ['*'] : [...reads, ...writes], expires: Date.now() + 30_000, maxEdits: edits.length },
    }
    const result = submit(actor, edits)
    if (result.ok && result.receipt) {
      expect(result.receipt).toMatchObject({ actor: { type: 'agent' }, from: human.id })
      expect(parseCameraAgentResult({ type: 'editStage', sceneId: scene, revision: result.receipt.revision, operation }, command))
        .toEqual({ type: 'editStage', sceneId: scene, revision: result.receipt.revision, operation })
    }
    return result
  }
  return { snapshot, execute, submit }
}

test('replaces and retries a placed model through the authority', () => {
  const { snapshot, execute } = setup([{ key: 'Prop', uid: 'placement-uid', libraryEntryId: 'bench' }])
  const objectId = 'model:Prop'
  expect(execute({ type: 'replaceModel', objectId, assetId: 'chair' })).toMatchObject({ ok: true })
  expect(execute({ type: 'retryModel', objectId })).toMatchObject({ ok: true })
  expect(snapshot().revision).toBe(2)
  expect(readScene(snapshot().state).items.get('placement-uid')?.entry).toMatchObject({
    libraryEntryId: 'chair', loadAttempt: 2,
  })
  expect(() => execute({ type: 'retryModel', objectId: 'model:placement-uid' })).toThrow(expect.objectContaining({
    code: 'STAGE_OBJECT_UNAVAILABLE',
  }))
})

test('lists a missing asset and repairs all of its references together', () => {
  const { snapshot, execute } = setup(['A', 'B'].map(key => ({ key, uid: 'placed-' + key, libraryEntryId: missingModel })))
  expect(assetResources(snapshot().state)).toEqual([{
    id: missingModel, label: missingModel, assetKind: 'model',
    health: { code: 'MISSING', actions: ['retry', 'cache', 'backup', 'history', 'replace'], objectIds: ['model:A', 'model:B'] },
  }])
  const operation = { type: 'repairAsset', assetId: missingModel, action: 'replace' } as const
  expect(() => parseCameraAgentCommand({ type: 'editStage', sceneId: scene, expectedRevision: 0, operation })).toThrow()
  expect(execute({ ...operation, replacementId: 'unknown' })).toMatchObject({ ok: false })
  expect(snapshot().revision).toBe(0)
  expect(execute({ ...operation, replacementId: 'chair' })).toMatchObject({ ok: true })
  expect(snapshot().revision).toBe(1)
  expect([...readScene(snapshot().state).items.values()].map(item => item.entry.libraryEntryId)).toEqual(['chair', 'chair'])
  expect(assetResources(snapshot().state)).toEqual([])
})

test('observes and commits a manual rig mapping and rejects a stale version', async () => {
  const { snapshot, execute, submit } = setup()
  const bytes = Uint8Array.from(await readFile(new URL('../../public/mannequins/manny-mixamo.glb', import.meta.url)))
  const { bones, gltf } = validateGlb(bytes, false)
  const vertexCount = gltf.meshes.flatMap((mesh: { primitives: Array<{ attributes: { POSITION: number } }> }) =>
    mesh.primitives.map(({ attributes }) => gltf.accessors[attributes.POSITION].count as number))
    .reduce((total: number, count: number) => total + count, 0)
  const model = modelCommand({ name: 'Actor', rig: 'mixamo', boneCount: bones.length, vertexCount, glb: bytes.buffer })
  const pose = poseCommand('Wave', { rig: 'custom', bones: { RightHand: { rotation: [0, 0, 0, 1] } } })
  expect(submit(human, [model, pose].map(command => bindEdit(command.uid, command)))).toMatchObject({ ok: true })

  const resources = assetResources(snapshot().state)
  const target = resources.find(resource => resource.id === model.uid)!
  const source = resources.find(resource => resource.id === pose.uid)!
  expect(target.skeleton?.bones).toHaveLength(bones.length)
  expect(target).not.toHaveProperty('modelBytes')
  expect(source.skeleton?.bones).toMatchObject([{ name: 'RightHand' }])
  const sourceBone = source.skeleton!.bones[0]!
  const targetBone = target.skeleton!.bones.find(bone => bone.name === 'mixamorigLeftHand')!
  const reference = { targetId: target.id, sourceId: source.id }
  const operation = { type: 'mapBones', ...reference, version: 0, overrides: { [sourceBone.id]: targetBone.id } } as const
  expect(execute(operation)).toMatchObject({ ok: true })
  expect(execute(operation)).toMatchObject({ ok: false })
  expect(snapshot().revision).toBe(2)
  expect(assetResources(snapshot().state).find(resource => resource.id === model.uid)?.mappings)
    .toEqual([{ sourceId: pose.uid, version: 1 }])
  expect(execute({ type: 'removeBoneMapping', ...reference, version: 1 })).toMatchObject({ ok: true })
  expect(assetResources(snapshot().state).find(resource => resource.id === model.uid)?.mappings).toBeUndefined()
})
