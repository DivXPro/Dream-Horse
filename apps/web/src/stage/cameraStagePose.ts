import type { CameraStudioApi, CameraStudioHandle, PoseBones, PoseEntry, SceneObjectId } from '@dreamerbird/camera-studio'
import type { ObjectAddressKey, SheetId } from '@dreamerbird/core'
import { CameraAgentError, type CameraAgentCommand } from '@dreamloom/script-core'
import { assertCameraAgentActive } from './desktopCamera.js'

type PoseOperation = Extract<Extract<CameraAgentCommand, { type: 'editStage' }>['operation'],
  { type: 'applyPose' | 'applyCustomPose' }>

export async function readCharacterRig(
  api: CameraStudioApi, objectId: SceneObjectId, readScene: CameraStudioHandle['getCommittedSceneState'],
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

export async function readLibraryPose(api: CameraStudioApi, assetId: string, rig?: string): Promise<PoseEntry> {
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
  api: CameraStudioApi, operation: PoseOperation, expectedRevision: number, signal: AbortSignal,
  readScene: CameraStudioHandle['getCommittedSceneState'],
) {
  const { objectId, timeSeconds } = operation
  const rig = await readCharacterRig(api, objectId, readScene)
  let value: string
  if (operation.type === 'applyPose') {
    const entry = await readLibraryPose(api, operation.assetId, rig)
    value = JSON.stringify({ kind: 'lib', id: entry.id })
  } else {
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
    value = JSON.stringify({ kind: 'custom', bones })
  }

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
