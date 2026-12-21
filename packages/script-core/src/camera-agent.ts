import { assetOperations, validAssetRepair } from './camera-asset-ops.js'
import { snapshotOperations } from './camera-snapshot-ops.js'
export type { AssetOperation } from './camera-asset-ops.js'
export type SnapshotOperation = z.infer<(typeof snapshotOperations)[number]>
import { z } from 'zod'

const sceneId = z.string().regex(/^[\w-]{1,128}$/)
const cameraId = z.string().regex(/^camera:[^\u0000-\u001f\u007f]{1,248}$/)
  .transform((id) => id as `camera:${string}`)
const modelId = z.string().regex(/^model:[^\u0000-\u001f\u007f]{1,248}$/)
  .transform((id) => id as `model:${string}`)
const pathId = z.string().regex(/^path:[^\u0000-\u001f\u007f]{1,248}$/)
  .transform((id) => id as `path:${string}`)
const anchorId = z.string().regex(/^anchor:[^\u0000-\u001f\u007f]{1,248}$/)
  .transform((id) => id as `anchor:${string}`)
const objectId = z.union([cameraId, modelId, pathId, anchorId])
export const cameraSceneObjectIdSchema = objectId
const revision = z.number().int().nonnegative().safe()
const milliseconds = z.number().finite().min(0).max(Number.MAX_SAFE_INTEGER)
const seconds = z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER / 1000)
const vector = z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() }).strict()
const previewView = z.object({ position: vector, target: vector, fov: z.number().finite().gt(0).lt(180).optional() }).strict()
export type CameraPreviewView = z.infer<typeof previewView>
const safeText = z.string().min(1).regex(/^[^\u0000-\u001f\u007f]+$/)
const resourceId = safeText.max(255)
const resourceKind = z.enum(['model', 'pose', 'animation', 'path', 'poseControls', 'animationTracks', 'animationFrames', 'pathClips', 'timelineKeys', 'pathPoints', 'materialSlots', 'sceneAssets', 'runtimeExtensions'])
const progress = z.number().finite().min(0).max(100)
const output = z.object({
  width: z.number().int().min(1).max(16_384),
  height: z.number().int().min(1).max(16_384),
}).strict()
const stageName = z.string().min(1).max(120)
const placementName = stageName.trim().min(1).regex(/^[^\u0000-\u001f\u007f]+$/)
  .describe('Name shown for this scene object. Choose it using the Camera Studio skill naming rules.')

export const cameraPreviewCaptureSize = { width: 640, height: 360 } as const
export const cameraPreviewLimits = { width: 768, height: 432, framesPerCall: 4, bytesPerFrame: 1_500_000 } as const
export const cameraEditorHeader = 'x-dreamloom-camera-editor'
const previewTimes = z.array(milliseconds).min(1).max(cameraPreviewLimits.framesPerCall)
  .refine((times) => times.every((time, index) => index === 0 || time > times[index - 1]!), {
    message: 'Provide frame times in increasing order',
  })
type PreviewLimits = { width: number; height: number; bytesPerFrame: number }
const pngData = (limits: PreviewLimits) => z.custom<ArrayBuffer>((data) => {
  if (!(data instanceof ArrayBuffer) || data.byteLength < 24 || data.byteLength > limits.bytesPerFrame) return false
  const header = new DataView(data)
  const width = header.getUint32(16)
  const height = header.getUint32(20)
  return header.getUint32(0) === 0x89504e47 && header.getUint32(4) === 0x0d0a1a0a &&
    header.getUint32(12) === 0x49484452 && width > 0 && width <= limits.width &&
    height > 0 && height <= limits.height
}, 'Expected a bounded PNG preview frame')
export const cameraProductionDestinationSchema = z.object({
  sceneId, rollId: sceneId, episodeId: sceneId, scriptSceneId: sceneId,
}).strict()
export type CameraProductionDestination = z.infer<typeof cameraProductionDestinationSchema>

export const cameraProductionReceiptSchema = z.object({ rollId: sceneId, assetId: sceneId, nodeId: z.string().max(150) }).strict()
export type CameraProductionReceipt = z.infer<typeof cameraProductionReceiptSchema>

const placeModel = z.object({
  type: z.literal('placeModel'), assetId: resourceId, position: vector, name: placementName.optional(),
}).strict()
const placePrimitive = z.object({
  type: z.literal('placePrimitive'), kind: z.enum(['plane', 'box', 'sphere', 'cylinder']), position: vector, name: placementName.optional(),
}).strict()
const transformModel = z.object({
  type: z.literal('transformModel'), objectId: modelId,
  transform: z.object({
    position: vector.optional(), rotation: vector.optional(),
    scale: vector.refine(({ x, y, z }) => x > 0 && y > 0 && z > 0).optional(),
  }).strict().refine(({ position, rotation, scale }) => Boolean(position || rotation || scale), {
    message: 'Provide position, rotation, or scale',
  }),
}).strict()
const deleteObject = z.object({ type: z.literal('deleteObject'), objectId }).strict()
const propertyId = z.string().regex(/^property:[^\u0000-\u001f\u007f]{1,240}$/)
const duplicateObject = z.object({
  type: z.literal('duplicateObject'), objectId: modelId,
  name: placementName.max(64).regex(/^[^/]+$/),
}).strict()
const editOutline = z.object({
  type: z.literal('editOutline'), action: z.enum(['hide', 'show', 'moveToFront']),
  objectIds: z.array(z.union([objectId, z.literal('property:Key Light')])).min(1).max(1024)
    .refine(ids => new Set(ids).size === ids.length),
}).strict()
const setParent = z.object({
  type: z.literal('setParent'), objectId: modelId, parentId: modelId.nullable(),
}).strict()
const updateProperty = z.object({
  type: z.literal('updateProperty'), propertyId,
  path: safeText.max(240).refine(path => path.split('.').length <= 16 &&
    path.split('.').every(key => key.trim() && !(key in Object.prototype) && key !== 'prototype')),
  value: z.union([z.number().finite(), z.boolean(), z.string().max(8192), z.array(z.number().min(0).max(1)).length(4)]),
}).strict()
const transformModels = z.object({
  type: z.literal('transformModels'),
  targets: z.array(transformModel.omit({ type: true })).min(1).max(1024),
}).strict()
const importModel = z.object({
  type: z.literal('importModel'), blobId: z.string().regex(/^[a-f0-9]{64}$/),
  name: placementName, rig: resourceId, boneCount: revision, vertexCount: revision,
}).strict()
const renameObject = z.object({ type: z.literal('renameObject'), objectId, name: placementName }).strict()
const materialColor = z.string().regex(/^#[0-9a-f]{6}$/i)
const materialUnit = z.number().finite().min(0).max(1)
const materialTextureId = z.string().max(256).refine((value) =>
  value === '' || (value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value) &&
    !/[:/\\]/.test(value) && !(value in Object.prototype) && value !== 'prototype'),
{
  message: 'Provide a texture blob ID or an empty string',
}).nullable()
const materialUpdateFields = ['color', 'metalness', 'roughness', 'opacity', 'transmission', 'ior',
  'mapBlobId', 'normalMapBlobId', 'roughnessMapBlobId', 'metalnessMapBlobId', 'emissiveMapBlobId'] as const
