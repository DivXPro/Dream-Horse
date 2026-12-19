import {
  bindEdit, patchCommands, sharedCapabilities, type EditCommand, type SharedResult,
} from '@dreamerbird/workbench/collaboration'
import { createRemoteStageSession, createRemoteStageTransport, type SharedClient } from '@dreamloom/stage-runtime'
import { delegatedResources } from '@camera-sdk/agent/delegatedResources.js'
import { delegatedTrack } from '@camera-sdk/agent/delegatedKeyframes.js'
import { readScene } from '@camera-sdk/collaboration/domainScene.js'
import { animation } from '@camera-sdk/collaboration/domainAnimation.js'
import { findAnimationStrip } from '@camera-sdk/animationStrips/model.js'
import { parseScenePipe } from '@camera-sdk/agent/pipe/parser.js'
import { CameraAgentError, parseCameraAgentResult, type CameraAgentCommand } from '@dreamloom/script-core'
import { assertCameraAgentActive } from './desktopCamera.js'
import { characterPoseBones } from './cameraStagePose.js'
import { sharedActionCommands } from './sharedAgentActions.js'
import type { WorkbenchApi } from '@dreamerbird/workbench'
import { pipeError } from './pipeError.js'

export type SharedCameraScene = { client: SharedClient; sceneUrl: string }
type Edit = Extract<CameraAgentCommand, { type: 'editStage' }>
type Vector = { x: number; y: number; z: number }
const tuple = ({ x, y, z }: Vector) => [x, y, z]
const invalid = (): never => { throw new CameraAgentError('INVALID_STAGE_EDIT') }
const conflict = (): never => { throw new CameraAgentError('REVISION_CONFLICT') }
const unavailable = (): never => { throw new CameraAgentError('EDITOR_UNAVAILABLE') }

function checked(result: SharedResult) {
  if (result.ok) return result
  if (result.code === 'CONFLICT') conflict()
  if (result.code === 'INVALID' || result.code === 'BOUNDARY') invalid()
  if (result.code === 'LOCKED') throw new CameraAgentError('CONTEXT_CHANGED')
  return unavailable()
}

export function sharedCameraSnapshot({ client }: SharedCameraScene, expectedRevision?: number) {
  const { snapshot, online, error } = client.view()
  if (!snapshot || !online || client.isClosed() || error?.code === 'DENIED') return unavailable()
  if (expectedRevision !== undefined && expectedRevision !== snapshot.revision) conflict()
  return snapshot
}

// The mounted client can only preflight. Each command gets a separate, expiring
// host delegation bound to its observed incarnation and actual resource scope.
async function submitReceipt(
  shared: SharedCameraScene, commands: EditCommand[], base: number, signal: AbortSignal, validateOnly = false,
) {
  const { client, sceneUrl } = shared
  const { incarnation } = sharedCameraSnapshot(shared, base)
  assertCameraAgentActive(signal)
  if (!client.view().status?.canEdit || !commands.length || commands.length > 64) return unavailable()
  const edits = commands.map(command => bindEdit(command.uid, command))
  const { scope } = checked(await client.preflight(edits, base))
  assertCameraAgentActive(signal)
  if (!scope) return unavailable()
  if (validateOnly) return
  const response = await fetch(sceneUrl + '/delegations', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({
      operations: [...new Set(commands.map(c => c.operation))],
      resources: scope.exclusive ? ['*'] : [...new Set([...scope.reads, ...scope.writes])],
      maxEdits: edits.length, ttlMs: 30_000,
    }),
  })
  if (!response.ok) return unavailable()
  const grant = await response.json() as { sessionId: string; incarnation: string; revision: number }
  if (!grant.sessionId) return unavailable()
  const transport = createRemoteStageTransport({ url: sceneUrl + '/protocol', sessionId: grant.sessionId, token: '' })
  const delegated = createRemoteStageSession({ transport: {
    send(request, abort) {
      if (request.kind === 'leave' || request.kind === 'release') return transport.send(request, abort)
      return transport.send(request, abort ? AbortSignal.any([signal, abort]) : signal)
    },
  } })
  try {
    if (grant.incarnation !== incarnation || grant.revision !== base) conflict()
    assertCameraAgentActive(signal)
    checked(await delegated.join())
    const { snapshot, status } = delegated.client.view()
    if (!status?.access.grant || !status.canEdit) return unavailable()
    if (snapshot?.incarnation !== incarnation || snapshot.revision !== base) conflict()
    sharedCameraSnapshot(shared, base)
    assertCameraAgentActive(signal)
    let result = await delegated.commands.submit(commands, base)
    if (!result.ok && delegated.client.view().pending && !signal.aborted) result = await delegated.recover()
    assertCameraAgentActive(signal)
    const { receipt } = checked(result)
    if (!receipt || receipt.actor.type !== 'agent' || receipt.base !== base) return unavailable()
    await client.refresh()
    return receipt
  } finally {
    // Leave invalidates the binding server-side. Explicitly revoke if leave failed.
    const left = await delegated.close().catch(() => undefined)
    if (!left?.ok) await fetch(sceneUrl + '/delegations/' + encodeURIComponent(grant.sessionId), {
      method: 'DELETE', signal: AbortSignal.timeout(5000),
    }).catch(() => {})
  }
}

