import { pipeError } from './pipeError.js'
import type { WorkbenchApi, WorkbenchHandle, SceneObjectId } from '@dreamerbird/workbench'
import type { IProject } from '@dreamerbird/core'
import { requiresStageAuthority, CameraAgentError, parseCameraAgentResult, type CameraAgentCommand } from '@dreamloom/script-core'
import { assertCameraAgentActive, waitForCameraJob } from './desktopCamera.js'
import { adjustCharacterPose, editCharacterPose, readCharacterRig, readLibraryPose, withPoseControls } from './cameraStagePose.js'
import { setStageObjectName } from './stageObjectNames.js'
import { readAnimationFrames } from './cameraAnimationFrames.js'
import { editStageResource } from './cameraStageResources.js'

type ListResources = Extract<CameraAgentCommand, { type: 'listResources' }>
type EditStage = Extract<CameraAgentCommand, { type: 'editStage' }>

export async function listCameraStageResources(api: WorkbenchApi, command: ListResources, readScene: WorkbenchHandle['getCommittedSceneState'], signal: AbortSignal, registeredSlots?: readonly string[]) {
  const { sceneId, kind, objectId, poseAssetId, offset = 0 } = command
  if (kind === 'sceneAssets' || kind === 'runtimeExtensions' || kind === 'timelineKeys' || kind === 'pathPoints') throw new CameraAgentError('INVALID_STAGE_EDIT')
  if (kind === 'pathClips') {
    if (!objectId) throw new CameraAgentError('INVALID_STAGE_EDIT')
    await waitForMountedStageObject(api, objectId, signal)
    const { clips } = await api.characterPathClips.list({ objectId })
    const page = clips.slice(offset, offset + 32)
    const nextOffset = offset + page.length
    return { type: command.type, sceneId, kind, entries: page.map(({ clipId, ...clip }) => ({
      id: clipId, label: clipId, ...clip,
    })), ...(nextOffset < clips.length && { nextOffset }) }
  }
  if (kind === 'animationFrames') return readAnimationFrames(command, signal)
  if (kind === 'materialSlots') {
    if (!objectId) throw new CameraAgentError('INVALID_STAGE_EDIT')
    if (!registeredSlots) await waitForMountedStageObject(api, objectId, signal)
    const slots = registeredSlots ?? (await api.materials.list({ objectId })).map(slot => slot.slotKey)
    const entries = slots.slice(offset, offset + 32).map((id, index) => ({ id, slot: offset + index, label: id }))
    const nextOffset = offset + entries.length
    return { type: command.type, sceneId, kind, entries, ...(nextOffset < slots.length && { nextOffset }) }
  }
  if (kind === 'animationTracks') {
    if (!objectId) throw new CameraAgentError('INVALID_STAGE_EDIT')
    await waitForMountedStageObject(api, objectId, signal)
    const { tracks } = await api.animationStrips.list({ objectId })
    const entries = tracks.map((track) => ({
      id: track.id, label: track.id, trackKind: track.kind ?? 'bone',
      blend: track.blend, influence: track.influence, mute: track.mute, solo: track.solo,
      clips: track.strips.map(({ id, assetId, startMs, sourceInMs, sourceOutMs, repeat, playbackCurve, rootMotion,
        influence, mask, blendInMs, blendOutMs, autoCrossfade, baked }) => ({
        influence, mask, blendInMs, blendOutMs, autoCrossfade, baked,
        id, assetId, startMs, sourceInMs, sourceOutMs, playbackCurve, repeat: repeat ?? 1, ...(rootMotion && { rootMotionMode: rootMotion.mode }),
      })),
    }))
    const page = entries.slice(offset, offset + 32)
    const nextOffset = offset + page.length
    return { type: command.type, sceneId, kind, entries: page, ...(nextOffset < entries.length && { nextOffset }) }
  }
  if (kind === 'poseControls') {
    if (!objectId || command.timeSeconds === undefined) throw new CameraAgentError('INVALID_STAGE_EDIT')
    await waitForMountedStageObject(api, objectId, signal)
    return withPoseControls(api, objectId, command.timeSeconds, signal, async () => {
      const { points } = await api.poses.session.listIkPoints()
      const entries = points.map(({ pointId, ...point }) => ({ id: pointId, label: pointId, ...point }))
      const page = entries.slice(offset, offset + 32)
      const nextOffset = offset + page.length
      return { type: command.type, sceneId, kind, entries: page, ...(nextOffset < entries.length && { nextOffset }) }
    })
  }
  const characterRig = kind === 'pose' && objectId ? await readCharacterRig(api, objectId, readScene) : undefined
  const rig = characterRig ?? command.rig
  if (kind === 'pose' && poseAssetId) {
    const entry = await readLibraryPose(api, poseAssetId, rig)
    return { type: command.type, sceneId, kind, entries: [{
      id: entry.id, label: entry.name.slice(0, 255), rig: entry.rig,
      bones: Object.entries(entry.bones).map(([name, transform]) => ({ name, ...transform })),
    }] }
  }
  const query = command.query?.toLowerCase()
  const matches = (...names: string[]) => !query || names.some((name) => name.toLowerCase().includes(query))
  const entries = kind === 'path'
    ? (await api.paths.listPresets())
      .filter(({ id, name, en }) => matches(id, name, en))
      .map(({ id, name, closed, durSeconds }) => ({ id, label: name.slice(0, 255), closed, durationSeconds: durSeconds }))
    : (await api.assets.list({ kind })).flatMap((entry) => {
      if (entry.kind !== kind || (rig && entry.rig !== rig)) return []
      const aliases = entry.kind === 'animation' ? (entry.aliases ?? []).flatMap(({ id, name }) => [id, name]) : []
      if (!matches(entry.id, entry.name, ...aliases)) return []
      return [{
        id: entry.id, label: entry.name.slice(0, 255), rig: entry.rig,
        ...(entry.kind === 'animation' && { durationSeconds: entry.duration }),
      }]
    })
  const page = entries.slice(offset, offset + 32)
  const nextOffset = offset + page.length
  return {
    type: command.type, sceneId, kind, entries: page,
    ...(nextOffset < entries.length && { nextOffset }),
  }
}