const updateMaterial = z.object({
  type: z.literal('updateMaterial'), objectId: modelId, slot: z.number().int().nonnegative().safe().optional(),
  color: materialColor.optional(),
  metalness: materialUnit.optional(),
  roughness: materialUnit.optional(),
  opacity: materialUnit.optional(),
  transmission: materialUnit.optional(),
  ior: z.number().finite().min(1).max(2.333).optional(),
  mapBlobId: materialTextureId.optional(),
  normalMapBlobId: materialTextureId.optional(),
  roughnessMapBlobId: materialTextureId.optional(),
  metalnessMapBlobId: materialTextureId.optional(),
  emissiveMapBlobId: materialTextureId.optional(),
}).strict()
const groupId = resourceId.describe('ID of the native group returned by scene inspection or createGroup.')
const groupName = placementName.describe('Name shown for the native group in the scene outline.')
const groupMemberIds = z.array(objectId)
const areUniqueIds = (ids: string[]) => new Set(ids).size === ids.length
const uniqueIdsMessage = { message: 'Provide distinct scene object IDs' }
const createGroup = z.object({
  type: z.literal('createGroup'), name: groupName,
  objectIds: groupMemberIds.min(2).refine(areUniqueIds, uniqueIdsMessage).describe('Distinct scene object IDs to group.'),
}).strict()
const updateGroup = z.object({
  type: z.literal('updateGroup'), groupId, name: groupName.optional(),
  objectIds: groupMemberIds.refine(areUniqueIds, uniqueIdsMessage).describe('Complete replacement list of the group’s members.').optional(),
}).strict()
const deleteGroup = z.object({ type: z.literal('deleteGroup'), groupId }).strict()
const transformGroup = z.object({
  type: z.literal('transformGroup'), groupId,
  translation: vector.describe('World-space displacement in meters.').optional(),
  rotation: vector.describe('World-space XYZ Euler rotation delta in radians.').optional(),
  scale: z.number().finite().positive().describe('Uniform scale factor.').optional(),
  pivot: vector.describe('World-space pivot, defaulting to the center of the members’ origins.').optional(),
}).strict()
const createPath = z.object({
  type: z.literal('createPath'), preset: resourceId, center: vector.optional(),
}).strict()
const createCustomPath = z.object({ type: z.literal('createCustomPath'), points: z.array(vector).min(2).max(100).describe('Path-local points in meters. The path origin is chosen automatically.'), closed: z.boolean() }).strict()
const handleType = z.enum(['auto', 'aligned', 'free', 'vector'])
const pointKey = resourceId
const pathEdit = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('add'), position: vector.optional() }).strict(),
  z.object({ kind: z.literal('insert'), pointKey }).strict(),
  z.object({ kind: z.literal('update'), pointKey, position: vector.optional(), tilt: z.number().finite().optional(),
    handleType: handleType.optional(),
    handles: z.object({ side: z.enum(['left', 'right']), offset: vector }).strict().optional(),
  }).strict(),
  z.object({ kind: z.literal('timing'), pointKey, u: z.number().min(0).max(1).nullable() }).strict(),
  z.object({ kind: z.literal('delete'), pointKey }).strict(),
  z.object({ kind: z.literal('closed'), closed: z.boolean() }).strict(),
]).refine(edit => edit.kind !== 'update' || edit.position !== undefined || edit.tilt !== undefined ||
  edit.handles !== undefined || edit.handleType !== undefined)