export async function submitCameraEdits(
  shared: SharedCameraScene, commands: EditCommand[], base: number, signal: AbortSignal, validateOnly = false,
) {
  const receipt = await submitReceipt(shared, commands, base, signal, validateOnly)
  return receipt?.revision ?? base
}

export function resolver(state: unknown) {
  const index = readScene(state)
  const ids = new Map([...index.items.values()].map(item => ['model:' + item.key, item.uid]))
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

function resources(shared: SharedCameraScene, signal: AbortSignal) {
  return delegatedResources(
    ({ expectedRevision }) => sharedCameraSnapshot(shared, expectedRevision),
    async (commands, base) => {
      const receipt = await submitReceipt(shared, commands, base, signal)
      return receipt ? { revision: receipt.revision, receipt } : unavailable()
    },
    // Read-only queries use the connected Workbench instead of an edit delegation.
    async () => unavailable(),
  )
}

export async function editSharedCamera(
  shared: SharedCameraScene, transform: { position?: Vector; rotation?: Vector },
  signal: AbortSignal, target?: { objectId: string; expectedRevision?: number | undefined },
) {
  const { revision: base, state } = sharedCameraSnapshot(shared, target?.expectedRevision)
  const objectId = target ? resolver(state)(target.objectId) : 'camera:Shot Camera ' + crypto.randomUUID()
  const commands: EditCommand[] = []
  if (!target) {
    if (!transform.position || !transform.rotation) return invalid()
    commands.push({ uid: objectId, operation: 'camera_create', args: [tuple(transform.position), tuple(transform.rotation)] })
  } else {
    for (const field of ['position', 'rotation'] as const) {
      const vector = transform[field]
      if (!vector) continue
      for (const [axis, value] of Object.entries(vector)) {
        commands.push({ uid: objectId, operation: 'camera', args: [field + '.' + axis, value] })
      }
    }
  }
  return { objectId, revision: await submitCameraEdits(shared, commands, base, signal) }
}

// Parse with the version-matched SDK. Existing objects require explicit typed
// object IDs. Never infer bindings from Studio selection or display names.
export async function cameraPipePlan(state: unknown, script: string, api: WorkbenchApi) {
  const resolve = resolver(state)
  const bindings = new Map<string, string>()
  const objects = new Map<string, string>()
  const commands: EditCommand[] = []
  const assetIds: string[] = []
  const stripIds: string[] = []
  const calls = parseScenePipe(script)
  const playback: Array<() => Promise<unknown>> = []
  const aliases = new Map<string, string>()
  for (const call of calls) {
    const { binding, target, text, args, options } = call
    // Playback is local to the session and never advances the shared revision.
    // Keep it separate from edit transactions so validation has no side effects.
    if (!binding && !target && !options.size && ['pause', 'play', 'seek', 'length'].includes(text)) {
      if (text === 'pause' || text === 'play') {
        if (args.length) return invalid()
        playback.push(() => api.sequence[text]())
      } else {
        const position = args[0]
        if (args.length !== 1 || typeof position !== 'number' || !Number.isFinite(position) || position < 0) return invalid()
        if (text === 'length') {
          if (!position) return invalid()
          commands.push({ uid: 'scene:sequence', operation: 'sequence_length', args: [position] })
        } else {
          if (position > (await api.sequence.getState()).length) return invalid()
          playback.push(() => api.sequence.seek({ position }))
        }
      }
      continue
    }
    if (text === 'require_context' && !binding && !target) {
      if (call !== calls[0] || args.length || !options.size) return invalid()
      const context = await api.context.inspect()
      if (context.busy) throw new CameraAgentError('CONTEXT_CHANGED')
      for (const [key, value] of options) {
        if (key !== 'mode' && key !== 'selectionCount' && key !== 'operator' && key !== 'region') return invalid()
        if (key === 'operator' ? typeof value !== 'string' || !context.operators.some(name => name === value) : context[key] !== value) {
          throw new CameraAgentError('CONTEXT_CHANGED')
        }
      }
      continue
    }
    if (!binding && !target && !options.size && ['meshJoin', 'meshSeparate', 'meshEdit', 'meshKnife'].includes(text)) {
      const first = args[0]
      const refs = text === 'meshJoin' || text === 'meshEdit' ? first : [first]
      if (!Array.isArray(refs) || !refs.length) return invalid()
      const entries = refs.map(ref => {
        if (!ref || typeof ref !== 'object' || !('ref' in ref)) return invalid()
        const uid = bindings.get(ref.ref)
        if (!uid || !objects.get(ref.ref)?.startsWith('model:')) return invalid()
        return { uid, key: ref.ref }
      })
      if (new Set(entries.map(e => e.uid)).size !== entries.length) return invalid()
      const uid = entries[0]!.uid
      if (text === 'meshJoin' && args.length === 1 && entries.length >= 2) {
        commands.push({ uid, operation: 'joinMeshes', args: [JSON.stringify(entries.slice(1).map(e => e.uid))] })
        for (const { key } of entries.slice(1)) {
          bindings.delete(key)
          objects.delete(key)
        }
      } else if (text === 'meshSeparate' && args.length === 1) {
        commands.push({ uid, operation: 'separateMesh', args: ['sources', crypto.randomUUID()] })
      } else if (text === 'meshEdit' && args.length === 2 && Array.isArray(args[1]) && args[1].length === entries.length) {
        const batches = args[1]
        entries.forEach((entry, i) => commands.push({ uid: entry.uid, operation: 'meshEdit', args: [batches[i]] }))
      } else if (text === 'meshKnife' && args.length === 2 && Array.isArray(args[1]) && args[1].length) {
        const used = new Set(readScene(state).items.get(uid)?.solid?.shape.effects?.map(e => e.id))
        let next = 1
        const ops = args[1].map(path => {
          if (!Array.isArray(path) || path.length < 2 || path.length > 512 ||
            !path.every(point => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite))) return invalid()
          while (used.has('op' + next)) next++
          return { op: 'append', modifier: { id: 'op' + next++, enabled: true, kind: 'meshEdit', op: 'knife', anchors: path.flat() } }
        })
        commands.push({ uid, operation: 'modeling', args: [JSON.stringify(ops)] })
      } else return invalid()
      continue
    }
    if (binding) {
      if (bindings.has(binding) || target) return invalid()
      if (text === 'object' && args.length === 1 && typeof args[0] === 'string' && !options.size) {
        bindings.set(binding, resolve(args[0]))
        objects.set(binding, args[0])
        continue
      }
      if (text === 'camera' && !options.size && !args.length) {
        const uid = 'camera:Shot Camera ' + crypto.randomUUID()
        bindings.set(binding, uid)
        objects.set(binding, uid)
        commands.push({ uid, operation: 'camera_create', args: [[0, 0, 0], [0, 0, 0]] })
        continue
      }
      const uid = crypto.randomUUID()
      const labels = calls.filter(c => c.text === 'name' && c.target === binding)
      if (labels.length > 1 || (labels.length && options.has('name'))) return invalid()
      const name = options.get('name') ?? labels[0]?.args[0] ?? binding
      if (labels.length && typeof name === 'string') aliases.set(binding, name)
      if (typeof name !== 'string' || [...options.keys()].some(key => key !== 'name')) return invalid()
      if ((text === 'solid' && args.length === 1 && typeof args[0] === 'string') ||
          (text === 'wall' && args.length === 3 && args.every(value => typeof value === 'number' && value > 0))) {
        const code = text === 'solid' ? String(args[0]).trim() + '\n' : undefined
        const box = code?.match(/^result\s*=\s*box\(\s*([0-9.eE+-]+)\s*,\s*([0-9.eE+-]+)\s*,\s*([0-9.eE+-]+)\s*\)\s*$/)
        const [width, height, depth] = box ? box.slice(1).map(Number) : code ? [1, 1, 1] : args
        const profile = JSON.stringify({ size: { width, height, depth } })
        commands.push({ uid, operation: 'mesh', args: [], options: { name, profile } })
        if (code && !box) commands.push({ uid, operation: 'modeling', args: [JSON.stringify([{
          op: 'append', modifier: { id: 'op1', kind: 'recipe', enabled: true, code },
        }])] })
      } else if (text === 'mesh' && !args.length) {
        commands.push({ uid, operation: 'mesh', args: [], options: { name } })
      } else if ((text === 'model' || text === 'primitive') && args.length === 1 && typeof args[0] === 'string') {
        if (text === 'model') assetIds.push(args[0])
        commands.push({ uid, operation: text === 'model' ? 'place_model' : 'place_primitive', args: [args[0], [0, 0, 0]], options: { name } })
      } else return invalid()
      bindings.set(binding, uid)
      objects.set(binding, 'model:' + name)
      continue
    }
    const uid = target && bindings.get(target)
    if (!uid || !target) return invalid()
    if (text === 'name') {
      if (options.size || args.length !== 1 || aliases.get(target) !== args[0]) return invalid()
      continue
    }
    if (text === 'fov' && objects.get(target)?.startsWith('camera:') && !options.size && args.length === 1) {
      commands.push({ uid, operation: 'camera', args: ['fov', args[0]] })
      continue
    }
    if (text === 'animate' && typeof args[0] === 'string' && args.length === 1) {
      const asset = await api.assets.get({ assetId: args[0] })
      if (asset.kind !== 'animation' || !asset.duration) return invalid()
      const trackId = crypto.randomUUID()
      const stripId = crypto.randomUUID()
      const start = options.get('start') ?? 0
      const repeat = options.get('repeat') ?? 1
      if (typeof start !== 'number') return invalid()
      const track: Record<string, unknown> = {}
      const strip: Record<string, unknown> = {}
      for (const [key, value] of options) {
        if (key === 'start' || key === 'repeat') continue
        if (key === 'layer') track.mode = value
        else if (['weight', 'solo', 'mute'].includes(key)) track[key] = value
        else strip[key] = value
      }
      commands.push({ uid, operation: 'add_bone_track', args: [trackId] },
        { uid, operation: 'insert_strip', args: [trackId, stripId, asset.id, start * 1000, asset.duration * 1000, repeat] })
      if (Object.keys(track).length) commands.push({ uid, operation: 'blend_track', args: [trackId], options: track })
      if (Object.keys(strip).length) commands.push({ uid, operation: 'blend_strip', args: [stripId], options: strip })
      stripIds.push(stripId)
      assetIds.push(asset.id)
      continue
    }
    if (text === 'pose' && typeof args[0] === 'string' && args.length === 1 && !options.size) {
      const asset = await api.assets.get({ assetId: args[0] })
      if (asset.kind !== 'pose') return invalid()
      const registered = readScene(state).items.get(uid)?.entry.poseRigId
      if (registered && registered !== asset.rig) return invalid()
      commands.push({ uid, operation: 'pose_preset', args: [JSON.stringify(asset.bones)], ...(registered && { options: { replace: true } }) })
      assetIds.push(asset.id)
      continue
    }
    if (!Object.hasOwn(sharedCapabilities, text)) return invalid()
    if (objects.get(target)?.startsWith('camera:') && (text === 'position' || text === 'rotate')) {
      if (args.length !== 3 || options.size) return invalid()
      args.forEach((value, i) => {
        if (typeof value !== 'number') return invalid()
        commands.push({ uid, operation: 'camera', args: [
          (text === 'rotate' ? 'rotation.' : 'position.') + 'xyz'[i], text === 'rotate' ? value * Math.PI / 180 : value,
        ] })
      })
    } else {
      commands.push({ uid, operation: text as EditCommand['operation'], args, options: Object.fromEntries(options) })
    }
  }
  if (!!commands.length === !!playback.length) return invalid()
  return { commands, playback, steps: calls.length, stripIds, objects: Object.fromEntries(objects), assetIds }
}

