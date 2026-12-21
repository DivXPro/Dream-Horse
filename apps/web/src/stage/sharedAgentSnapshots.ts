import { listRuntime, runtimeCatalog, type EditCommand, type RuntimeManifest } from '@dreamerbird/workbench/collaboration'
import { propertyTargets } from '@camera-sdk/collaboration/domainProperty.js'
import { readScene } from '@camera-sdk/collaboration/domainScene.js'
import { CameraAgentError, type SnapshotOperation } from '@dreamloom/script-core'

export function resolver(state: unknown) {
  const index = readScene(state)
  const ids = new Map([...index.items.values()].map(item => ['model:' + item.key, item.uid]))
  for (const { uid } of propertyTargets(index)) ids.set(uid, uid)
  for (const [type, keys] of [['camera', index.cameras], ['path', index.paths], ['anchor', index.anchors]] as const) {
    for (const key of keys) {
      const id = type + ':' + key
      if (!index.items.has(id)) ids.set(id, id)
    }
  }
  return (id: string) => {
    const uid = ids.get(id)
    if (!uid) throw new CameraAgentError('STAGE_OBJECT_UNAVAILABLE')
    return uid
  }
}

export function snapshotCommands(state: unknown, op: SnapshotOperation): EditCommand[] {
  if (op.type === 'pasteObjectSnapshot') {
    const resolve = resolver(state)
    const uid = resolve(op.objectId)
    const sourceUid = resolve(op.sourceObjectId)
    if (uid === sourceUid) throw new CameraAgentError('INVALID_STAGE_EDIT')
    return [{ uid, operation: 'paste_snapshot', args: [sourceUid, op.copySeconds, op.pasteSeconds] }]
  }

  const payload = op.type === 'editRuntimeExtension' ? { action: op.action } : {
    action: 'run', extension: op.extension, version: op.version, target: resolver(state)(op.objectId),
    inputs: op.inputs, seed: op.seed, start: op.startSeconds, end: op.endSeconds, fps: op.fps,
  }
  return [{ uid: 'runtime:' + op.instanceId, operation: 'runtime_extension', args: [JSON.stringify(payload)] }]
}

export function runtimeResources(state: unknown, registered?: RuntimeManifest[]) {
  const catalog = registered ?? runtimeCatalog()
  const items = readScene(state).items
  const instances = listRuntime(state, catalog).map(({ target, samples, ...instance }) => {
    const item = items.get(target)
    return { ...instance, objectId: item ? 'model:' + item.key : null, sampleCount: samples.length }
  })
  return { catalog, instances }
}