const editPath = z.object({ type: z.literal('editPath'), pathId, edit: pathEdit }).strict()
const boneTarget = z.string().max(255).regex(/^bone:[^#\u0000-\u001f\u007f]+#(head|chest|handL|handR|legL|legR)$/)
const createAnchor = z.object({ type: z.literal('createAnchor'), position: vector }).strict()
const setAnchorParent = z.object({
  type: z.literal('setAnchorParent'), objectId: anchorId, parent: z.union([anchorId, modelId, cameraId, boneTarget]).nullable(),
}).strict()
const setCameraAim = z.object({
  type: z.literal('setCameraAim'), objectId: cameraId, target: z.union([anchorId, boneTarget]).nullable(),
}).strict()
const bindPath = z.object({ type: z.literal('bindPath'), objectId: modelId, pathId, orient: z.boolean(),
  influence: z.number().finite().min(0).max(1).describe('Path influence weight.').optional(), tilt: z.boolean().optional() }).strict()
const progressCurve = z.array(z.object({
  time: z.number().min(0).max(1), value: z.number().finite(),
  interpolation: z.enum(['linear', 'hold', 'bezier']),
  handles: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
}).strict())
const setRootMotion = z.object({
  type: z.literal('setRootMotion'), objectId: modelId, clipId: resourceId,
  mode: z.enum(['auto', 'inPlace', 'apply', 'original']),
  synchronization: z.enum(['manual', 'speed', 'distance']).optional(),
}).strict()
const insertPathClip = z.object({ type: z.literal('insertPathClip'), objectId: modelId, pathId,
  startMs: milliseconds, durationMs: milliseconds.positive(), orient: z.boolean().nullable().optional(), progressCurve: progressCurve.optional() }).strict()
const updatePathClip = z.object({ type: z.literal('updatePathClip'), objectId: modelId, clipId: resourceId,
  pathId: pathId.optional(), startMs: milliseconds.optional(), durationMs: milliseconds.positive().optional(), orient: z.boolean().nullable().optional(), progressCurve: progressCurve.optional() }).strict()
const removePathClip = z.object({ type: z.literal('removePathClip'), objectId: modelId, clipId: resourceId }).strict()
const applyAnimation = z.object({ type: z.literal('applyAnimation'), objectId: modelId, assetId: resourceId }).strict()
const stripTiming = {
  startMs: milliseconds, sourceInMs: milliseconds, sourceOutMs: milliseconds.positive(),
  repeat: z.number().int().positive().safe(),
}
const playbackCoordinate = z.number().finite().min(0).max(1)
const playbackCurve = z.tuple([playbackCoordinate, playbackCoordinate, playbackCoordinate, playbackCoordinate])
  .describe('Playback Bézier control points [x1, y1, x2, y2] in the unit square. Pass [0, 0, 1, 1] for linear playback.')
const packTransform = z.object({
  type: z.literal('packTransform'), objectId: modelId,
  property: z.enum(['position', 'rotation', 'scale']).optional(), axis: z.enum(['x', 'y', 'z']).optional(),
}).strict()
const unpackTransform = z.object({
  type: z.literal('unpackTransform'), objectId: modelId, clipId: resourceId, allowBake: z.boolean().optional(),
}).strict()
const createAnimationTrack = z.object({ type: z.literal('createAnimationTrack'), objectId: modelId }).strict()
const removeAnimationTrack = z.object({ type: z.literal('removeAnimationTrack'), objectId: modelId, trackId: resourceId }).strict()
const insertAnimationClip = z.object({
  type: z.literal('insertAnimationClip'), objectId: modelId, trackId: resourceId, assetId: resourceId,
  ...stripTiming, playbackCurve: playbackCurve.optional(),
}).strict()
const updateAnimationClip = z.object(stripTiming).partial().extend({
  type: z.literal('updateAnimationClip'), objectId: modelId, clipId: resourceId,
  playbackCurve: playbackCurve.optional(),
}).strict()
const moveAnimationClip = z.object({
  type: z.literal('moveAnimationClip'), objectId: modelId, clipId: resourceId, trackId: resourceId,
  startMs: stripTiming.startMs.optional(),
}).strict()
const removeAnimationClip = z.object({ type: z.literal('removeAnimationClip'), objectId: modelId, clipId: resourceId }).strict()
const boneAxis = z.number().finite()
const boneRotation = z.array(boneAxis).length(4).refine((values) => {
  const length = Math.hypot(...values)
  return Number.isFinite(length) && length >= 1e-10
}, 'Provide a nonzero quaternion').transform((values) => values as [number, number, number, number])
const bonePosition = z.array(boneAxis).length(3).transform((values) => values as [number, number, number])
const poseBone = z.object({
  name: resourceId.refine((name) => !Object.hasOwn(Object.prototype, name) && name !== 'prototype'),
  rotation: boneRotation.optional().describe('Bone-local quaternion [x, y, z, w].'),
  position: bonePosition.optional().describe('Bone-local position [x, y, z].'),
}).strict().refine(({ rotation, position }) => Boolean(rotation || position), 'Provide rotation or position')
const poseBones = z.array(poseBone).min(1).max(256).refine(
  (bones) => new Set(bones.map(({ name }) => name)).size === bones.length, 'Provide distinct bone names',
)
const poseTime = seconds.optional().describe('Omit to set the default pose. Pass 0 to set an explicit initial keyframe.')
const applyPose = z.object({
  type: z.literal('applyPose'), objectId: modelId, assetId: resourceId, timeSeconds: poseTime,
}).strict()
const applyCustomPose = z.object({
  type: z.literal('applyCustomPose'), objectId: modelId, timeSeconds: poseTime,
  basePoseAssetId: resourceId.optional().describe('Compatible pose to start from. Only supplied bone channels are overridden.'),
  bones: poseBones.describe('Exact rig bone names and authored local transforms.'),
}).strict()
const ikQuaternion = vector.extend({ w: z.number().finite() }).strict().refine(
  ({ x, y, z, w }) => Math.hypot(x, y, z, w) >= 1e-10, 'Provide a nonzero quaternion',
)
const ikTarget = z.object({
  pointId: resourceId, position: vector.optional(), quaternion: ikQuaternion.optional(),
}).strict().refine(({ position, quaternion }) => Boolean(position || quaternion), 'Provide a position or rotation')
const adjustPose = z.object({
  type: z.literal('adjustPose'), objectId: modelId, mode: z.enum(['local', 'fullbody']),
  timeSeconds: seconds, targets: z.array(ikTarget).min(1).max(32),
}).strict()
const actionChannel = z.union([
  z.object({ kind: z.enum(['position', 'scale', 'quaternion']) }).strict(),
  z.object({ kind: z.literal('bone'), boneName: resourceId }).strict(),
])
const actionQuaternion = vector.extend({ w: z.number().finite() }).strict().refine(
  ({ x, y, z, w }) => Math.hypot(x, y, z, w) >= 1e-10, 'Provide a nonzero quaternion',
)
const actionBone = z.object({ position: vector, quaternion: actionQuaternion, scale: vector }).strict()
const actionAssignment = z.union([
  z.object({ channel: z.object({ kind: z.enum(['position', 'scale']) }).strict(), value: vector }).strict(),
  z.object({ channel: z.object({ kind: z.literal('quaternion') }).strict(), value: actionQuaternion }).strict(),
  z.object({ channel: z.object({ kind: z.literal('bone'), boneName: resourceId }).strict(), value: actionBone }).strict(),
])
const actionTarget = { objectId: modelId, clipId: resourceId, timeMs: milliseconds, scope: z.enum(['strip', 'all']).optional() }
const setActionKeyframe = z.object({ type: z.literal('setActionKeyframe'), ...actionTarget, assignment: actionAssignment }).strict()
const moveActionKeyframe = z.object({ type: z.literal('moveActionKeyframe'), ...actionTarget, channel: actionChannel, toTimeMs: milliseconds }).strict()
const deleteActionKeyframe = z.object({ type: z.literal('deleteActionKeyframe'), ...actionTarget, channel: actionChannel }).strict()
const bindCameraPath = z.object({ type: z.literal('bindCameraPath'), objectId: cameraId, pathId,
  progressMode: z.enum(['shared', 'independent']).optional(), progress: z.number().finite().min(0).max(1).optional(),
  offset: z.number().finite().min(-1).max(1).optional(), influence: z.number().finite().min(0).max(1).optional(),
  orient: z.boolean().optional(), tilt: z.boolean().optional(), roll: z.number().finite().optional() }).strict()
const unbindCameraPath = z.object({ type: z.literal('unbindCameraPath'), objectId: cameraId }).strict()
const setCameraPathKeyframe = z.object({ type: z.literal('setCameraPathKeyframe'), objectId: cameraId,
  timeSeconds: seconds, progress: z.number().finite().min(0).max(1) }).strict()
const extendTimeline = z.object({ type: z.literal('extendTimeline'), durationSeconds: seconds.positive() }).strict()
const seekTimeline = z.object({ type: z.literal('seekTimeline'), timeSeconds: seconds }).strict()
const observationQuality = z.enum(['draft', 'standard', 'high'])
export type ObservationQuality = z.infer<typeof observationQuality>
export function observationLimits(quality: ObservationQuality = 'standard') {
  const side = { draft: 256, standard: 512, high: 768 }[quality]
  // Nine RGBA tiles plus PNG overhead. Never allow a full sheet per animation frame.
  return { side, width: 4 * side, height: 3 * side, bytesPerFrame: 36 * side * side + 65536, framesPerCall: 1 }
}
const observation = z.string().max(270).refine(command => {
  if (/^(scene|structure|floorplan|interior|elevations)$/.test(command)) return true
  const match = /^(?:(?:object|focus) |angle (-?\d{1,3}) (-?\d{1,2}) )(model:[^\x00-\x1f\x7f]{1,248})$/.exec(command)
  return !!match && (!match[1] || (Math.abs(Number(match[1])) <= 360 && Math.abs(Number(match[2])) <= 90))
}, 'Invalid observation command')
const previewInput = z.object({ sceneId, observe: observation.optional(), quality: observationQuality.optional(), cameraId: cameraId.optional(), view: previewView.optional(), timesMs: previewTimes.optional() }).strict()
const hasOnePreviewCamera = ({ cameraId, view, observe, quality, timesMs }: z.infer<typeof previewInput>) =>
  observe ? !cameraId && !view && (timesMs?.length ?? 1) === 1 : !quality && (!cameraId || !view)

const bakeModel = z.object({
  type: z.literal('bakeModel'), objectId: modelId, name: stageName.trim().min(1),
  frame: z.number().int().nonnegative().safe(),
}).strict()
const selectModels = z.object({
  type: z.literal('selectModels'),
  objectIds: z.array(modelId).min(1).max(64).refine(ids => new Set(ids).size === ids.length, 'Select each model once'),
}).strict()
const anchors = z.array(z.number().finite())
const referenceFields = {
  refs: z.array(safeText.max(1024)).optional(), parts: z.array(revision).optional(),
  firstSize: revision.optional(), selector: z.string().optional(),
}
const modifierId = z.string().regex(/^op[1-9][0-9]{0,8}$/)
const modifierHeader = { id: modifierId, enabled: z.boolean() }
const booleanModifierOperation = z.enum(['union', 'difference', 'intersection'])
export const geometryActions = ['convertTopology', 'restoreTopology', 'applyModifiers', 'makeIndependent'] as const
const editGeometry = z.object({
  type: z.literal('editGeometry'), objectId: modelId, expectedInputHash: resourceId, action: z.enum(geometryActions),
}).strict()
const editModifiers = z.object({
  type: z.literal('editModifiers'), objectId: modelId, expectedInputHash: resourceId,
  ops: z.array(z.discriminatedUnion('op', [
    z.object({ op: z.literal('duplicateModifier'), id: modifierId, newId: modifierId }).strict(),
    z.object({
      op: z.literal('boolean'), id: modifierId, operand: modelId,
      operation: booleanModifierOperation, linked: z.boolean(),
    }).strict(),
    z.object({
      op: z.literal('setBooleanOperand'), id: modifierId, operand: modelId, linked: z.boolean(),
    }).strict(),
    z.object({ op: z.literal('freeze'), id: modifierId }).strict(),
    z.object({ op: z.literal('reselect'), id: resourceId, anchors, ...referenceFields }).strict(),
    z.object({ op: z.literal('append'), modifier: z.discriminatedUnion('kind', [
      z.object({ ...modifierHeader, kind: z.literal('recipe'), code: z.string().min(1).max(8192) }).strict(),
      z.object({ ...modifierHeader, kind: z.literal('meshEdit'), anchors,
        op: z.enum(['deleteVertices', 'deleteEdges', 'deleteFaces', 'fill', 'gridFill', 'dissolveVertices',
          'dissolveEdges', 'dissolveFaces', 'mergeDistance', 'subdivideEdges', 'vertexSlide', 'edgeSlide', 'knife']),
        refs: referenceFields.refs, parts: referenceFields.parts, amount: z.number().finite().optional(),
      }).strict(),
    ]) }).strict(),
    z.object({ op: z.literal('setParam'), id: resourceId, field: resourceId,
      value: z.union([z.string().max(8192), z.number().finite(), z.boolean()]) }).strict(),
    z.object({ op: z.literal('setEnabled'), id: resourceId, enabled: z.boolean() }).strict(),
    z.object({ op: z.literal('move'), id: resourceId, direction: z.union([z.literal(-1), z.literal(1)]) }).strict(),
    z.object({ op: z.literal('remove'), id: resourceId }).strict(),
  ])).min(1).max(64),
}).strict()
const ids = z.array(revision.min(1))
const elements = z.object({ vertices: ids.optional(), edges: ids.optional(), faces: ids.optional() }).strict()
const xyz = z.array(z.number().finite()).length(3)
const matrix = z.array(z.number().finite()).length(16)
const diagnostics = z.object({
  solid: z.boolean(), boundary: ids, nonManifold: ids, inconsistent: ids.optional(),
  nonManifoldVertices: ids.optional(), intersections: z.array(ids.length(2)).optional(), incomplete: z.boolean().optional(),
}).strict()
const createMesh = z.object({ type: z.literal('createMesh'), name: placementName.optional(), position: vector.optional() }).strict()
const meshTarget = z.object({
  objectId: modelId, expectedInputHash: resourceId, expectedGeneration: revision,
  ops: z.array(z.union([
    z.object({ op: z.literal('createVertex'), position: xyz }).strict(),
    z.object({ op: z.literal('polyline'), points: z.array(xyz).min(2).max(32), closed: z.boolean().optional() }).strict(),
    z.object({ op: z.literal('connect'), vertices: ids.length(2) }).strict(),
    z.object({ op: z.literal('fill'), vertices: ids.min(3) }).strict(),
    z.object({ op: z.literal('fill'), edges: ids.min(3) }).strict(),
    z.object({ op: z.literal('extrude'), face: revision.min(1), delta: xyz }).strict(),
    z.object({ op: z.literal('extrude'), faces: ids.min(1), mode: z.literal('region'), delta: xyz }).strict(),
    z.object({ op: z.literal('extrude'), faces: ids.min(1), mode: z.enum(['normal', 'individual']),
      distance: z.union([z.number().finite().negative(), z.number().finite().positive()]) }).strict(),
    z.object({ op: z.literal('delete'), mode: z.enum(['vertices','edges','faces','onlyFaces','onlyEdgesAndFaces','loose']), selection: elements }).strict(),
    z.object({ op: z.literal('duplicate'), selection: elements, matrix: matrix.optional() }).strict(),
    z.object({ op: z.literal('merge'), vertices: ids.min(2), distance: z.number().finite().nonnegative().optional() }).strict(),
    z.object({ op: z.literal('slide'), selection: z.union([z.object({ vertices: ids.min(1) }).strict(), z.object({ edges: ids.min(1) }).strict()]), factor: z.union([z.number().gt(-1).lt(0), z.number().gt(0).lt(1)]) }).strict(),
    z.object({ op: z.literal('transform'), selection: elements, matrix, proportional: z.object({
      radius: z.number().min(0.001).max(10000), connected: z.boolean().optional(), falloff: z.enum(['smooth','linear','constant']).optional(),
    }).strict().optional() }).strict(),
    z.object({ op: z.literal('bridge'), edges: ids.min(6).max(2048),
      cuts: revision.max(32).optional(), twist: z.number().int().min(-1024).max(1024).optional() }).strict(),
    z.object({ op: z.literal('gridFill'), edges: ids.min(4).max(2048),
      span: revision.min(1).max(1023).optional(), offset: z.number().int().min(-2048).max(2048).optional() }).strict(),
    z.object({ op: z.literal('dissolve'), edges: ids.min(1) }).strict(),
    z.object({ op: z.literal('bevel'), edges: ids.min(1), amount: z.number().finite().positive(),
      segments: revision.min(1).max(32).optional(), profile: z.number().min(0).max(1).optional() }).strict(),
  ])).min(1).max(64),
}).strict()
const editTopology = meshTarget.extend({
  type: z.literal('editTopology'),
  ops: z.array(z.union([
    meshTarget.shape.ops.element,
    z.object({ op: z.literal('separate'), selection: elements }).strict(),
    z.object({ op: z.literal('separate'), mode: z.enum(['loose', 'sources']) }).strict(),
    z.object({ op: z.literal('join'), targets: z.array(meshTarget.omit({ ops: true })).min(1).max(63) }).strict(),
  ])).min(1).max(64),
}).strict()
const editMeshes = z.object({
  type: z.literal('editMeshes'),
  targets: z.array(meshTarget).min(2).max(64).refine(targets =>
    new Set(targets.map(t => t.objectId)).size === targets.length, 'Each mesh must be targeted once'),
}).strict()
const meshStats = z.object({ vertices: revision, triangles: revision, edges: revision, faces: revision }).strict()
const pipeScript = z.string().min(1).max(32768)
const contextFields = { region: resourceId, mode: resourceId, tool: resourceId.nullable(),
  selectionCount: revision, busy: z.boolean(), operators: z.array(resourceId) }
const pipePlan = {
  context: z.object(contextFields).strict().optional(), steps: z.number().int().min(0).max(128), assetIds: z.array(resourceId),
  modelingPlans: z.array(z.record(z.string(), z.unknown())).max(128).optional(),
  features: z.array(z.record(z.string(), z.unknown())).optional(),
}
const weight = z.number().min(0).max(1)
const trackBlend = { blend: z.enum(['replace', 'additive']).optional(), influence: weight.optional(),
  mute: z.boolean().optional(), solo: z.boolean().optional() }
const clipBlend = {
  mask: z.union([z.enum(['full','upper_body','lower_body','head','left_arm','right_arm','arms','left_hand','right_hand','left_leg','right_leg']),
    z.object({ weights: z.record(resourceId, weight) }).strict()]).optional(),
  influence: weight.optional(), autoCrossfade: z.boolean().optional(),
  blendInMs: milliseconds.optional(), blendOutMs: milliseconds.optional(),
}
const setTrackBlend = z.object({ type: z.literal('setTrackBlend'), objectId: modelId, trackId: resourceId, ...trackBlend }).strict()
const setClipBlend = z.object({ type: z.literal('setClipBlend'), objectId: modelId, clipId: resourceId, ...clipBlend }).strict()
const handles = z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()])
const keyOffset = z.number().finite().refine(value => value !== 0)
const timelineProperty = z.string().regex(/^(pose|(position|rotation|scale)\.[xyz])$/)
const timelineSelection = z.object({
  objectId: modelId,
  property: timelineProperty,
  timesSeconds: z.array(seconds).min(1).max(512).refine(times => new Set(times).size === times.length),
}).strict()
const editTimelineKeys = timelineSelection.extend({
  type: z.literal('editTimelineKeys'),
  additionalTracks: z.array(timelineSelection).min(1).max(63).optional(),
  edit: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('move'), deltaSeconds: keyOffset }).strict(),
    z.object({ kind: z.literal('duplicate'), deltaSeconds: keyOffset }).strict(),
    z.object({ kind: z.literal('delete') }).strict(),
    z.object({
      kind: z.literal('curve'), interpolation: z.enum(['bezier', 'hold']),
      handles: handles.refine(([left, , right]) => left >= 0 && left <= 1 && right >= 0 && right <= 1),
    }).strict(),
  ]),
}).strict()
const component = z.enum(['position.x','position.y','position.z','quaternion.x','quaternion.y','quaternion.z','quaternion.w','scale.x','scale.y','scale.z'])
const componentCurve = z.union([z.object({ interpolation: z.enum(['linear','hold']) }).strict(),
  z.object({ interpolation: z.literal('bezier'), handles }).strict()])