export async function editSharedStage(shared: SharedCameraScene, command: Edit, signal: AbortSignal, api: WorkbenchApi, dramaId: string) {
  const { operation: op, expectedRevision: base } = command
  const { state } = sharedCameraSnapshot(shared, base)
  const resolve = resolver(state)
  const commands: EditCommand[] = []
  const add = (uid: string, operation: EditCommand['operation'], args: unknown[], options?: Record<string, unknown>) =>
    commands.push({ uid, operation, args, ...(options && { options: Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)) }) })
  let result: unknown = op
  switch (op.type) {
    case 'createMesh':
    case 'editMeshes':
    case 'editTopology':
    case 'editModifiers':
    case 'bakeModel':
    case 'transformGroup': {
      const { editSharedModeling } = await import('./sharedAgentModeling.js')
      return editSharedModeling(shared, command, signal, api)
    }
    case 'placeModel':
    case 'placePrimitive': {
      const uid = crypto.randomUUID()
      const name = op.name ?? (op.type === 'placeModel' ? 'Model' : op.kind) + ' ' + uid
      if (op.type === 'placeModel') add(uid, 'place_model', [op.assetId, tuple(op.position)], { name })
      else add(uid, 'place_primitive', [op.kind, tuple(op.position)], { name })
      result = { ...op, objectId: 'model:' + name }
      break
    }
    case 'transformModel': commands.push(...patchCommands(resolve(op.objectId), op.transform)); break
    case 'renameObject': add(resolve(op.objectId), 'display_name', [op.name]); break
    case 'deleteObject': {
      const id = op.objectId
      add(resolve(id), id.startsWith('camera:') ? 'camera_delete' : id.startsWith('path:') ? 'path_delete'
        : id.startsWith('anchor:') ? 'anchor_delete' : 'delete', [])
      break
    }
    case 'createGroup': {
      const groupId = crypto.randomUUID()
      add('collection:' + groupId, 'collection', ['create', op.name, op.objectIds.map(resolve)])
      result = { ...op, groupId }
      break
    }
    case 'updateGroup':
      if (op.name) add('collection:' + op.groupId, 'collection', ['rename', op.name])
      if (op.objectIds) add('collection:' + op.groupId, 'collection', ['replace', op.objectIds.map(resolve)])
      break
    case 'deleteGroup': add('collection:' + op.groupId, 'collection', ['delete']); break
    case 'extendTimeline': add('scene:sequence', 'sequence_length', [op.durationSeconds]); break
    case 'createPath':
    case 'createCustomPath':
    case 'bindCameraPath':
    case 'unbindCameraPath':
    case 'bindPath':
    case 'insertPathClip':
    case 'updatePathClip':
    case 'removePathClip': {
      const api = resources(shared, signal)
      const { type, ...props } = op
      const args = { ...props, expectedRevision: base }
      const response = await (() => {
        switch (type) {
          case 'createPath': return api.paths.createPreset({ preset: op.preset, at: op.center, expectedRevision: base })
          case 'createCustomPath': return api.paths.create(args)
          case 'bindCameraPath': return api.cameras.bindPath(args)
          case 'unbindCameraPath': return api.cameras.unbindPath(args)
          case 'bindPath': return api.characterPaths.bind(args)
          case 'insertPathClip': return api.characterPathClips.insert(args)
          case 'updatePathClip': return api.characterPathClips.update(args)
          case 'removePathClip': return api.characterPathClips.remove(args)
        }
      })()
      return parseCameraAgentResult({
        type: command.type, sceneId: command.sceneId, revision: response.revision,
        operation: { ...op, ...('pathId' in response && { pathId: response.pathId }), ...('clipId' in response && { clipId: response.clipId }) },
      }, command)
    }
    case 'setCameraPathKeyframe': {
      const track = delegatedTrack(state, { objectId: op.objectId, propPath: ['pathProgress'] })
      const at = track.time(op.timeSeconds)
      const existing = track.frames.find(frame => frame.position === at)
      add(track.uid, track.kind, existing ? ['key', track.prop, existing.id, op.progress]
        : ['add_key', track.prop, crypto.randomUUID(), at, op.progress])
      break
    }
    case 'applyPose':
    case 'applyCustomPose': {
      const uid = resolve(op.objectId)
      const entry = readScene(state).items.get(uid)?.entry
      const bones = await characterPoseBones(api, op, entry?.poseRigId ?? entry?.skeletonId)
      if (op.timeSeconds === undefined) {
        add(uid, 'pose_preset', [JSON.stringify(bones)], entry?.poseRigId ? { replace: true } : {})
      } else {
        const track = delegatedTrack(state, { objectId: op.objectId, propPath: ['pose'] })
        const at = track.time(op.timeSeconds)
        const existing = track.frames.find(frame => frame.position === at)
        const value = JSON.stringify({ kind: 'custom', bones })
        add(uid, 'pose_key', existing ? ['key', 'pose', existing.id, value] : ['add_key', 'pose', crypto.randomUUID(), at, value])
      }
      break
    }
    case 'adjustPose': {
      const track = delegatedTrack(state, { objectId: op.objectId, propPath: ['pose'] })
      const at = track.time(op.timeSeconds, true)
      const existing = track.frames.find(frame => frame.position === at)
      const { isolatedPose } = await import('./isolatedStageRenderer.js')
      const solved = await isolatedPose(dramaId, command.sceneId, state, { ...op, timeSeconds: at }, signal)
      if (!('value' in solved)) return invalid()
      add(track.uid, 'pose_key', existing ? ['key', 'pose', existing.id, solved.value]
        : ['add_key', 'pose', crypto.randomUUID(), at, solved.value])
      break
    }
    case 'applyAnimation': {
      const uid = resolve(op.objectId)
      const asset = await api.assets.get({ assetId: op.assetId })
      if (asset.kind !== 'animation' || !asset.duration) return invalid()
      const trackId = crypto.randomUUID()
      const duration = Math.min(asset.duration, (await api.sequence.getState()).length)
      add(uid, 'add_bone_track', [trackId])
      add(uid, 'insert_strip', [trackId, crypto.randomUUID(), op.assetId, 0, duration * 1000, 1])
      break
    }
    case 'setActionCurve':
    case 'editActionKeys':
    case 'setActionKeyframe':
    case 'moveActionKeyframe':
    case 'deleteActionKeyframe': {
      const uid = resolve(op.objectId)
      const index = readScene(state)
      const action = sharedActionCommands(uid, index.items.get(uid)?.props.animationTracks, op, index.scene.sequence?.subUnitsPerUnit ?? 24)
      commands.push(...action.commands)
      result = { ...op, actionId: action.actionId }
      break
    }
    case 'updateAnimationClip': {
      const uid = resolve(op.objectId)
      const doc = animation(readScene(state).items.get(uid)?.props.animationTracks)
      const found = doc && findAnimationStrip(doc, op.clipId)
      if (!found) return invalid()
      add(uid, 'move_strip', [op.clipId, found.track.id], {
        start: op.startMs / 1000, source_in: op.sourceInMs / 1000, source_out: op.sourceOutMs / 1000, repeat: op.repeat,
      })
      break
    }
    case 'createAnimationTrack': {
      const trackId = crypto.randomUUID()
      add(resolve(op.objectId), 'add_bone_track', [trackId])
      result = { ...op, trackId }
      break
    }
    case 'removeAnimationTrack': {
      const uid = resolve(op.objectId)
      const doc = animation(readScene(state).items.get(uid)?.props.animationTracks)
      const track = doc?.tracks.find(t => t.id === op.trackId && t.kind !== 'object')
      if (!track) return invalid()
      // The authority automatically removes the track with its final strip.
      if (!track.strips.length) add(uid, 'remove_bone_track', [op.trackId])
      else for (const strip of track.strips) add(uid, 'remove_strip', [strip.id])
      break
    }
    case 'insertAnimationClip': {
      const clipId = crypto.randomUUID()
      const uid = resolve(op.objectId)
      add(uid, 'insert_strip', [op.trackId, clipId, op.assetId, op.startMs, op.sourceOutMs, op.repeat])
      if (op.sourceInMs) add(uid, 'move_strip', [clipId, op.trackId], { source_in: op.sourceInMs / 1000 })
      result = { ...op, clipId }
      break
    }
    case 'removeAnimationClip': add(resolve(op.objectId), 'remove_strip', [op.clipId]); break
    case 'moveAnimationClip': add(resolve(op.objectId), 'move_strip', [op.clipId, op.trackId]); break
    case 'setRootMotion': add(resolve(op.objectId), 'root_motion', [op.mode], {
      strip: op.clipId, settings: op.synchronization && JSON.stringify({ mode: op.mode, synchronization: op.synchronization }),
    }); break
    case 'setTrackBlend': add(resolve(op.objectId), 'blend_track', [op.trackId], {
      mode: op.blend, weight: op.influence, mute: op.mute, solo: op.solo,
    }); break
    case 'setClipBlend': add(resolve(op.objectId), 'blend_strip', [op.clipId], {
      mask: typeof op.mask === 'object' ? Object.entries(op.mask.weights) : op.mask, influence: op.influence,
      fade_in: op.blendInMs === undefined ? undefined : op.blendInMs / 1000,
      fade_out: op.blendOutMs === undefined ? undefined : op.blendOutMs / 1000, auto_crossfade: op.autoCrossfade,
    }); break
    case 'executePipe': {
      const { commands: edits, playback, ...plan } = await cameraPipePlan(state, op.script, api)
      commands.push(...edits)
      result = { type: op.type, ...plan, clipIds: [], jobIds: [] }
      if (playback.length) {
        for (const step of playback) {
          assertCameraAgentActive(signal)
          await step()
        }
        return parseCameraAgentResult({ type: command.type, sceneId: command.sceneId, revision: base, operation: result }, command)
      }
      break
    }
    // Selection and the playhead belong to the caller's local view.
    case 'seekTimeline':
    case 'selectModels':
      return invalid()
    default:
      // A new host operation must also have an explicit collaborative route.
      op satisfies never
      return invalid()
  }
  // Check the wire shape before accepting any irreversible SDK submission.
  const receipt = parseCameraAgentResult({ type: command.type, sceneId: command.sceneId, revision: base, operation: result }, command)
  const revision = await submitCameraEdits(shared, commands, base, signal).catch(error => { throw pipeError(error) })
  return { ...receipt, revision }
}