export async function waitForMountedStageObject(api: WorkbenchApi, objectId: SceneObjectId, signal: AbortSignal, timeout = 15_000) {
  const deadline = performance.now() + timeout
  while (true) {
    assertCameraAgentActive(signal)
    if ((await api.objects.get({ objectId })).mounted) return
    if (performance.now() >= deadline) throw new CameraAgentError('STAGE_OBJECT_UNAVAILABLE')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

function requireSceneCollections(api: WorkbenchApi) {
  if (!api.collections) throw new CameraAgentError('EDITOR_UNAVAILABLE')
  return api.collections
}

function pathCurve(keys: Extract<EditStage['operation'], { type: 'insertPathClip' }>['progressCurve']) {
  return keys?.map(({ handles, ...key }) => ({ ...key, ...(handles && { handles }) }))
}

// Zod permits explicit undefined on optional fields. Workbench expects omitted JSON keys.
type JsonFields<T> = T extends object ? { [K in keyof T]: JsonFields<Exclude<T[K], undefined>> } : T
function jsonFields<T>(ops: T): JsonFields<T> {
  return JSON.parse(JSON.stringify(ops))
}

async function runStageEdit(api: WorkbenchApi, project: IProject, { expectedRevision, operation }: EditStage, signal: AbortSignal, seek: (position: number) => void, readScene?: WorkbenchHandle['getCommittedSceneState']) {
  if (requiresStageAuthority(operation) || operation.type === 'editGeometry' || operation.type === 'duplicateObject' || operation.type === 'setParent' || operation.type === 'importModel' ||
      operation.type === 'editOutline' || operation.type === 'updateProperty' || operation.type === 'transformModels' || operation.type === 'editTimelineKeys') {
    throw new CameraAgentError('INVALID_STAGE_EDIT')
  }
  if ('objectId' in operation && operation.type !== 'deleteObject' && operation.type !== 'renameObject') {
    await waitForMountedStageObject(api, operation.objectId, signal)
    assertCameraAgentActive(signal)
  }
  switch (operation.type) {
    case 'bakeModel': {
      const { objectId, name, frame } = operation
      const { revision } = await api.scene.getSnapshot()
      assertCameraAgentActive(signal)
      if (revision !== expectedRevision) throw new CameraAgentError('REVISION_CONFLICT')
      const { jobId } = await api.modeling.bakeAsset({ objectId, name, frame })
      const saved = await waitForCameraJob({ api }, api, jobId, signal)
      if (!saved || typeof saved !== 'object' || !('assetId' in saved) || typeof saved.assetId !== 'string' ||
          !('name' in saved) || typeof saved.name !== 'string' || !('frame' in saved) || saved.frame !== frame) {
        throw new CameraAgentError('COMMAND_FAILED')
      }
      return { revision, operation: { ...operation, name: saved.name, assetId: saved.assetId } }
    }
    case 'selectModels': {
      await Promise.all(operation.objectIds.map(id => waitForMountedStageObject(api, id, signal)))
      const { revision } = await api.scene.getSnapshot()
      assertCameraAgentActive(signal)
      if (revision !== expectedRevision) throw new CameraAgentError('REVISION_CONFLICT')
      const { objectIds } = await api.selection.selectObjects({ objectIds: operation.objectIds, mode: 'replace' })
      if (objectIds.length !== operation.objectIds.length || operation.objectIds.some((id, i) => id !== objectIds[i])) {
        throw new CameraAgentError('CONTEXT_CHANGED')
      }
      return { revision, operation }
    }
    case 'createMesh': {
      const { revision, objectId, inputHash } = await api.modeling.create({
        base: { kind: 'mesh' }, expectedRevision, ...(operation.name && { name: operation.name }), ...(operation.position && { position: operation.position }),
      })
      return { revision, operation: { ...operation, objectId, inputHash } }
    }
    case 'editMeshes': {
      const { revision, results } = await api.modeling.applyMulti({
        expectedRevision, targets: jsonFields(operation.targets),
      })
      return { revision, operation: { type: operation.type, results } }
    }
    case 'editTopology': {
      const { objectId, expectedGeneration, expectedInputHash, ops } = operation
      const { revision, ...receipt } = await api.modeling.apply({
        objectId, expectedRevision, expectedGeneration, expectedInputHash, ops: jsonFields(ops),
      })
      return { revision, operation: { ...operation, ...receipt } }
    }
    case 'editModifiers': {
      const { objectId, expectedInputHash, ops } = operation
      const { revision, objectId: editedId, inputHash, stats, warnings } = await api.modeling.apply({
        objectId, expectedRevision, expectedInputHash, ops: jsonFields(ops),
      })
      return { revision, operation: { ...operation, objectId: editedId ?? objectId, inputHash, stats, warnings } }
    }
    case 'executePipe': {
      const { revision, ...receipt } = await api.pipe.execute({ script: operation.script, expectedRevision })
      return { revision, operation: { type: operation.type, ...receipt } }
    }
    case 'placeModel': {
      const { objectId, revision } = await api.models.create({
        assetId: operation.assetId, position: operation.position, expectedRevision,
        ...(operation.name !== undefined && { name: operation.name }),
      })
      return { revision, operation: { ...operation, objectId } }
    }
    case 'placePrimitive': {
      const { objectId, revision } = await api.primitives.create({
        kind: operation.kind, position: operation.position, expectedRevision,
        ...(operation.name !== undefined && { name: operation.name }),
      })
      return { revision, operation: { ...operation, objectId } }
    }
    case 'updateMaterial': {
      const values: Parameters<WorkbenchApi['materials']['update']>[0]['values'] = {}
      if (operation.color !== undefined) values.color = operation.color
      for (const field of ['metalness', 'roughness', 'opacity', 'transmission', 'ior'] as const) {
        if (operation[field] !== undefined) values[field] = operation[field]
      }
      for (const field of ['mapBlobId', 'normalMapBlobId', 'roughnessMapBlobId', 'metalnessMapBlobId', 'emissiveMapBlobId'] as const) {
        if (operation[field] !== undefined) values[field] = operation[field] ?? ''
      }
      const slots = await api.materials.list({ objectId: operation.objectId })
      const slot = slots[operation.slot ?? 0]
      if (!slot) throw new CameraAgentError('INVALID_STAGE_EDIT')
      assertCameraAgentActive(signal)
      const { revision } = await api.materials.update({
        objectId: operation.objectId, slotId: slot.slotId, values, expectedRevision,
      })
      return { revision, operation }
    }
    case 'transformModel': {
      const { revision } = await api.objects.update({ objectId: operation.objectId, props: operation.transform, expectedRevision })
      return { revision, operation }
    }
    case 'deleteObject': {
      const { revision } = await api.objects.delete({ objectId: operation.objectId, expectedRevision })
      return { revision, operation }
    }
    case 'renameObject': {
      const { key } = await api.objects.get({ objectId: operation.objectId })
      const { revision } = await api.scene.getSnapshot()
      assertCameraAgentActive(signal)
      if (revision !== expectedRevision) throw new CameraAgentError('REVISION_CONFLICT')
      setStageObjectName(project, key, operation.name)
      return { revision: (await api.scene.getSnapshot()).revision, operation }
    }
    case 'createGroup': {
      const { name, objectIds } = operation
      const { id: groupId, revision } = await requireSceneCollections(api).create({ name, objectIds, expectedRevision })
      return { revision, operation: { ...operation, groupId } }
    }
    case 'updateGroup': {
      const { groupId, name, objectIds } = operation
      const { revision } = await requireSceneCollections(api).update({
        id: groupId, expectedRevision,
        ...(name !== undefined && { name }),
        ...(objectIds !== undefined && { objectIds }),
      })
      return { revision, operation }
    }
    case 'deleteGroup': {
      const { revision } = await requireSceneCollections(api).delete({ id: operation.groupId, expectedRevision })
      return { revision, operation }
    }
    case 'transformGroup': {
      const { groupId, translation, rotation, scale, pivot } = operation
      const collections = requireSceneCollections(api)
      const group = (await collections.list()).find(({ id }) => id === groupId)
      if (group) await Promise.all(group.objectIds.map((id) => waitForMountedStageObject(api, id, signal)))
      assertCameraAgentActive(signal)
      const { revision } = await collections.transform({
        id: groupId, expectedRevision,
        ...(translation !== undefined && { translation }),
        ...(rotation !== undefined && { rotation }),
        ...(scale !== undefined && { scale }),
        ...(pivot !== undefined && { pivot }),
      })
      return { revision, operation }
    }
    case 'editPath':
    case 'createAnchor':
    case 'setAnchorParent':
    case 'setCameraAim': {
      if (operation.type === 'editPath') await waitForMountedStageObject(api, operation.pathId, signal)
      assertCameraAgentActive(signal)
      return editStageResource(api, operation, expectedRevision)
    }
    case 'createPath': {
      const { preset, center } = operation
      const { pathId, revision } = await api.paths.createPreset({ preset, ...(center && { at: center }), expectedRevision })
      return { revision, operation: { ...operation, pathId } }
    }
    case 'createCustomPath': {
      const { pathId, revision } = await api.paths.create({ points: operation.points, closed: operation.closed, expectedRevision })
      return { revision, operation: { ...operation, pathId } }
    }
    case 'bindPath': {
      const { objectId, pathId, orient, influence, tilt } = operation
      await waitForMountedStageObject(api, pathId, signal, 2_000)
      assertCameraAgentActive(signal)
      const { revision } = await api.characterPaths.bind({ objectId, pathId, orient, expectedRevision,
        ...(influence !== undefined && { influence }), ...(tilt !== undefined && { tilt }) })
      return { revision, operation }
    }
    case 'insertPathClip': {
      const { type: _type, orient, progressCurve: keys, ...args } = operation
      const progressCurve = pathCurve(keys)
      await waitForMountedStageObject(api, args.pathId, signal, 2_000)
      const { revision, clipId } = await api.characterPathClips.insert({ ...args, ...(progressCurve && { progressCurve }), ...(orient !== undefined && { orient }), expectedRevision })
      return { revision, operation: { ...operation, clipId } }
    }
    case 'updatePathClip': {
      const { objectId, clipId, pathId, startMs, durationMs, orient, progressCurve: keys } = operation
      const progressCurve = pathCurve(keys)
      const { revision } = await api.characterPathClips.update({ objectId, clipId, expectedRevision,
        ...(pathId !== undefined && { pathId }), ...(startMs !== undefined && { startMs }),
        ...(durationMs !== undefined && { durationMs }), ...(progressCurve && { progressCurve }), ...(orient !== undefined && { orient }) })
      return { revision, operation }
    }
    case 'removePathClip': {
      const { type: _type, ...args } = operation
      const { revision } = await api.characterPathClips.remove({ ...args, expectedRevision })
      return { revision, operation }
    }
    case 'setRootMotion': {
      const { objectId, clipId, mode, synchronization } = operation
      const { revision } = await api.animationStrips.setRootMotion({
        objectId, stripId: clipId, expectedRevision, rootMotion: { mode, ...(synchronization && { synchronization }) },
      })
      return { revision, operation }
    }
    case 'applyAnimation': {
      const { objectId, assetId } = operation
      const { revision } = await api.animations.apply({ objectId, assetId, expectedRevision })
      return { revision, operation }
    }
    case 'packTransform': {
      const { objectId, property, axis } = operation
      const { revision, stripId } = await api.animationStrips.packTransform({
        objectId, expectedRevision, ...(property && { propPath: axis ? [property, axis] : [property] }),
      })
      return { revision, operation: { ...operation, clipId: stripId } }
    }
    case 'unpackTransform': {
      const { revision } = await api.animationStrips.unpackTransform({
        objectId: operation.objectId, stripId: operation.clipId, allowBake: operation.allowBake ?? false, expectedRevision,
      })
      return { revision, operation }
    }
    case 'createAnimationTrack': {
      const { revision, trackId } = await api.animationStrips.createTrack({ objectId: operation.objectId, kind: 'bone', expectedRevision })
      return { revision, operation: { ...operation, trackId } }
    }
    case 'removeAnimationTrack': {
      const { revision } = await api.animationStrips.removeTrack({ objectId: operation.objectId, trackId: operation.trackId, expectedRevision })
      return { revision, operation }
    }
    case 'insertAnimationClip': {
      const { type: _type, ...args } = operation
      const { revision, stripId } = await api.animationStrips.insert({ ...args, expectedRevision })
      return { revision, operation: { ...operation, clipId: stripId } }
    }
    case 'updateAnimationClip': {
      const { type: _type, clipId, ...args } = operation
      const { tracks } = await api.animationStrips.list({ objectId: args.objectId })
      const strip = tracks.flatMap(track => track.strips).find(strip => strip.id === clipId)
      if (!strip) throw new CameraAgentError('INVALID_STAGE_EDIT')
      const { revision } = await api.animationStrips.updateTiming({
        objectId: args.objectId, stripId: clipId, expectedRevision,
        startMs: args.startMs ?? strip.startMs, sourceInMs: args.sourceInMs ?? strip.sourceInMs,
        sourceOutMs: args.sourceOutMs ?? strip.sourceOutMs, repeat: args.repeat ?? strip.repeat ?? 1,
        ...(args.playbackCurve && { playbackCurve: args.playbackCurve }),
      })
      return { revision, operation }
    }
    case 'moveAnimationClip': {
      const { revision } = await api.animationStrips.moveToTrack({ objectId: operation.objectId, stripId: operation.clipId, trackId: operation.trackId, ...(operation.startMs !== undefined && { startMs: operation.startMs }), expectedRevision })
      return { revision, operation }
    }
    case 'removeAnimationClip': {
      const { revision } = await api.animationStrips.remove({ objectId: operation.objectId, stripId: operation.clipId, expectedRevision })
      return { revision, operation }
    }
    case 'setTrackBlend': {
      const { type: _, ...args } = operation
      const { revision } = await api.animationStrips.setTrackBlend({ ...jsonFields(args), expectedRevision })
      return { revision, operation }
    }
    case 'setClipBlend': {
      const { type: _, clipId, ...args } = operation
      const { revision } = await api.animationStrips.setStripBlend({ ...jsonFields(args), stripId: clipId, expectedRevision })
      return { revision, operation }
    }
    case 'setActionCurve': {
      const { type: _, clipId, scope, ...args } = operation
      const { revision, actionId } = await api.actions.setComponentCurve({
        ...args, stripId: clipId, ...(scope && { scope }), expectedRevision,
      })
      return { revision, operation: { ...operation, actionId } }
    }
    case 'editActionKeys': {
      const { edit, objectId, clipId, keys, scope, snapToFrame } = operation
      const batch = { objectId, stripId: clipId, expectedRevision, keys,
        ...(scope && { scope }), ...(snapToFrame !== undefined && { snapToFrame }) }
      const apply = () => {
        switch (edit.kind) {
          case 'move': return api.actions.moveKeyframes({ ...batch, deltaMs: edit.deltaMs })
          case 'duplicate': return api.actions.duplicateKeyframes({ ...batch, deltaMs: edit.deltaMs })
          case 'copy': return api.actions.copyKeyframes({ ...batch, toTimeMs: edit.toTimeMs })
          case 'scale': return api.actions.scaleKeyframes({ ...batch, pivotMs: edit.pivotMs, factor: edit.factor })
          case 'delete': return api.actions.deleteKeyframes(batch)
        }
      }
      const { revision, actionId } = await apply()
      return { revision, operation: { ...operation, actionId } }
    }
    case 'setActionKeyframe': {
      const { objectId, clipId, timeMs, scope, assignment } = operation
      const result = await api.actions.setKeyframe({ objectId, stripId: clipId, timeMs, ...assignment,
        ...(scope !== undefined && { scope }), expectedRevision })
      return { revision: result.revision, operation: { ...operation, actionId: result.actionId } }
    }
    case 'moveActionKeyframe':
    case 'deleteActionKeyframe': {
      const { objectId, clipId, timeMs, scope, channel } = operation
      const args = { objectId, stripId: clipId, timeMs, channel, ...(scope !== undefined && { scope }), expectedRevision }
      const result = operation.type === 'moveActionKeyframe'
        ? await api.actions.moveKeyframe({ ...args, toTimeMs: operation.toTimeMs })
        : await api.actions.deleteKeyframe(args)
      return { revision: result.revision, operation: { ...operation, actionId: result.actionId } }
    }
    case 'bindCameraPath': {
      const { objectId, pathId, progressMode, progress, offset, influence, orient, tilt, roll } = operation
      await waitForMountedStageObject(api, pathId, signal, 2_000)
      const { revision } = await api.cameras.bindPath({ objectId, pathId, expectedRevision,
        ...(progressMode !== undefined && { progressMode }), ...(progress !== undefined && { progress }),
        ...(offset !== undefined && { offset }), ...(influence !== undefined && { influence }),
        ...(orient !== undefined && { orient }), ...(tilt !== undefined && { tilt }), ...(roll !== undefined && { roll }) })
      return { revision, operation }
    }
    case 'unbindCameraPath': {
      const { revision } = await api.cameras.unbindPath({ objectId: operation.objectId, expectedRevision })
      return { revision, operation }
    }
    case 'setCameraPathKeyframe': {
      const [path, timeline] = await Promise.all([api.cameras.getPath({ objectId: operation.objectId }), api.sequence.getState()])
      assertCameraAgentActive(signal)
      if (path.status !== 'bound' || path.progressMode !== 'independent' || operation.timeSeconds > timeline.length) {
        throw new CameraAgentError('INVALID_STAGE_EDIT')
      }
      const { revision } = await api.keyframes.set({ objectId: operation.objectId, propPath: ['pathProgress'],
        at: operation.timeSeconds, value: operation.progress, expectedRevision })
      return { revision, operation }
    }
    case 'applyPose':
    case 'applyCustomPose': {
      if (!readScene) throw new CameraAgentError('EDITOR_UNAVAILABLE')
      const { revision } = await editCharacterPose(api, operation, expectedRevision, signal, readScene)
      return { revision, operation }
    }
    case 'adjustPose': {
      const { revision } = await adjustCharacterPose(api, operation, expectedRevision, signal)
      return { revision, operation }
    }
    case 'extendTimeline': {
      const timeline = await api.sequence.getState()
      assertCameraAgentActive(signal)
      if (operation.durationSeconds <= timeline.length) throw new CameraAgentError('INVALID_STAGE_EDIT')
      const { revision } = await api.sequence.setLength({ length: operation.durationSeconds, expectedRevision })
      return { revision, operation }
    }
    case 'seekTimeline': {
      const [scene, timeline] = await Promise.all([api.scene.getSnapshot(), api.sequence.getState()])
      assertCameraAgentActive(signal)
      if (scene.revision !== expectedRevision) throw new CameraAgentError('REVISION_CONFLICT')
      if (operation.timeSeconds > timeline.length) throw new CameraAgentError('INVALID_STAGE_EDIT')
      seek(operation.timeSeconds)
      return { revision: scene.revision, operation }
    }
  }
}

export async function editCameraStage(api: WorkbenchApi, project: IProject, command: EditStage, signal: AbortSignal, seek: (position: number) => void, readScene?: WorkbenchHandle['getCommittedSceneState']) {
  try {
    if (api.context && (await api.context.inspect()).busy) throw new CameraAgentError('CONTEXT_CHANGED')
    assertCameraAgentActive(signal)
    const changes = await runStageEdit(api, project, command, signal, seek, readScene)
    assertCameraAgentActive(signal)
    return parseCameraAgentResult({ type: command.type, sceneId: command.sceneId, ...changes }, command)
  } catch (cause) {
    assertCameraAgentActive(signal)
    if (['executePipe', 'createMesh', 'editModifiers', 'editTopology', 'editMeshes'].includes(command.operation.type)) {
      throw pipeError(cause)
    }
    const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined
    switch (code) {
      case 'REVISION_CONFLICT': throw new CameraAgentError('REVISION_CONFLICT')
      case 'API_NOT_READY':
      case 'API_DISPOSED':
      case 'SCENE_UNAVAILABLE': throw new CameraAgentError('EDITOR_UNAVAILABLE')
      case 'INVALID_STATE':
        if (api.context && (await api.context.inspect()).busy) {
          throw new CameraAgentError('CONTEXT_CHANGED')
        }
        throw new CameraAgentError('STAGE_OBJECT_UNAVAILABLE')
      case 'OBJECT_NOT_FOUND': throw new CameraAgentError('STAGE_OBJECT_UNAVAILABLE')
      case 'INVALID_ARGUMENT':
      case 'INVALID_ID_KIND':
      case 'KEYFRAME_NOT_FOUND':
      case 'ASSET_NOT_FOUND': throw new CameraAgentError('INVALID_STAGE_EDIT')
      default: throw cause
    }
  }
}