const setActionCurve = z.object({ type: z.literal('setActionCurve'), ...actionTarget, channel: actionChannel,
  component, curve: componentCurve.nullable() }).strict()
const editActionKeys = z.object({ type: z.literal('editActionKeys'), objectId: modelId, clipId: resourceId, scope: actionTarget.scope,
  keys: z.array(z.object({ timeMs: milliseconds, channel: actionChannel }).strict()).min(1).max(512),
  snapToFrame: z.boolean().optional(),
  edit: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('move'), deltaMs: z.number().finite() }).strict(),
    z.object({ kind: z.literal('duplicate'), deltaMs: z.number().finite() }).strict(),
    z.object({ kind: z.literal('scale'), factor: z.number().finite().positive(), pivotMs: milliseconds }).strict(),
    z.object({ kind: z.literal('copy'), toTimeMs: milliseconds }).strict(),
    z.object({ kind: z.literal('delete') }).strict(),
  ]),
}).strict()
const authorityOperations = [
  ...assetOperations, ...snapshotOperations,
  z.object({
    type: z.literal('deleteSceneAsset'), assetId: z.string().regex(/^(model|animation|pose)-[a-f0-9]{64}$/),
    confirmAssetId: resourceId, confirm: z.literal('delete-unused-asset'),
  }).strict(),
  z.object({
    type: z.literal('clearScene'), confirmSceneId: sceneId, confirm: z.literal('clear-scene-and-history'),
  }).strict(),
] as const
type AuthorityOperation = z.infer<(typeof authorityOperations)[number]>
export function requiresStageAuthority(op: { type: string }): op is AuthorityOperation {
  return authorityOperations.some(schema => schema.shape.type.value === op.type)
}

