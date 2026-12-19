import type { WorkbenchApi, WorkbenchHandle, PoseBones, PoseEntry, SceneObjectId } from '@dreamerbird/workbench'
import type { ObjectAddressKey, SheetId } from '@dreamerbird/core'
import { getCoreTicker } from '@dreamerbird/core'
import { CameraAgentError, type CameraAgentCommand } from '@dreamloom/script-core'
import { assertCameraAgentActive } from './desktopCamera.js'

type PoseOperation = Extract<Extract<CameraAgentCommand, { type: 'editStage' }>['operation'],
  { type: 'applyPose' | 'applyCustomPose' }>
type AdjustPose = Extract<Extract<CameraAgentCommand, { type: 'editStage' }>['operation'], { type: 'adjustPose' }>

export async function withPoseControls<T>(
  api: WorkbenchApi, objectId: SceneObjectId, timeSeconds: number, signal: AbortSignal,
  execute: () => Promise<T>,
): Promise<T> {
  const timeline = await api.sequence.getState()
  if (timeSeconds > timeline.length) throw new CameraAgentError('INVALID_STAGE_EDIT')
  assertCameraAgentActive(signal)
  await api.sequence.seek({ position: timeSeconds })
  let started = false
  try {
    await api.poses.session.start({ objectId })
    started = true
    assertCameraAgentActive(signal)
    return await execute()
  } finally {
    if (started) await api.poses.session.cancel().catch(() => {})
    await api.sequence.seek({ position: timeline.position })
  }
}

export async function adjustCharacterPose(
  api: WorkbenchApi, operation: AdjustPose, expectedRevision: number, signal: AbortSignal,
) {
  return withPoseControls(api, operation.objectId, operation.timeSeconds, signal, async () => {
    const { revision } = await api.scene.getSnapshot()
    if (revision !== expectedRevision) throw new CameraAgentError('REVISION_CONFLICT')
    const { points } = await api.poses.session.listIkPoints()
    for (const target of operation.targets) {
      const point = points.find(({ pointId }) => pointId === target.pointId)
      if (!point || (target.quaternion && !point.canRotate)) throw new CameraAgentError('INVALID_STAGE_EDIT')
    }
    for (const target of operation.targets) {
      assertCameraAgentActive(signal)
      await api.poses.session.setIkTarget({
        pointId: target.pointId, mode: operation.mode,
        ...(target.position && { position: target.position }),
        ...(target.quaternion && { quaternion: target.quaternion }),
      })
    }
    assertCameraAgentActive(signal)
    if ((await api.scene.getSnapshot()).revision !== expectedRevision) throw new CameraAgentError('REVISION_CONFLICT')
    await api.poses.session.commit()
    await new Promise<void>((resolve) => getCoreTicker().onNextTick(() => resolve()))
    return { revision: (await api.scene.getSnapshot()).revision }
  })
}

export async function readCharacterRig(
  api: WorkbenchApi, objectId: SceneObjectId, readScene: WorkbenchHandle['getCommittedSceneState'],
) {
  const object = await api.objects.get({ objectId })
  if (!object.mounted) throw new CameraAgentError('STAGE_OBJECT_UNAVAILABLE')
  if (typeof object.props?.defaultPose !== 'string') throw new CameraAgentError('INVALID_STAGE_EDIT')

  const objects = readScene().sheetsById['Scene' as SheetId]?.staticOverrides?.byObject
  const list = objects?.['Placements' as ObjectAddressKey]?.list
  // The scene summary omits the model asset. Reading the committed placement
  // by key preserves the rig lookup after renames without advancing revision.
  let placements: unknown
  try { placements = typeof list === 'string' ? JSON.parse(list) : undefined } catch { return undefined }
  if (!Array.isArray(placements)) return undefined
  const placement = placements.find((entry) => entry?.key === object.key)
  if (placement?.primitive) throw new CameraAgentError('INVALID_STAGE_EDIT')
  if (typeof placement?.libraryEntryId !== 'string') return undefined

  const model = await api.assets.get({ assetId: placement.libraryEntryId })
  if (model.kind !== 'model' || model.rig === 'static') throw new CameraAgentError('INVALID_STAGE_EDIT')
  return model.rig
}

export async function readLibraryPose(api: WorkbenchApi, assetId: string, rig?: string): Promise<PoseEntry> {
  const entry = await api.assets.get({ assetId })
  if (entry.kind !== 'pose' || (rig !== undefined && entry.rig !== rig)) {
    throw new CameraAgentError('INVALID_STAGE_EDIT')
  }
  return entry
}

export function describeDefaultPose(value: unknown) {
  if (typeof value !== 'string' || value.length === 0) return undefined
  try {
    const pose: { kind?: unknown; id?: unknown } | null = JSON.parse(value)
    if (pose?.kind === 'custom') return { kind: 'custom' as const }
    if (pose?.kind === 'lib' && typeof pose.id === 'string' && /^[^\u0000-\u001f\u007f]{1,255}$/.test(pose.id)) {
      return { kind: 'lib' as const, assetId: pose.id }
    }
  } catch {
    // Invalid saved pose data does not prevent inspection of the stage.
  }
}

export async function editCharacterPose(
  api: WorkbenchApi, operation: PoseOperation, expectedRevision: number, signal: AbortSignal,
  readScene: WorkbenchHandle['getCommittedSceneState'],
) {
  const { objectId, timeSeconds } = operation
  const rig = await readCharacterRig(api, objectId, readScene)
  const bones = await characterPoseBones(api, operation, rig)
  const value = operation.type === 'applyPose'
    ? JSON.stringify({ kind: 'lib', id: operation.assetId })
    : JSON.stringify({ kind: 'custom', bones })

  if (timeSeconds === undefined) {
    assertCameraAgentActive(signal)
    // Theatre 1.9 keeps the default separately from the sequenced `pose` property.
    return api.objects.update({ objectId, props: { defaultPose: value }, expectedRevision })
  }
  const timeline = await api.sequence.getState()
  assertCameraAgentActive(signal)
  if (timeSeconds > timeline.length) throw new CameraAgentError('INVALID_STAGE_EDIT')
  return api.keyframes.set({ objectId, propPath: ['pose'], at: timeSeconds, value, expectedRevision })
}

export async function characterPoseBones(api: WorkbenchApi, operation: PoseOperation, rig?: string): Promise<PoseBones> {
  if (operation.type === 'applyPose') return (await readLibraryPose(api, operation.assetId, rig)).bones
  const base = operation.basePoseAssetId && await readLibraryPose(api, operation.basePoseAssetId, rig)
  const bones: PoseBones = Object.create(null)
  if (base) Object.assign(bones, base.bones)
  for (const { name, rotation, position } of operation.bones) {
    if (base && !Object.hasOwn(base.bones, name)) throw new CameraAgentError('INVALID_STAGE_EDIT')
    const updated = { ...bones[name] }
    if (rotation) {
      const length = Math.hypot(...rotation)
      const [x, y, z, w] = rotation
      updated.rotation = [x / length, y / length, z / length, w / length]
    }
    if (position) updated.position = position
    bones[name] = updated
  }
  return bones
}
