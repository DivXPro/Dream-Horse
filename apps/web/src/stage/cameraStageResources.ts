import type { WorkbenchApi } from '@dreamerbird/workbench'
import type { delegatedResources } from '@camera-sdk/agent/delegatedResources.js'
import type { CameraAgentCommand } from '@dreamloom/script-core'

type Operation = Extract<CameraAgentCommand, { type: 'editStage' }>['operation']
type ResourceOperation = Extract<Operation, { type: 'editPath' | 'createAnchor' | 'setAnchorParent' | 'setCameraAim' }>

export async function editStageResource(
  api: WorkbenchApi | ReturnType<typeof delegatedResources>,
  operation: ResourceOperation,
  expectedRevision: number,
) {
  if (operation.type === 'createAnchor') {
    const { revision, objectId } = await api.anchors.create({ position: operation.position, expectedRevision })
    return { revision, operation: { ...operation, objectId } }
  }
  if (operation.type === 'setAnchorParent') {
    const { objectId, parent } = operation
    const { revision } = parent === null
      ? await api.anchors.clearParent({ objectId, expectedRevision })
      : await api.anchors.setParent({ objectId, parent, expectedRevision })
    return { revision, operation }
  }
  if (operation.type === 'setCameraAim') {
    const { objectId, target } = operation
    const { revision } = await api.cameras.setAimTarget({ objectId, target: target ?? '', expectedRevision })
    return { revision, operation }
  }
  const { edit, pathId } = operation
  const path = { pathId, expectedRevision }
  const { paths } = api
  switch (edit.kind) {
    case 'add':
    case 'insert': {
      const { revision, pointKey } = edit.kind === 'add'
        ? await paths.addPoint({ ...path, ...(edit.position && { position: edit.position }) })
        : await paths.insertPoint({ ...path, pointKey: edit.pointKey })
      return { revision, operation: { ...operation, createdPointKey: pointKey } }
    }
    case 'delete': {
      const { revision, pathDeleted } = await paths.deletePoint({ ...path, pointKey: edit.pointKey })
      return { revision, operation: { ...operation, pathDeleted } }
    }
    case 'closed': {
      const { revision } = await paths.setClosed({ ...path, closed: edit.closed })
      return { revision, operation }
    }
    case 'timing': {
      const { revision } = await paths.setPointTiming({ ...path, pointKey: edit.pointKey, u: edit.u })
      return { revision, operation }
    }
    case 'update': {
      const { pointKey, position, tilt, handleType, handles } = edit
      const { revision } = await paths.updatePoint({
        ...path, pointKey, ...(position && { position }), ...(tilt !== undefined && { tilt }),
        ...(handleType && { handleType }), ...(handles && { handles }),
      })
      return { revision, operation }
    }
  }
}