const stageOperation = z.discriminatedUnion('type', [
  ...authorityOperations, editPath, createAnchor, setAnchorParent, setCameraAim, editGeometry,
  duplicateObject, setParent, editOutline, updateProperty, transformModels, importModel, editTimelineKeys,
  selectModels, bakeModel, editModifiers, createMesh, editTopology, editMeshes, setTrackBlend, setClipBlend, setActionCurve, editActionKeys,
  z.object({ type: z.literal('executePipe'), script: pipeScript }).strict(),
  placeModel, placePrimitive, updateMaterial, transformModel, deleteObject, renameObject, createGroup, updateGroup, deleteGroup, transformGroup,
  createPath, createCustomPath, bindPath, insertPathClip, updatePathClip, removePathClip, setRootMotion, applyAnimation, packTransform, unpackTransform, createAnimationTrack, removeAnimationTrack,
  insertAnimationClip, updateAnimationClip, moveAnimationClip, removeAnimationClip, applyPose, applyCustomPose, adjustPose,
  setActionKeyframe, moveActionKeyframe, deleteActionKeyframe, bindCameraPath, unbindCameraPath, setCameraPathKeyframe,
  extendTimeline, seekTimeline,
]).refine(operation => operation.type !== 'packTransform' || operation.axis === undefined || operation.property !== undefined,
  { message: 'A transform axis requires a property.' }).refine(operation => {
  if (operation.type === 'repairAsset') return validAssetRepair(operation)
  if (operation.type === 'deleteSceneAsset') return operation.assetId === operation.confirmAssetId
  if (operation.type !== 'editTimelineKeys' || !operation.additionalTracks) return true
  const tracks = [operation, ...operation.additionalTracks]
  const ids = new Set(tracks.map(track => JSON.stringify([track.objectId, track.property])))
  return ids.size === tracks.length && tracks.reduce((sum, track) => sum + track.timesSeconds.length, 0) <= 512
}, { message: 'Select each timeline track once and at most 512 keys in total.' }).refine(operation => {
  if (operation.type === 'setParent') return operation.objectId !== operation.parentId
  if (operation.type === 'setAnchorParent') return operation.objectId !== operation.parent
  const targets = operation.type === 'editMeshes' ? operation.targets : operation.type === 'editTopology' ? [operation] : []
  return targets.every(({ objectId, ops }) => ops.every(op => {
    if (op.op === 'join') return ops.length === 1 &&
      new Set([objectId, ...op.targets.map(t => t.objectId)]).size === op.targets.length + 1
    if (op.op === 'separate') return ops.length === 1
    if (op.op === 'polyline') return ops.length === 1 && (!op.closed || op.points.length >= 3)
    return true
  }))
}, { message: 'Submit join (distinct objects), separate or polyline alone. Closed polylines need three points.' }).refine(operation => {
  if (operation.type === 'setTrackBlend') return Object.keys(trackBlend).some(key => key in operation)
  if (operation.type === 'setClipBlend') return Object.keys(clipBlend).some(key => key in operation)
  return true
}, { message: 'Provide at least one blend setting' }).refine((operation) => operation.type !== 'updateGroup' || operation.name !== undefined || operation.objectIds !== undefined, {
  message: 'Provide a new name, a replacement member list, or both',
}).refine((operation) => operation.type !== 'updateMaterial' ||
  materialUpdateFields.some(key => operation[key] !== undefined), {
  message: 'Provide at least one material field',
}).refine((operation) => operation.type !== 'transformGroup' || operation.translation !== undefined ||
  operation.rotation !== undefined || operation.scale !== undefined, {
  message: 'Provide a translation, rotation, or scale factor',
}).refine((operation) => operation.type !== 'updateAnimationClip' || operation.startMs !== undefined ||
  operation.sourceInMs !== undefined || operation.sourceOutMs !== undefined || operation.repeat !== undefined ||
  operation.playbackCurve !== undefined, {
  message: 'Provide at least one timing or playback curve field',
}).refine((operation) => (operation.type !== 'insertAnimationClip' && operation.type !== 'updateAnimationClip') ||
  operation.sourceInMs === undefined || operation.sourceOutMs === undefined || operation.sourceOutMs > operation.sourceInMs, {
  message: 'sourceOutMs must exceed sourceInMs',
})

export const cameraAgentInputs = {
  inspectContext: z.object({ sceneId }).strict(),
  inspectModel: z.object({ sceneId, objectId: modelId, topology: z.boolean().optional(), faces: z.boolean().optional(), offset: revision.optional(), limit: revision.min(1).max(256).optional() }).strict(),
  validatePipe: z.object({ sceneId, script: pipeScript }).strict(),
  inspect: z.object({ sceneId: sceneId.optional() }).strict(),
  getAction: z.object({ sceneId, objectId: modelId, clipId: resourceId, channel: actionChannel.optional(), timeMs: milliseconds.optional() }).strict(),
  getCameraPath: z.object({ sceneId, objectId: cameraId }).strict(),
  measureSeatContact: z.object({ sceneId, characterId: modelId, seatId: modelId, timeSeconds: seconds.optional() }).strict(),
  listResources: z.object({
    sceneId, kind: resourceKind, query: z.string().trim().min(1).max(120).optional(),
    rig: resourceId.optional(), offset: z.number().int().nonnegative().safe().optional(),
    objectId: modelId.optional().describe('Model to inspect for material slots, poses, pose controls, animation tracks, timeline keys, or path clips.'),
    property: timelineProperty.optional().describe('For timelineKeys, pose or a transform component such as rotation.z.'),
    pathId: pathId.optional().describe('For pathPoints, the scene path to inspect.'),
    poseAssetId: resourceId.optional().describe('For kind pose, fetch this exact entry with its bone transforms.'),
    timeSeconds: seconds.optional().describe('For poseControls, inspect controls at this time.'),
    animationAssetId: resourceId.optional().describe('For animationFrames, sample this animation asset.'),
    timesSeconds: z.array(seconds).min(1).max(8).refine((times) => times.every((time, i) => i === 0 || time > times[i - 1]!), 'Times must be strictly increasing').optional().describe('For animationFrames, source animation times in seconds.'),
  }).strict(),
  editStage: z.object({ sceneId, expectedRevision: revision, operation: stageOperation }).strict(),
  openProductionStage: cameraProductionDestinationSchema.extend({ name: stageName, background: z.boolean().optional() }),
  openStage: z.object({ sceneId, background: z.boolean().optional() }).strict(),
  createCamera: z.object({
    sceneId, expectedRevision: revision.optional(),
    transform: z.object({ position: vector, rotation: vector }).strict().optional(),
  }).strict(),
  updateCamera: z.object({
    sceneId, objectId: cameraId,
    position: vector.optional(),
    rotation: vector.optional(),
    expectedRevision: revision.optional(),
  }).strict(),
  activateCamera: z.object({ sceneId, objectId: cameraId }).strict(),
  previewFrames: previewInput.refine(hasOnePreviewCamera, 'Use only one of cameraId, view or observe. Only observe accepts quality and a single time.'),
  exportStill: z.object({
    sceneId, rollId: sceneId.optional(), cameraId: cameraId.optional(), output: output.optional(), timeMs: milliseconds.optional(),
  }).strict(),
  exportVideo: z.object({
    sceneId, rollId: sceneId.optional(), cameraId: cameraId.optional(), output: output.optional(),
    range: z.object({ startMs: milliseconds, endMs: milliseconds }).strict()
      .refine(({ startMs, endMs }) => endMs > startMs, { message: 'endMs must exceed startMs' }).optional(),
    fps: z.number().int().min(1).max(60).optional(),
  }).strict(),
} as const

const command = z.discriminatedUnion('type', [
  cameraAgentInputs.inspectContext.extend({ type: z.literal('inspectContext') }),
  cameraAgentInputs.inspectModel.extend({ type: z.literal('inspectModel') }),
  cameraAgentInputs.validatePipe.extend({ type: z.literal('validatePipe') }),
  cameraAgentInputs.inspect.extend({ type: z.literal('inspect') }),
  cameraAgentInputs.getAction.extend({ type: z.literal('getAction') }),
  cameraAgentInputs.getCameraPath.extend({ type: z.literal('getCameraPath') }),
  cameraAgentInputs.measureSeatContact.extend({ type: z.literal('measureSeatContact') }),
  cameraAgentInputs.listResources.extend({ type: z.literal('listResources') }),
  cameraAgentInputs.editStage.extend({ type: z.literal('editStage') }),
  cameraAgentInputs.openProductionStage.extend({ type: z.literal('openProductionStage') }),
  cameraAgentInputs.openStage.extend({ type: z.literal('openStage') }),
  cameraAgentInputs.createCamera.extend({ type: z.literal('createCamera') }),
  cameraAgentInputs.updateCamera.extend({ type: z.literal('updateCamera') }),
  cameraAgentInputs.activateCamera.extend({ type: z.literal('activateCamera') }),
  previewInput.extend({ type: z.literal('previewFrames') }),
  cameraAgentInputs.exportStill.extend({ type: z.literal('exportStill') }),
  cameraAgentInputs.exportVideo.extend({ type: z.literal('exportVideo') }),
]).refine((value) => value.type !== 'updateCamera' || value.position !== undefined || value.rotation !== undefined, {
  message: 'Provide position, rotation, or both',
}).refine((value) => value.type !== 'getAction' || value.timeMs === undefined || value.channel !== undefined, {
  message: 'Provide a channel when sampling an action',
}).refine((value) => value.type !== 'measureSeatContact' || value.characterId !== value.seatId, {
  message: 'Character and seat must be different models',
}).refine((value) => value.type !== 'previewFrames' || hasOnePreviewCamera(value), {
  message: 'Use only one of cameraId, view or observe. Only observe accepts quality and a single time.',
}).refine((value) => {
  if (value.type === 'inspectModel' && value.faces) return (value.limit ?? 64) <= 128
  return true
}, { message: 'Semantic face pages contain at most 128 faces.' }).refine((value) => {
  if (value.type === 'editStage' && value.operation.type === 'clearScene') return value.sceneId === value.operation.confirmSceneId
  if (value.type !== 'listResources') return true
  const { kind, objectId, poseAssetId, timeSeconds, animationAssetId, timesSeconds } = value
  if (kind === 'pathPoints') return !!value.pathId && !objectId && !value.property && !value.query && !value.rig &&
    !poseAssetId && timeSeconds === undefined && !animationAssetId && !timesSeconds
  if (value.pathId !== undefined) return false
  if (kind === 'timelineKeys') return Boolean(objectId && value.property) && !value.query && !value.rig &&
    !poseAssetId && timeSeconds === undefined && !animationAssetId && !timesSeconds
  if (value.property !== undefined) return false
  if (kind === 'animationFrames') return Boolean(animationAssetId && timesSeconds) && !objectId && !poseAssetId && timeSeconds === undefined
  if (animationAssetId !== undefined || timesSeconds !== undefined) return false
  if (kind === 'sceneAssets' || kind === 'runtimeExtensions') return !value.rig && !objectId && !poseAssetId && timeSeconds === undefined
  if (kind === 'pose') return timeSeconds === undefined
  if (kind === 'poseControls') return Boolean(objectId) && timeSeconds !== undefined && !poseAssetId
  if (kind === 'materialSlots') return Boolean(objectId) && !value.query && !value.rig && !poseAssetId && timeSeconds === undefined
  if (kind === 'animationTracks' || kind === 'pathClips') return Boolean(objectId) && !poseAssetId && timeSeconds === undefined
  return objectId === undefined && poseAssetId === undefined && timeSeconds === undefined
}, {
  message: 'Provide resource-specific parameters for the selected kind',
})

export type CameraAgentCommand = z.infer<typeof command>

export const headlessCameraTools = {
  inspect: 'inspect_camera_studio',
  inspectContext: 'inspect_camera_studio_context',
  inspectModel: 'inspect_camera_studio_model',
  validatePipe: 'validate_camera_studio_pipe',
  editStage: 'edit_camera_studio_stage',
  listResources: 'list_camera_studio_resources',
  getAction: 'get_camera_studio_action',
  getCameraPath: 'get_camera_studio_camera_path',
  measureSeatContact: 'measure_camera_studio_seat_contact',
  createCamera: 'add_camera_studio_camera',
  updateCamera: 'update_camera_studio_camera',
} as const satisfies Partial<Record<CameraAgentCommand['type'], string>>

// Both transports must allow the modeling Worker to finish before cancelling its edit lease.
export function cameraCommandTimeoutMs(command: CameraAgentCommand) {
  if (command.type === 'exportStill' || command.type === 'exportVideo') return 15 * 60_000
  if (command.type === 'inspectModel') return 45_000
  if (command.type === 'validatePipe' || (command.type === 'editStage' &&
      ['executePipe', 'bakeModel', 'editTopology', 'editMeshes', 'editModifiers', 'editGeometry', 'createMesh'].includes(command.operation.type))) {
    return 120_000
  }
  return 30_000
}

export function parseCameraAgentCommand(value: unknown): CameraAgentCommand {
  return command.parse(value)
}

const fileName = z.string().min(1).max(255)
  .regex(/^[^/\\\u0000-\u001f\u007f]+$/).refine((name) => name !== '.' && name !== '..')

const modelingCapabilities = z.object({
  version: revision, backend: resourceId, primitives: z.array(resourceId), operations: z.array(resourceId),
  modifiers: z.array(resourceId), limits: z.record(resourceId, revision),
}).strict()
const sources = z.object({
  depth: revision, units: revision,
  parts: z.array(z.object({ key: resourceId, sourceId: resourceId.optional() }).strict()),
  issue: z.enum(['MISSING_SOURCE', 'SOURCE_CHANGED', 'TRANSFORM_CHANGED', 'AMBIGUOUS_SOURCE', 'DOCUMENT_LIMIT']).optional(),
}).strict()
const semanticFace = z.object({
  id: revision, owner: resourceId, role: resourceId, triangles: revision,
  tags: z.array(z.string()).optional(), anchors: anchors.optional(),
}).strict()
const rgba = z.array(z.number().finite()).length(4)
const warnings = z.array(z.string()).optional()
const parameter = z.number().finite().optional()
const inspectedModifier = z.object({
  id: resourceId, kind: resourceId, enabled: z.boolean(), code: z.string().max(8192).optional(),
  op: resourceId.optional(), anchors: anchors.optional(), ...referenceFields,
  amount: parameter, segments: revision.optional(), width: parameter, radius: parameter, profile: parameter,
  depth: parameter, inset: parameter, thickness: parameter, operation: resourceId.optional(), triangleCount: revision.optional(),
  linked: z.boolean().optional(), operand: modelId.optional(),
}).strict()
const result = z.union([
  z.object({ type: z.literal('inspectContext'), sceneId, ...contextFields, modeling: modelingCapabilities.optional(), topologyOperations: z.array(resourceId),
    readOnlyReason: z.string().optional() }).strict(),
  z.object({ type: z.literal('inspectModel'), topology: z.object({
    generation: revision, offset: revision, totals: z.object({ vertices: revision, edges: revision, faces: revision }).strict(),
    vertices: z.array(z.object({ id: revision, position: xyz, color: rgba.optional(), weights: z.array(z.number().finite()).optional() })),
    edges: z.array(z.object({ id: revision, vertices: ids, sharp: z.boolean().optional(), seam: z.boolean().optional(), crease: z.number().finite().optional() })),
    faces: z.array(z.object({ id: revision, vertices: ids, material: revision.optional(), smooth: z.boolean().optional(),
      tags: z.array(z.string()).optional(), source: z.string().optional(), uv: z.array(z.array(z.number().finite()).length(2)).optional(),
      normals: z.array(xyz).optional(), colors: z.array(rgba).optional() })),
    diagnostics,
  }).strict().optional(), sceneId, objectId: modelId, revision, inputHash: resourceId, stats: meshStats,
    placementId: resourceId.optional(), sourceId: resourceId.optional(), sources: sources.optional(), warnings,
    geometryActions: z.array(z.enum(geometryActions)).optional(),
    faces: z.array(semanticFace).max(128).optional(), offset: revision.optional(), totalFaces: revision.optional(),
    modifiers: z.array(inspectedModifier),
  }).strict(),
  z.object({ type: z.literal('validatePipe'), sceneId, revision, ...pipePlan }).strict(),
  z.object({ type: z.literal('getAction'), sceneId, objectId: modelId, clipId: resourceId,
    actionId: resourceId.nullable(), durationMs: milliseconds, sourceInMs: milliseconds, sourceOutMs: milliseconds,
    referenceCount: z.number().int().nonnegative(), canApplyToAll: z.boolean(), availableChannels: z.array(actionChannel),
    channels: z.array(z.object({ kind: z.enum(['position', 'scale', 'quaternion', 'bone']), boneName: resourceId.optional(),
      keys: z.array(z.object({ timeMs: milliseconds, interpolation: z.enum(['linear','hold','bezier']).optional(),
        handles: handles.optional(), componentCurves: z.record(component, componentCurve).optional(),
        value: z.union([vector, actionQuaternion, actionBone]) }).strict()) }).strict()),
    sample: z.union([vector, actionQuaternion, actionBone]).optional(),
  }).strict(),
  z.object({ type: z.literal('getCameraPath'), sceneId, objectId: cameraId,
    status: z.enum(['unbound', 'missing', 'bound']), pathId: z.string().regex(/^path:[^\u0000-\u001f\u007f]{1,248}$/).optional(),
    position: vector.optional(), progressMode: z.enum(['shared', 'independent']), progress: z.number().finite(),
    offset: z.number().finite(), influence: z.number().finite(), orient: z.boolean(), tilt: z.boolean(), roll: z.number().finite(), revision,
  }).strict(),
  z.object({ type: z.literal('measureSeatContact'), sceneId, characterId: modelId, seatId: modelId, timeSeconds: seconds,
    status: z.enum(['separated', 'contact', 'penetrating', 'no_surface']), signedDistance: z.number().finite().nullable(),
    characterPoint: z.array(z.number().finite()).length(3).nullable(), seatPoint: z.array(z.number().finite()).length(3).nullable(),
    sampleCount: z.number().int().nonnegative(), candidateCount: z.number().int().nonnegative(), tolerance: z.number().finite(),
  }).strict(),
  cameraAgentInputs.openProductionStage.extend({ type: z.literal('openProductionStage') }),
  cameraAgentInputs.openStage.extend({ type: z.literal('openStage'), name: stageName }),
  z.object({
    type: z.literal('inspect'), sceneId, name: z.string().min(1).max(120),
    revision, activeCameraId: cameraId.nullable(),
    cameras: z.array(z.object({
      objectId: cameraId, label: z.string().max(255),
      aimTarget: z.union([anchorId, boneTarget]).optional(),
      position: vector.optional(), rotation: vector.optional(),
    }).strict()),
    objects: z.array(z.object({
      objectId, label: z.string().max(255), kind: z.enum(['model', 'path', 'anchor']), mounted: z.boolean(),
      anchorParent: z.union([anchorId, modelId, cameraId, boneTarget]).optional(),
      position: vector.optional(), rotation: vector.optional(), scale: vector.optional(),
      animationAssetId: resourceId.optional(), pathProgress: progress.optional(),
      defaultPose: z.union([z.object({ kind: z.literal('lib'), assetId: resourceId }).strict(),
        z.object({ kind: z.literal('custom') }).strict()]).optional(),
    }).strict()).optional(),
    groups: z.array(z.object({ groupId, name: z.string().max(255), objectIds: z.array(objectId) }).strict()).optional(),
    selectedObjectIds: z.array(objectId).optional(),
    timeline: z.object({ positionSeconds: seconds, durationSeconds: seconds }).strict().optional(),
  }).strict(),
  z.object({
    type: z.literal('listResources'), sceneId, kind: resourceKind,
    directory: z.object({ revision, offset: revision, storedRevision: revision.optional() }).strict().optional(),
    track: z.object({ revision, objectId: modelId, property: timelineProperty, offset: revision }).strict().optional(),
    path: z.object({
      pathId, revision, offset: revision, closed: z.boolean(), progress: z.number().finite(),
      transform: z.object({ position: vector, rotation: vector, scale: vector }).strict(),
    }).strict().optional(),
    entries: z.array(z.object({
      point: z.object({ position: vector, handleType, handles: z.object({ left: vector, right: vector }).strict(),
        tilt: z.number().finite(), u: z.number().min(0).max(1), timing: z.enum(['fixed', 'auto', 'explicit']),
      }).strict().optional(),
      keyframe: z.object({
        timeSeconds: seconds, interpolation: z.enum(['bezier', 'hold']), handles, connectedRight: z.boolean(),
        value: z.number().finite().optional(),
      }).strict().optional(),
      id: resourceId, label: z.string().max(255), rig: resourceId.optional(),
      durationSeconds: seconds.optional(), closed: z.boolean().optional(), bones: poseBones.optional(),
      position: vector.optional(), quaternion: ikQuaternion.optional(), canRotate: z.boolean().optional(),
      details: z.record(z.string(), z.unknown()).optional(),
      slot: revision.optional(),
      ...trackBlend, trackKind: z.enum(['bone', 'object']).optional(),
      clips: z.array(z.object({ id: resourceId, assetId: resourceId, ...stripTiming, ...clipBlend,
        playbackCurve: playbackCurve.optional(), baked: z.boolean().optional(), rootMotionMode: setRootMotion.shape.mode.optional(),
      }).strict()).optional(),
      pathId: z.string().regex(/^path:[^\u0000-\u001f\u007f]{1,248}$/).nullable().optional(),
      startMs: milliseconds.optional(), durationMs: milliseconds.positive().optional(), orient: z.boolean().nullable().optional(), progressCurve: progressCurve.optional(),
      parentId: resourceId.optional(),
      samples: z.array(z.object({ timeSeconds: seconds, position: vector, quaternion: ikQuaternion, scale: vector }).strict()).max(8).optional(),
    }).strict()).max(32),
    nextOffset: z.number().int().nonnegative().safe().optional(),
    durationSeconds: seconds.optional(),
  }).strict(),
  z.object({
    type: z.literal('editStage'), sceneId, revision,
    operation: z.discriminatedUnion('type', [
      ...authorityOperations,
      bakeModel.extend({ assetId: resourceId, name: resourceId }),
      createMesh.extend({ objectId: modelId, inputHash: resourceId }),
      setTrackBlend, setClipBlend,
      setActionCurve.extend({ actionId: resourceId.nullable() }), editActionKeys.extend({ actionId: resourceId.nullable() }),
      z.object({ type: z.literal('editMeshes'), results: z.array(z.object({
        objectId: modelId, inputHash: resourceId, generation: revision, stats: meshStats,
        diagnostics, selection: elements, remap: z.record(z.string(), ids), warnings: z.array(z.string()),
      }).strict()).min(2).max(64) }).strict(),
      selectModels,
      editTopology.extend({ warnings, inputHash: resourceId, stats: meshStats, generation: revision.optional(),
        diagnostics: diagnostics.optional(), selection: elements.optional(), created: z.array(modelId).optional(),
        remap: z.record(z.string(), ids).optional(), remaps: z.array(z.record(z.string(), revision)).optional() }),
      editModifiers.extend({ warnings, inputHash: resourceId, stats: meshStats }),
      editGeometry.extend({ warnings, inputHash: resourceId, stats: meshStats }),
      z.object({ type: z.literal('executePipe'), ...pipePlan, objects: z.record(z.string(), z.union([objectId, propertyId])),
        motion: z.array(z.object({ tool: resourceId, data: z.record(z.string(), z.unknown()) }).strict()).optional(),
        stripIds: z.array(resourceId), clipIds: z.array(resourceId), jobIds: z.array(resourceId) }).strict(),
      placeModel.extend({ objectId: modelId }), placePrimitive.extend({ objectId: modelId }), updateMaterial,
      duplicateObject.extend({ createdId: modelId }), setParent, editOutline, updateProperty, transformModels, importModel.extend({ assetId: resourceId }), editTimelineKeys,
      transformModel, deleteObject, renameObject, createGroup.extend({ groupId }), updateGroup, deleteGroup, transformGroup,
      createPath.extend({ pathId }), createCustomPath.extend({ pathId }), bindPath,
      editPath.extend({ createdPointKey: pointKey.optional(), pathDeleted: z.boolean().optional() }),
      createAnchor.extend({ objectId: anchorId }), setAnchorParent, setCameraAim,
      insertPathClip.extend({ clipId: resourceId }), updatePathClip, removePathClip, setRootMotion, applyAnimation,
      packTransform.extend({ clipId: resourceId }), unpackTransform,
      createAnimationTrack.extend({ trackId: resourceId }), removeAnimationTrack,
      insertAnimationClip.extend({ clipId: resourceId }), updateAnimationClip, moveAnimationClip, removeAnimationClip,
      applyPose, applyCustomPose, adjustPose,
      setActionKeyframe.extend({ actionId: resourceId.nullable() }), moveActionKeyframe.extend({ actionId: resourceId.nullable() }),
      deleteActionKeyframe.extend({ actionId: resourceId.nullable() }), bindCameraPath, unbindCameraPath, setCameraPathKeyframe,
      extendTimeline, seekTimeline,
    ]),
  }).strict(),
  z.object({
    type: z.enum(['createCamera', 'updateCamera']), sceneId, objectId: cameraId, revision,
  }).strict(),
  z.object({ type: z.literal('activateCamera'), sceneId, objectId: cameraId }).strict(),
  z.object({
    type: z.literal('previewFrames'), sceneId, cameraId: cameraId.nullable(),
    frames: z.array(z.object({ timeMs: milliseconds, data: pngData(cameraPreviewLimits) }).strict()).min(1).max(cameraPreviewLimits.framesPerCall),
  }).strict(),
  z.object({
    type: z.enum(['exportStill', 'exportVideo']), sceneId, status: z.literal('canceled'),
  }).strict(),
  z.object({
    type: z.enum(['exportStill', 'exportVideo']), sceneId, status: z.literal('saved'),
    fileName: fileName.optional(), production: cameraProductionReceiptSchema.optional(),
  }).strict(),
])

export type CameraAgentResult = z.infer<typeof result>

// Compare the echoed edit structurally. JSON transports can omit optional undefined fields
// and reorder object keys, but must preserve the order of operations and join participants.
function sameEditValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => sameEditValue(item, b[i]))
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(b)) return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  return Object.keys(left).every(key => sameEditValue(left[key], right[key])) &&
    Object.keys(right).every(key => right[key] === undefined || Object.hasOwn(left, key))
}

// Validate receipts at both IPC boundaries before the agent can reuse target IDs.
export function matchesStageEdit(
  operation: Extract<CameraAgentCommand, { type: 'editStage' }>['operation'],
  receipt: Extract<CameraAgentResult, { type: 'editStage' }>['operation'],
): boolean {
  if (receipt.type !== operation.type) return false
  if (requiresStageAuthority(operation)) return sameEditValue(operation, receipt)
  if (operation.type === 'editGeometry') {
    return receipt.type === 'editGeometry' && operation.action === receipt.action &&
      operation.objectId === receipt.objectId && operation.expectedInputHash === receipt.expectedInputHash
  }
  if (operation.type === 'editPath' && receipt.type === 'editPath') {
    const { createdPointKey, pathDeleted, ...echo } = receipt
    const adds = operation.edit.kind === 'add' || operation.edit.kind === 'insert'
    return sameEditValue(operation, echo) && adds === (createdPointKey !== undefined) &&
      (operation.edit.kind === 'delete') === (pathDeleted !== undefined)
  }
  if (operation.type === 'createAnchor' && receipt.type === 'createAnchor') {
    return sameEditValue(operation.position, receipt.position)
  }
  if (operation.type === 'setAnchorParent' || operation.type === 'setCameraAim') return sameEditValue(operation, receipt)
  if ('pathId' in operation && (!('pathId' in receipt) || receipt.pathId !== operation.pathId)) return false
  if (operation.type === 'duplicateObject') {
    return sameEditValue({ ...operation, createdId: 'model:' + operation.name }, receipt)
  }
  if (operation.type === 'importModel') {
    return sameEditValue({ ...operation, assetId: 'model-' + operation.blobId }, receipt)
  }
  if (operation.type === 'setParent' || operation.type === 'editOutline' || operation.type === 'updateProperty' || operation.type === 'transformModels' ||
      operation.type === 'editTimelineKeys') {
    return sameEditValue(operation, receipt)
  }
  if (operation.type === 'selectModels') {
    return receipt.type === 'selectModels' && receipt.objectIds.length === operation.objectIds.length &&
      receipt.objectIds.every((id, i) => id === operation.objectIds[i])
  }
  if (operation.type === 'editMeshes') {
    return receipt.type === 'editMeshes' && receipt.results.length === operation.targets.length &&
      receipt.results.every((item, i) => item.objectId === operation.targets[i]?.objectId)
  }
  if (operation.type === 'editTopology' || operation.type === 'editModifiers') {
    return (receipt.type === 'editTopology' || receipt.type === 'editModifiers') &&
      receipt.objectId === operation.objectId && receipt.expectedInputHash === operation.expectedInputHash &&
      (operation.type !== 'editTopology' || (receipt.type === 'editTopology' && receipt.expectedGeneration === operation.expectedGeneration)) &&
      sameEditValue(operation.ops, receipt.ops)
  }
  if (operation.type === 'unpackTransform') return sameEditValue(operation, receipt)
  if (operation.type === 'updateMaterial' || operation.type === 'updateAnimationClip' || operation.type === 'moveAnimationClip') {
    return sameEditValue(operation, receipt)
  }
  if ((operation.type === 'insertAnimationClip' && receipt.type === 'insertAnimationClip') ||
      (operation.type === 'packTransform' && receipt.type === 'packTransform')) {
    const { clipId: _clipId, ...echo } = receipt
    return sameEditValue(operation, echo)
  }
  if ('objectId' in operation && (!('objectId' in receipt) || receipt.objectId !== operation.objectId)) return false
  if ('groupId' in operation && (!('groupId' in receipt) || receipt.groupId !== operation.groupId)) return false
  if ('clipId' in operation && (!('clipId' in receipt) || receipt.clipId !== operation.clipId)) return false
  if ('trackId' in operation && (!('trackId' in receipt) || receipt.trackId !== operation.trackId)) return false
  return true
}

export function parseCameraAgentResult(
  value: unknown, request?: CameraAgentCommand, phase: 'receipt' | 'preflight' = 'receipt',
): CameraAgentResult {
  if (request?.type === 'previewFrames' && request.observe) {
    const limits = observationLimits(request.quality)
    const data = pngData(limits).refine(buffer => {
      const header = new DataView(buffer)
      const cols = header.getUint32(16) / limits.side
      const rows = header.getUint32(20) / limits.side
      return Number.isInteger(cols) && Number.isInteger(rows) && cols * rows <= 9
    }, 'Unexpected observation dimensions')
    return z.object({
      type: z.literal('previewFrames'), sceneId, cameraId: z.null(),
      frames: z.array(z.object({ timeMs: milliseconds, data }).strict()).length(1),
    }).strict().parse(value)
  }
  const parsed = result.parse(value)
  if (request?.type === 'listResources' && request.kind === 'pathPoints') {
    if (parsed.type !== 'listResources' || parsed.kind !== request.kind || parsed.sceneId !== request.sceneId ||
        !parsed.path || parsed.path.pathId !== request.pathId || parsed.path.offset !== (request.offset ?? 0) ||
        parsed.entries.some(entry => !entry.point)) throw new CameraAgentError('COMMAND_FAILED')
  }
  if (request?.type === 'listResources' && (request.kind === 'sceneAssets' || request.kind === 'runtimeExtensions')) {
    if (parsed.type !== 'listResources' || parsed.kind !== request.kind || parsed.sceneId !== request.sceneId ||
        parsed.directory?.offset !== (request.offset ?? 0) ||
        (request.kind === 'sceneAssets') !== (parsed.directory.storedRevision !== undefined) || parsed.entries.some(entry => !entry.details)) {
      throw new CameraAgentError('COMMAND_FAILED')
    }
  }
  if (request?.type === 'listResources' && request.kind === 'timelineKeys') {
    if (parsed.type !== 'listResources' || parsed.kind !== request.kind || parsed.sceneId !== request.sceneId ||
        !parsed.track || parsed.track.objectId !== request.objectId || parsed.track.property !== request.property ||
        parsed.track.offset !== (request.offset ?? 0) || parsed.entries.some(entry => !entry.keyframe)) {
      throw new CameraAgentError('COMMAND_FAILED')
    }
  }
  if (request?.type === 'editStage') {
    if (parsed.type !== 'editStage' || !matchesStageEdit(request.operation, parsed.operation)) {
      throw new CameraAgentError('COMMAND_FAILED')
    }
    if (request.operation.type === 'editTimelineKeys' || requiresStageAuthority(request.operation)) {
      const validRevision = phase === 'preflight'
        ? parsed.revision === request.expectedRevision
        : parsed.revision > request.expectedRevision
      if (!validRevision) throw new CameraAgentError('COMMAND_FAILED')
    }
  }
  if (request?.type === 'inspectModel') {
    const { offset = 0, limit = 64 } = request
    if (parsed.type !== 'inspectModel' || parsed.objectId !== request.objectId ||
        (request.faces && (parsed.offset !== offset || parsed.totalFaces === undefined || !parsed.faces || parsed.faces.length > limit)) ||
        (request.topology && (parsed.topology?.offset !== offset || parsed.topology.vertices.length > limit ||
          parsed.topology.edges.length > limit || parsed.topology.faces.length > limit))) {
      throw new CameraAgentError('COMMAND_FAILED')
    }
  }
  return parsed
}

export const cameraAgentErrorCodes = [
  'SCENE_NOT_OPEN', 'SCENE_NOT_FOUND', 'SCENE_MISMATCH', 'EDITOR_UNAVAILABLE', 'CONTEXT_CHANGED', 'COMMAND_FAILED', 'REVISION_CONFLICT', 'ABORTED',
  'PRODUCTION_DESTINATION_UNAVAILABLE', 'STAGE_OBJECT_UNAVAILABLE', 'INVALID_STAGE_EDIT', 'PREVIEW_UNAVAILABLE',
] as const
export type CameraAgentErrorCode = (typeof cameraAgentErrorCodes)[number]

export const modelingErrorReason = z.enum([
  ...sources.shape.issue.unwrap().options, 'INPUT_HASH_MISMATCH', 'GENERATION_MISMATCH', 'INVALID_GEOMETRY',
  'INVALID_TOPOLOGY', 'INVALID_PLACEMENT', 'missing or ambiguous reference', 'reference does not match anchor',
])

// Only bounded Pipe diagnostics may cross renderer, worker and HTTP boundaries.
const pipeDiagnostic = z.object({
  code: z.string().regex(/^[A-Z_]{2,48}$/),
  message: z.string().min(1).max(320).regex(/^[^\x00-\x1f\x7f]+$/).optional(),
  command: z.string().regex(/^[a-zA-Z_]\w{0,63}$/).optional(),
  line: z.number().int().positive().max(32769).optional(),
  column: z.number().int().positive().max(32769).optional(),
  completed: z.number().int().min(0).max(128).optional(),
  reason: modelingErrorReason.optional(),
  targetIndex: revision.max(63).optional(),
}).strict()
export type PipeDiagnostic = z.infer<typeof pipeDiagnostic>

export class CameraAgentError extends Error {
  readonly pipe?: PipeDiagnostic
  constructor(readonly code: CameraAgentErrorCode, diagnostic?: unknown) {
    super(code)
    if (diagnostic !== undefined) {
      const parsed = pipeDiagnostic.safeParse(diagnostic)
      if (parsed.success) this.pipe = parsed.data
    }
    this.name = 'CameraAgentError'
  }
}

export type CameraAgentScope = { dramaId: string; userId: string; sessionId: string }
export type CameraProductionExport = { kind: 'image' | 'video'; fileName: string; mimeType: string; data: ArrayBuffer }
export type SaveCameraProductionExport = (
  target: CameraProductionDestination, output: CameraProductionExport, signal: AbortSignal,
) => Promise<CameraProductionReceipt>
export type CameraAgentExecutor = (
  command: CameraAgentCommand, signal?: AbortSignal, saveProductionExport?: SaveCameraProductionExport,
) => Promise<CameraAgentResult>
/** Capture the current editor for this authorized chat turn before the model runs. */
export type CameraAgentCapability = (scope: CameraAgentScope, lifetime?: AbortSignal) => CameraAgentExecutor
