import {
  bindEdit, maxTransactionEdits, patchCommands, sharedCapabilities, sharedModelingOperations,
  type EditCommand, type SharedResult,
} from '@dreamerbird/workbench/collaboration'
import { createRemoteStageSession, createRemoteStageTransport, type SharedClient } from '@dreamloom/stage-runtime'
import { delegatedResources } from '@camera-sdk/agent/delegatedResources.js'
import { delegatedTrack } from '@camera-sdk/agent/delegatedKeyframes.js'
import { determinePoseFrameMode } from '@camera-sdk/poseMode/poseFrame.js'
import { multiTopologyBatch } from '@camera-sdk/agent/commands/topology.js'
import { readScene } from '@camera-sdk/collaboration/domainScene.js'
import { geometryActions } from '@dreamloom/script-core/camera-agent'
import { resolver, snapshotCommands } from './sharedAgentSnapshots.js'
import { assetCommands } from './sharedAgentAssets.js'
export { resolver }
import { animation, editAnimation } from '@camera-sdk/collaboration/domainAnimation.js'
import { findAnimationStrip } from '@camera-sdk/animationStrips/model.js'
import { parseScenePipe } from '@camera-sdk/agent/pipe/parser.js'
import { getAutoKey, setAutoKey } from '@camera-sdk/animationTools/autoKeyState.js'
import { serializePathPoints } from '@camera-sdk/pathModel.js'
import { maxBatch } from '@camera-sdk/modeling/edits.js'
import { validFeatureQuery, type FeatureQuery } from '@camera-sdk/modeling/featureQuery.js'
import { validateStillExportArgs, validateVideoExportArgs } from '@camera-sdk/videoExport/previsTypes.js'
import { CameraAgentError, parseCameraAgentResult, type CameraAgentCommand } from '@dreamloom/script-core'
import { assertCameraAgentActive } from './desktopCamera.js'
import { characterPoseBones } from './cameraStagePose.js'
import { editStageResource } from './cameraStageResources.js'
import { pipeActionCommands, refineActionPlan, sharedActionCommands } from './sharedAgentActions.js'
import type { WorkbenchApi } from '@dreamerbird/workbench'
import { pipeError } from './pipeError.js'
import { beginAgentCollaborationActivity, endAgentCollaborationActivity, setAgentCollaborationLease } from './agentCollaborationActivity.js'

export type SharedCameraScene = { client: SharedClient; sceneUrl: string }
type Edit = Extract<CameraAgentCommand, { type: 'editStage' }>
type Vector = { x: number; y: number; z: number }
export type SharedMotionHost = {
  contact(uid: string, options: Record<string, unknown>): Promise<{
    contacts: Array<Record<string, unknown>>
  }>
  bake(uid: string, options: { fps?: number }): Promise<{
    data: Record<string, unknown>
    payload: string
  }>
  align(uid: string, options: {
    fromStripId: string
    toStripId: string
    blendMs?: number
    phaseWindowMs?: number
  }): Promise<{ data: Record<string, unknown>; args: unknown[] }>
}
const tuple = ({ x, y, z }: Vector) => [x, y, z]
const invalid = (): never => { throw new CameraAgentError('INVALID_STAGE_EDIT') }
const conflict = (): never => { throw new CameraAgentError('REVISION_CONFLICT') }
const unavailable = (): never => { throw new CameraAgentError('EDITOR_UNAVAILABLE') }
const rejectPipe = (message: string): never => {
  throw new CameraAgentError('COMMAND_FAILED', {
    code: 'INVALID_ARGUMENT', message: 'Pipe 1:1 ' + message,
  })
}

function checked(result: SharedResult) {
  if (result.ok) return result
  if (result.code === 'CONFLICT') conflict()
  if (result.code === 'INVALID' || result.code === 'BOUNDARY') invalid()
  if (result.code === 'LOCKED') throw new CameraAgentError('CONTEXT_CHANGED')
  return unavailable()
}

function motionErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function defaultMotionHost(state: unknown): SharedMotionHost {
  const index = readScene(state)
  const keyFor = (uid: string): string => {
    const key = index.items.get(uid)?.key
    if (!key) return rejectPipe('运动采样需要模型已保存到当前场景')
    return key
  }
  return {
    async contact(uid, options) {
      const { contact } = await import('@camera-sdk/animationTools/contact.js')
      try {
        const result = contact(keyFor(uid), options, true)
        if (!result || !Array.isArray(result.contacts)) return rejectPipe('ik_contact 未生成可提交的接触约束')
        return { contacts: result.contacts as Array<Record<string, unknown>> }
      } catch (error) {
        return rejectPipe('ik_contact 执行失败：' + motionErrorMessage(error))
      }
    },
    async bake(uid, options) {
      const { findPlacementObject } = await import('@camera-sdk/PlacementManager.js')
      const { bakeObject } = await import('@camera-sdk/animationTools/bake.js')
      const object = findPlacementObject(keyFor(uid))
      if (!object) return rejectPipe('bake_motion 需要模型已挂载到当前工作台')
      let payload = ''
      try {
        const data = bakeObject(object as never, options.fps ?? index.scene?.sequence?.subUnitsPerUnit ?? 30, (value: string) => { payload = value })
        if (!payload) return rejectPipe('bake_motion 未生成可提交的烘焙数据')
        return { data: { ...data }, payload }
      } catch (error) {
        return rejectPipe('bake_motion 执行失败：' + motionErrorMessage(error))
      }
    },
    async align(uid, options) {
      const { findPlacementObject } = await import('@camera-sdk/PlacementManager.js')
      const { alignObject } = await import('@camera-sdk/animationTools/align.js')
      const object = findPlacementObject(keyFor(uid))
      if (!object) return rejectPipe('match_motion 需要模型已挂载到当前工作台')
      try {
        const plan = alignObject(object as never, options, true)
        const { x, y, z, yaw } = plan.offset
        return {
          data: { ...plan },
          args: [plan.fromStripId, plan.toStripId, plan.blendMs, plan.phaseMs, [x, y, z, yaw]],
        }
      } catch (error) {
        return rejectPipe('match_motion 执行失败：' + motionErrorMessage(error))
      }
    },
  }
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
  shared: SharedCameraScene, commands: EditCommand[], base: number, signal: AbortSignal, validateOnly = false, confirmedSceneId?: string,
) {
  const { client, sceneUrl } = shared
  const observed = sharedCameraSnapshot(shared, base)
  const { incarnation } = observed
  assertCameraAgentActive(signal)
  if (!client.view().status?.canEdit || !commands.length || commands.length > maxTransactionEdits) return unavailable()
  const edits = commands.map(command => bindEdit(command.uid, command))
  const { scope } = checked(await client.preflight(edits, base))
  assertCameraAgentActive(signal)
  if (!scope) return unavailable()
  if (validateOnly) return
  const response = await fetch(sceneUrl + '/delegations', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({
      ...(confirmedSceneId && { confirmation: { sceneId: confirmedSceneId, base, target: commands[0]!.uid } }),
      operations: [...new Set(commands.map(c => c.operation))],
      resources: scope.exclusive ? ['*'] : [...new Set([...scope.reads, ...scope.writes])],
      maxEdits: edits.length, ttlMs: 30_000, history: 'issuer',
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
  const token = grant.sessionId
  let stopLease = () => {}
  beginAgentCollaborationActivity(observed.scene, token, commands.map(command => command.uid))
  try {
    stopLease = delegated.client.subscribe(() => {
      setAgentCollaborationLease(observed.scene, token, delegated.client.view().lease?.targets ?? [])
    })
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
    stopLease()
    endAgentCollaborationActivity(token)
    // Leave invalidates the binding server-side. Explicitly revoke if leave failed.
    const left = await delegated.close().catch(() => undefined)
    if (!left?.ok) await fetch(sceneUrl + '/delegations/' + encodeURIComponent(grant.sessionId), {
      method: 'DELETE', signal: AbortSignal.timeout(5000),
    }).catch(() => {})
  }
}

export async function submitCameraEdits(
  shared: SharedCameraScene, commands: EditCommand[], base: number, signal: AbortSignal, validateOnly = false, confirmedSceneId?: string,
) {
  const receipt = await submitReceipt(shared, commands, base, signal, validateOnly, confirmedSceneId)
  return receipt?.revision ?? base
}

export function availableGeometryActions(state: unknown, objectId: string) {
  const item = [...readScene(state).items.values()].find(item => 'model:' + item.key === objectId)
  return geometryActions.filter(action => item?.operations.includes(action))
}

export function sharedMaterialSlots(state: unknown, uid: string) {
  const item = readScene(state).items.get(uid)
  if (!item) return invalid()
  return item.solid ? ['body_tbs0x9'] : item.entry.materialSlots ?? []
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
export async function cameraPipePlan(state: unknown, script: string, api: WorkbenchApi, motionHost?: SharedMotionHost) {
  const resolve = resolver(state)
  const index = readScene(state)
  const bindings = new Map<string, string>()
  const objects = new Map<string, string>()
  const commands: EditCommand[] = []
  const assetIds: string[] = []
  const stripIds: string[] = []
  const clipIds: string[] = []
  const dirtyModels = new Set<string>()
  const features: Record<string, unknown>[] = []
  type FeatureRead = {
    target: string
    objectId: `model:${string}`
    query: FeatureQuery
    offset?: number
    limit?: number
  }
  const featureReads: FeatureRead[] = []
  const featureRequests: FeatureRead[] = []
  let contextInspection: Awaited<ReturnType<WorkbenchApi['context']['inspect']>> | undefined
  let precondition: (() => Promise<void>) | undefined
  let plannedLength = index.scene?.sequence?.length
  let plannedPosition: number | undefined
  const animatedStrips = new Map<string, { stripId: string; startMs: number; endMs: number }>()
  const animationShadow = new Map<string, string>()
  const pipeKeys = new Map<string, Array<{
    at: number
    id: string
    handles: [number, number, number, number]
    type: 'bezier' | 'hold'
  }>>()
  const calls = parseScenePipe(script)
  const playback: Array<() => Promise<unknown>> = []
  const aliases = new Map<string, string>()
  const finiteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
  const pipeSeconds = (value: unknown) => {
    if (!finiteNumber(value) || value < 0 || value > Number.MAX_SAFE_INTEGER / 1000) return invalid()
    return value * 1000
  }
  const vec3 = (value: unknown) =>
    Array.isArray(value) && value.length === 3 && value.every(finiteNumber)
      ? value as [number, number, number]
      : undefined
  const vec4 = (value: unknown) =>
    Array.isArray(value) && value.length === 4 && value.every(finiteNumber) &&
      Math.hypot(...(value as number[])) > 1e-10
      ? value as [number, number, number, number]
      : undefined
  const nonEmptyString = (value: unknown): value is string =>
    typeof value === 'string' && value.trim() === value && value.length > 0 &&
    value.length <= 256 && !/[\u0000-\u001f]/u.test(value) &&
    !(value in Object.prototype) && value !== 'prototype'
  const motion: Array<{ tool: string; data: Record<string, unknown> }> = []
  const pendingPoses = (uid: string) => {
    const raw = index.items.get(uid)?.props.poseAdjustments
    if (typeof raw !== 'string' || !raw) return []
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { return [] }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []
    return Object.entries(parsed as Record<string, unknown>)
      .filter(([key, value]) => finiteNumber(Number(key)) && Number(key) >= 0 && typeof value === 'string')
      .map(([key, value]) => ({ position: Number(key), json: value as string }))
      .sort((left, right) => left.position - right.position)
  }
  const contacts = (uid: string) => {
    const raw = index.items.get(uid)?.props.animationContacts
    if (typeof raw !== 'string' || !raw) return []
    try {
      const rows: unknown = JSON.parse(raw)
      return Array.isArray(rows) ? rows as Array<Record<string, unknown>> : undefined
    } catch { return undefined }
  }
  const currentSeconds = async () => {
    if (plannedPosition !== undefined) return plannedPosition
    try {
      const state = await api.sequence?.getState?.()
      if (state && finiteNumber(state.position) && state.position >= 0) return state.position
    } catch
      { /* Local playback state is optional while planning against the authority. */ }
    const sequence = index.scene?.sequence as Record<string, unknown> | undefined
    const position = sequence?.position
    return finiteNumber(position) && position >= 0 ? position : 0
  }
  const trackFrames = (objectId: string, propPath: string[]) => {
    try { return delegatedTrack(state, { objectId, propPath }).frames }
    catch { return [] }
  }
  const bezier = (x1: number, y1: number, x2: number, y2: number, time: number) => {
    const sample = (t: number, a: number, b: number) =>
      ((1 - 3 * b + 3 * a) * t + (3 * b - 6 * a)) * t * t + 3 * a * t
    let low = 0, high = 1
    for (let i = 0; i < 32; i++) {
      const mid = (low + high) / 2
      if (sample(mid, x1, x2) < time) low = mid
      else high = mid
    }
    return sample((low + high) / 2, y1, y2)
  }
  const sampleAxis = (
    frames: Array<{ position: number; value: unknown; handles: number[]; type: 'hold' | 'bezier'; connectedRight: boolean }>,
    fallback: number,
    seconds: number,
  ) => {
    if (!frames.length) return fallback
    const first = frames[0]!, last = frames[frames.length - 1]!
    if (seconds <= first.position) return Number(first.value)
    if (seconds >= last.position) return Number(last.value)
    let low = 0, high = frames.length - 1
    while (high - low > 1) {
      const mid = (low + high) >>> 1
      if (frames[mid]!.position <= seconds) low = mid
      else high = mid
    }
    const left = frames[low]!, right = frames[high]!
    if (!left.connectedRight || left.type === 'hold' || seconds === left.position) return Number(left.value)
    const ratio = (seconds - left.position) / (right.position - left.position)
    const curved = left.type === 'bezier'
      ? bezier(left.handles[2]!, left.handles[3]!, right.handles[0]!, right.handles[1]!, ratio)
      : ratio
    return Number(left.value) + (Number(right.value) - Number(left.value)) * curved
  }
  const trajectoryData = async (
    objectId: string, uid: string,
    edit?: { position: number; values: Partial<Record<'x' | 'y' | 'z', number>> },
  ) => {
    const at = await currentSeconds()
    const props = index.items.get(uid)?.props
    const position = props?.position && typeof props.position === 'object' ? props.position as Record<string, unknown> : {}
    const curves = (['x', 'y', 'z'] as const).map(axis => {
      const raw = trackFrames(objectId, ['position', axis])
      const override = edit?.values[axis]
      const frames = raw.map(frame =>
        override !== undefined && edit && frame.position === edit.position
          ? { ...frame, value: override }
          : frame)
      const fallback = frames.length ? 0 : Number(position[axis] ?? 0)
      return { axis, frames, fallback: Number.isFinite(fallback) ? fallback : 0 }
    })
    const times = new Set<number>()
    for (const curve of curves)
      for (const frame of curve.frames) times.add(frame.position)
    const ordered = [...times].sort((left, right) => left - right)
    const valueAt = (seconds: number) => Object.fromEntries(curves.map(curve =>
      [curve.axis, sampleAxis(curve.frames, curve.fallback, seconds)])) as Record<'x' | 'y' | 'z', number>
    const keys = ordered.map(seconds => ({
      position: seconds,
      value: valueAt(seconds),
      axes: curves.filter(curve => curve.frames.some(frame => frame.position === seconds)).map(curve => curve.axis),
      ...(curves.some(curve => curve.frames.some((frame, index) => {
        const next = curve.frames[index + 1]
        return next && next.position === seconds &&
          (!frame.connectedRight || frame.type === 'hold') && Number(frame.value) !== Number(next.value)
      })) ? { jump: true } : {}),
    }))
    const samples: Array<Record<string, unknown>> = []
    const steps = Math.min(24, Math.max(1, Math.floor(2048 / Math.max(1, ordered.length))))
    keys.forEach((key, index) => {
      const previous = keys[index - 1]
      if (previous) {
        for (let step = 1; step < steps; step++) {
          const seconds = previous.position + ((key.position - previous.position) * step) / steps
          samples.push({ position: seconds, value: valueAt(seconds) })
        }
      }
      samples.push({ position: key.position, value: key.value, ...(key.jump ? { jump: true } : {}) })
    })
    return { visible: false, at, keys, samples }
  }
  const asset = async (id: string, kind: 'animation' | 'pose' | 'model') => {
    let entry
    try {
      entry = await api.assets.get({ assetId: id })
    } catch {
      const entries = await api.assets.list({ kind })
      const matches = entries.filter(item => item.id === id || item.name === id)
      if (matches.length !== 1) return invalid()
      entry = matches[0]!
    }
    if (!entry || entry.kind !== kind) return invalid()
    return entry
  }
  for (const call of calls) {
    const { binding, target, text, args, options } = call
    if (!binding && !target && !options.size && calls.length === 1 && text === 'inspect_context') {
      if (args.length) return invalid()
      contextInspection = await api.context.inspect()
      playback.push(async () => {
        contextInspection = await api.context.inspect()
      })
      continue
    }
    if (!binding && !target && ['still', 'video'].includes(text)) {
      if (call !== calls[calls.length - 1]) return invalid()
      if (args.length) return invalid()
      const allowed = ['width', 'height', ...(text === 'still' ? ['at'] : ['fps', 'start', 'end'])]
      if ([...options.keys()].some(key => !allowed.includes(key))) return invalid()
      const output = options.has('width') || options.has('height')
        ? { width: options.get('width'), height: options.get('height') }
        : undefined
      try {
        if (text === 'still') {
          const input = validateStillExportArgs({
            output,
            timeMs: options.has('at') ? pipeSeconds(options.get('at')) : undefined,
          })
          playback.push(async () => (await api.exports.captureStill(input)).jobId)
        } else {
          const range = options.has('start') || options.has('end')
            ? {
                startMs: pipeSeconds(options.get('start') ?? 0),
                endMs: options.has('end') ? pipeSeconds(options.get('end')) : undefined,
              }
            : undefined
          const input = validateVideoExportArgs({
            output,
            range,
            fps: options.get('fps') ?? 30,
          })
          playback.push(async () => (await api.exports.startVideo(input)).jobId)
        }
      } catch {
        return invalid()
      }
      continue
    }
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
          plannedLength = position
        } else {
          if (plannedLength !== undefined && position > plannedLength) return invalid()
          plannedPosition = position
          playback.push(() => api.sequence.seek({ position }))
        }
      }
      continue
    }
    if (text === 'require_context' && !binding && !target) {
      if (call !== calls[0] || args.length || !options.size) return invalid()
      const expected: Record<string, unknown> = {}
      for (const [key, value] of options) {
        if (key !== 'mode' && key !== 'selectionCount' && key !== 'operator' && key !== 'region') return invalid()
        if (key === 'selectionCount') {
          if (!finiteNumber(value) || !Number.isSafeInteger(value) || value < 0) return invalid()
        } else if (typeof value !== 'string') return invalid()
        expected[key] = value
      }
      const verify = async () => {
        const current = await api.context.inspect()
        if (current.busy) throw new CameraAgentError('CONTEXT_CHANGED')
        for (const [key, value] of Object.entries(expected)) {
          if (key === 'operator' ? !current.operators.some(name => name === value) : current[key as 'mode' | 'region' | 'selectionCount'] !== value) {
            throw new CameraAgentError('CONTEXT_CHANGED')
          }
        }
      }
      await verify()
      precondition = verify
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
      if ((text === 'meshJoin' || text === 'meshEdit') &&
        (entries.length < 2 || entries.length > maxBatch)) return invalid()
      const uid = entries[0]!.uid
      if (text === 'meshJoin' && args.length === 1 && entries.length >= 2) {
        commands.push({ uid, operation: 'joinMeshes', args: [JSON.stringify(entries.slice(1).map(e => e.uid))] })
        dirtyModels.add(uid)
        for (const { key } of entries.slice(1)) {
          bindings.delete(key)
          objects.delete(key)
        }
      } else if (text === 'meshSeparate' && args.length === 1) {
        commands.push({ uid, operation: 'separateMesh', args: ['sources', crypto.randomUUID()] })
        dirtyModels.add(uid)
      } else if (text === 'meshEdit' && args.length === 2 && Array.isArray(args[1]) && args[1].length === entries.length) {
        const batches = args[1]
        if (!batches.every(batch => typeof batch === 'string')) return invalid()
        for (const batch of batches) {
          try { multiTopologyBatch(JSON.parse(batch)) } catch { return invalid() }
        }
        entries.forEach((entry, i) => {
          const generation = readScene(state).items.get(entry.uid)?.solid?.shape.editable?.generation
          commands.push({
            uid: entry.uid,
            operation: 'meshEdit',
            args: [batches[i]],
            ...(Number.isSafeInteger(generation) ? { options: { generation } } : {}),
          })
          dirtyModels.add(entry.uid)
        })
      } else if (text === 'meshKnife' && args.length === 2 && Array.isArray(args[1]) &&
        args[1].length > 0 && args[1].length <= maxBatch) {
        const used = new Set(readScene(state).items.get(uid)?.solid?.shape.effects?.map(e => e.id))
        let next = 1
        const ops = args[1].map(path => {
          if (!Array.isArray(path) || path.length < 2 || path.length > 512 ||
            !path.every(point => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite))) return invalid()
          while (used.has('op' + next)) next++
          return { op: 'append', modifier: { id: 'op' + next++, enabled: true, kind: 'meshEdit', op: 'knife', anchors: path.flat() } }
        })
        commands.push({ uid, operation: 'modeling', args: [JSON.stringify(ops)] })
        dirtyModels.add(uid)
      } else return invalid()
      continue
    }
    if (binding) {
      if (bindings.has(binding) || target) return invalid()
      if (text === 'duplicate') {
        const [source, name] = args
        if (!source || typeof source !== 'object' || !('ref' in source) ||
            args.length !== 2 || options.size || typeof name !== 'string' ||
            !objects.get(source.ref)?.startsWith('model:')) return invalid()
        const sourceUid = bindings.get(source.ref)
        if (!sourceUid) return invalid()
        const uid = crypto.randomUUID()
        commands.push({ uid: sourceUid, operation: 'duplicate', args: [uid, name] })
        bindings.set(binding, uid)
        objects.set(binding, 'model:' + name)
        continue
      }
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
      if (text === 'path') {
        const labels = calls.filter(c => c.text === 'name' && c.target === binding)
        if (args.length !== 1 || options.size || labels.length || !Array.isArray(args[0])) return invalid()
        if (args[0].length < 2 || args[0].length > 256) return invalid()
        const points = args[0].map((point, i) => {
          const value = vec3(point)
          if (!value) return invalid()
          return { key: 'P' + (i + 1), position: { x: value[0]!, y: value[1]!, z: value[2]! } }
        })
        const uid = 'path:' + binding
        commands.push({
          uid,
          operation: 'path_create',
          args: [crypto.randomUUID(), serializePathPoints(points)],
        })
        bindings.set(binding, uid)
        objects.set(binding, uid)
        continue
      }
      const uid = crypto.randomUUID()
      const labels = calls.filter(c => c.text === 'name' && c.target === binding)
      if (labels.length > 1 || (labels.length && options.has('name'))) return invalid()
      const name = options.get('name') ?? labels[0]?.args[0] ?? binding
      if (labels.length && typeof name === 'string') aliases.set(binding, name)
      if (typeof name !== 'string' || [...options.keys()].some(key => key !== 'name')) return invalid()
      if ((text === 'solid' && args.length === 1 && typeof args[0] === 'string' && !!args[0].trim()) ||
          (text === 'wall' && args.length === 3 && args.every(value => finiteNumber(value) && value > 0))) {
        const code = text === 'solid' ? String(args[0]) : undefined
        const box = code?.trim().match(/^result\s*=\s*box\(\s*([0-9.eE+-]+)\s*,\s*([0-9.eE+-]+)\s*,\s*([0-9.eE+-]+)\s*\)\s*$/)
        const [width, height, depth] = box ? box.slice(1).map(Number) : code ? [1, 1, 1] : args
        const profile = JSON.stringify({ size: { width, height, depth } })
        commands.push({ uid, operation: 'mesh', args: [], options: { name, profile } })
        if (code) commands.push({ uid, operation: 'modeling', args: [JSON.stringify([{
          op: 'append', modifier: { id: 'op1', kind: 'recipe', enabled: true, code },
        }])] })
        dirtyModels.add(uid)
      } else if (text === 'mesh' && !args.length) {
        commands.push({ uid, operation: 'mesh', args: [], options: { name } })
      } else if ((text === 'model' || text === 'primitive') && args.length === 1 && typeof args[0] === 'string') {
        if (text === 'model') {
          const entry = await asset(args[0], 'model')
          if (entry.kind !== 'model') return invalid()
          assetIds.push(entry.id)
          commands.push({ uid, operation: 'place_model', args: [entry.id, [0, 0, 0]], options: { name } })
        } else {
          commands.push({ uid, operation: 'place_primitive', args: [args[0], [0, 0, 0]], options: { name } })
        }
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
    const targetKind = objects.get(target) ?? ''
    if (targetKind.startsWith('property:')) {
      if (text !== 'property' || options.size || !args.length) return invalid()
      commands.push({ uid, operation: 'property', args })
      continue
    }
    if (text === 'parent') {
      const parent = args[0]
      if (!targetKind.startsWith('model:') || args.length !== 1 || options.size) return invalid()
      const parentUid = parent === '' ? '' : parent && typeof parent === 'object' && 'ref' in parent &&
        objects.get(parent.ref)?.startsWith('model:') ? bindings.get(parent.ref) : undefined
      if (parentUid === undefined || parentUid === uid) return invalid()
      commands.push({ uid, operation: 'parent', args: [parentUid] })
      continue
    }
    if (text === 'texture') {
      if (!targetKind.startsWith('model:') || args.length !== 2 || !args.every(value => typeof value === 'string') ||
          [...options.keys()].some(key => key !== 'slot' && key !== 'inherit')) return invalid()
      const opts = Object.fromEntries(options)
      if (typeof opts.slot === 'number') {
        if (opts.slot === 0) delete opts.slot
        else {
          const slot = index.items.get(uid)?.entry.materialSlots?.[opts.slot]
          if (typeof slot !== 'string') return invalid()
          opts.slot = slot
        }
      }
      commands.push({ uid, operation: 'texture', args, options: opts })
      continue
    }
    if (text === 'fov') {
      const value = args[0]
      if (!targetKind.startsWith('camera:') || options.size || args.length !== 1 ||
        !finiteNumber(value) || value < 1 || value > 179) return invalid()
      commands.push({ uid, operation: 'camera', args: ['fov', value] })
      continue
    }
    if (text === 'active') {
      if (!targetKind.startsWith('camera:') || options.size || args.length) return invalid()
      playback.push(async () => {
        await api.cameras.setActive({ objectId: uid as `camera:${string}` })
        await api.view.setShotView({ on: true })
      })
      continue
    }
    if (text === 'position' || text === 'rotate' || text === 'scale') {
      const values = args.length === 3 && args.every(finiteNumber)
        ? args as [number, number, number]
        : invalid()
      if (options.size || (text === 'scale' && values.some(value => value <= 0))) return invalid()
      if (targetKind.startsWith('camera:')) {
        if (text === 'scale') return invalid()
        values.forEach((value, i) => {
          commands.push({ uid, operation: 'camera', args: [
            (text === 'rotate' ? 'rotation.' : 'position.') + 'xyz'[i],
            text === 'rotate' ? value * Math.PI / 180 : value,
          ] })
        })
      } else if (targetKind.startsWith('path:')) {
        values.forEach((value, i) => {
          commands.push({ uid, operation: 'path', args: [
            (text === 'rotate' ? 'rotation.' : text + '.') + 'xyz'[i],
            text === 'rotate' ? value * Math.PI / 180 : value,
          ] })
        })
      } else if (targetKind.startsWith('anchor:')) {
        if (text !== 'position') return invalid()
        values.forEach((value, i) => {
          commands.push({ uid, operation: 'anchor', args: ['position.' + 'xyz'[i], value] })
        })
      } else {
        commands.push({ uid, operation: text as EditCommand['operation'], args: values })
      }
      continue
    }
    if (text === 'material') {
      const color = args[0]
      if (!targetKind.startsWith('model:') || args.length !== 1 ||
        typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color)) return invalid()
      const allowed = ['slot', 'metalness', 'roughness', 'opacity', 'transmission', 'ior']
      if ([...options.keys()].some(key => !allowed.includes(key))) return invalid()
      const opts: Record<string, unknown> = {}
      if (options.has('slot')) {
        const slot = options.get('slot')
        if (!finiteNumber(slot) || !Number.isSafeInteger(slot) || slot < 0) return invalid()
        if (slot === 0) opts.slot = 0
        else {
          const name = index.items.get(uid)?.entry.materialSlots?.[slot]
          if (typeof name !== 'string') return invalid()
          opts.slot = name
        }
      }
      for (const field of ['metalness', 'roughness', 'opacity', 'transmission', 'ior']) {
        if (!options.has(field)) continue
        const value = options.get(field)
        if (!finiteNumber(value)) return invalid()
        const [min, max] = field === 'ior' ? [1, 2.333] : [0, 1]
        if (value < min || value > max) return invalid()
        opts[field] = value
      }
      commands.push({ uid, operation: 'material', args: [color], options: opts })
      continue
    }
    if (text === 'animate') {
      const assetId = args[0]
      if (!targetKind.startsWith('model:') || typeof assetId !== 'string' || args.length !== 1) return invalid()
      const allowed = new Set(['repeat', 'start', 'layer', 'weight', 'solo', 'mute', 'influence', 'fade_in', 'fade_out', 'mask', 'auto_crossfade'])
      if ([...options.keys()].some(key => !allowed.has(key))) return invalid()
      const repeat = options.get('repeat') ?? 1
      const start = options.get('start') ?? 0
      if (!finiteNumber(repeat) || !Number.isSafeInteger(repeat) || repeat < 1) return invalid()
      if (!finiteNumber(start) || start < 0) return invalid()
      const layer = options.get('layer')
      if (layer !== undefined && layer !== 'replace' && layer !== 'additive') return invalid()
      if (layer === undefined && ['weight', 'solo', 'mute'].some(key => options.has(key))) return invalid()
      const weight = options.get('weight')
      if (weight !== undefined && (!finiteNumber(weight) || weight < 0 || weight > 1)) return invalid()
      if (options.has('solo') && typeof options.get('solo') !== 'boolean') return invalid()
      if (options.has('mute') && typeof options.get('mute') !== 'boolean') return invalid()
      const influence = options.get('influence')
      if (influence !== undefined && (!finiteNumber(influence) || influence < 0 || influence > 1)) return invalid()
      for (const field of ['fade_in', 'fade_out'])
        if (options.has(field)) {
          const fade = options.get(field)
          if (!finiteNumber(fade) || fade < 0) return invalid()
        }
      if (options.has('auto_crossfade') && typeof options.get('auto_crossfade') !== 'boolean') return invalid()
      const entry = await asset(assetId, 'animation')
      if (entry.kind !== 'animation' || !entry.duration) return invalid()
      const trackId = crypto.randomUUID()
      const stripId = crypto.randomUUID()
      const track: Record<string, unknown> = {}
      const strip: Record<string, unknown> = {}
      if (layer !== undefined) track.mode = layer
      for (const key of ['weight', 'solo', 'mute'])
        if (options.has(key)) track[key] = options.get(key)
      for (const key of ['influence', 'fade_in', 'fade_out', 'mask', 'auto_crossfade'])
        if (options.has(key)) strip[key] = options.get(key)
      commands.push({ uid, operation: 'add_bone_track', args: [trackId] },
        { uid, operation: 'insert_strip', args: [trackId, stripId, entry.id, start * 1000, entry.duration * 1000, repeat] })
      if (Object.keys(track).length) commands.push({ uid, operation: 'blend_track', args: [trackId], options: track })
      if (Object.keys(strip).length) commands.push({ uid, operation: 'blend_strip', args: [stripId], options: strip })
      stripIds.push(stripId)
      animatedStrips.set(uid, {
        stripId,
        startMs: start * 1000,
        endMs: start * 1000 + entry.duration * 1000 * repeat,
      })
      assetIds.push(entry.id)
      continue
    }
    if (text === 'pose' && typeof args[0] === 'string' && args.length === 1 && !options.size) {
      if (!targetKind.startsWith('model:')) return invalid()
      const entry = await asset(args[0], 'pose')
      if (entry.kind !== 'pose') return invalid()
      const registered = index.items.get(uid)?.entry.poseRigId
      if (registered && registered !== entry.rig) return invalid()
      commands.push({ uid, operation: 'pose_preset', args: [JSON.stringify(entry.bones)], ...(registered && { options: { replace: true } }) })
      assetIds.push(entry.id)
      continue
    }
    if (text === 'door') {
      if (
        args.length !== 3 ||
        typeof args[0] !== 'string' ||
        typeof args[1] !== 'number' ||
        typeof args[2] !== 'number' ||
        !Number.isFinite(args[1]) ||
        !Number.isFinite(args[2]) ||
        [...options.keys()].some(key => !['center', 'bottom', 'owner', 'face'].includes(key))
      ) return invalid()
      const center = options.get('center') ?? 0
      const bottom = options.get('bottom') ?? 0
      const owner = options.get('owner') ?? 'box'
      const face = options.get('face') ?? 'front'
      if (
        typeof center !== 'number' || !Number.isFinite(center) ||
        typeof bottom !== 'number' || !Number.isFinite(bottom) ||
        typeof owner !== 'string' || typeof face !== 'string'
      ) return invalid()
      commands.push({uid, operation: 'modeling', args: [JSON.stringify([{
        op: 'append',
        modifier: {
          id: args[0], kind: 'rectOpening', enabled: true,
          face: {owner, role: face, cardinality: 'one'},
          width: args[1], height: args[2], centerX: center, bottom,
        },
      }])]})
      dirtyModels.add(uid)
      continue
    }
    if (text === 'bind' || text === 'unbind') {
      if (
        args.length !== (text === 'bind' ? 3 : 2) ||
        !args.every(value => typeof value === 'string') ||
        options.size
      ) return invalid()
      commands.push({uid, operation: 'modeling', args: [JSON.stringify([{
        op: 'bindParam', id: args[0], field: args[1],
        expression: text === 'bind' ? args[2] : null,
      }])]})
      dirtyModels.add(uid)
      continue
    }
    if (text === 'fk') {
      const [bone, value] = args
      const quaternion = Array.isArray(value) && value.length === 4 && value.every(finiteNumber)
        ? value as [number, number, number, number]
        : undefined
      if (!targetKind.startsWith('model:') || args.length !== 2 ||
        [...options.keys()].some(key => key !== 'limits') ||
        (options.has('limits') && typeof options.get('limits') !== 'boolean') ||
        typeof bone !== 'string' || !bone.trim() || !quaternion ||
        Math.hypot(...quaternion) < 1e-10) return invalid()
      commands.push({
        uid, operation: 'fk', args: [bone, quaternion],
        ...(options.has('limits') && { options: { limits: options.get('limits') } }),
      })
      continue
    }
    if (text === 'ik') {
      const [control, targetValue] = args
      if (!targetKind.startsWith('model:') || args.length !== 2 ||
        !nonEmptyString(control)) return invalid()
      if ([...options.keys()].some(key => !['mode', 'limits', 'rotation', 'targets'].includes(key))) return invalid()
      if (options.has('limits') && typeof options.get('limits') !== 'boolean') return invalid()
      const modeValue = options.get('mode') ?? 'local'
      if (modeValue !== 'local' && modeValue !== 'fullbody') return invalid()
      const rotation = options.has('rotation') ? vec4(options.get('rotation')) : undefined
      if (options.has('rotation') && !rotation) return invalid()
      let targets: unknown[][] | undefined
      if (options.has('targets')) {
        if (modeValue !== 'fullbody') return invalid()
        const raw = options.get('targets')
        if (!Array.isArray(raw) || raw.length < 1 || raw.length >= 64) return invalid()
        const ids = new Set([control])
        targets = raw.map(point => {
          if (!Array.isArray(point) || (point.length !== 2 && point.length !== 3) ||
            !nonEmptyString(point[0]) || ids.has(point[0])) return invalid()
          ids.add(point[0])
          if (!vec3(point[1])) return invalid()
          if (point.length === 3 && !vec4(point[2])) return invalid()
          return point
        })
      }
      const position = vec3(targetValue)
      if (!position) return invalid()
      commands.push({
        uid, operation: 'ik', args: [control, position],
        options: {
          mode: modeValue,
          ...(options.has('limits') && { limits: options.get('limits') }),
          ...(rotation && { rotation }),
          ...(targets && { targets: JSON.stringify(targets) }),
        },
      })
      continue
    }
    if (text === 'mirror_pose') {
      const [direction] = args
      if (!targetKind.startsWith('model:') || args.length !== 1 || options.size ||
        (direction !== 'swap' && direction !== 'leftToRight' && direction !== 'rightToLeft')) return invalid()
      commands.push({ uid, operation: 'mirror_pose', args: [direction] })
      continue
    }
    if ([
      'auto_key', 'pending_poses', 'pose_status', 'ik_contact', 'list_contacts',
      'bake_motion', 'match_motion', 'motion_path', 'display_path', 'move_path_key', 'refine_action',
    ].includes(text)) {
      if (!targetKind.startsWith('model:') || args.length) return invalid()
      if (text === 'auto_key') {
        if ([...options.keys()].some(key => !['action', 'position'].includes(key))) return invalid()
        const action = options.get('action')
        if (action !== 'enable' && action !== 'disable' && action !== 'jump') return invalid()
        const position = options.get('position')
        if (position !== undefined && (!finiteNumber(position) || position < 0)) return invalid()
        const pending = pendingPoses(uid)
        if (action === 'jump') {
          if (position === undefined || !pending.some(entry => entry.position === position)) return invalid()
          plannedPosition = position
          const entry = { tool: 'autoKey', data: { enabled: getAutoKey(), positions: pending.map(item => item.position) } }
          motion.push(entry)
          playback.push(() => api.sequence.seek({ position: position as number }))
        } else {
          const entry = { tool: 'autoKey', data: { enabled: getAutoKey(), positions: pending.map(item => item.position) } }
          motion.push(entry)
          playback.push(async () => {
            setAutoKey(action === 'enable')
            entry.data.enabled = getAutoKey()
          })
        }
        continue
      }
      if (text === 'pending_poses') {
        if ([...options.keys()].some(key => key !== 'action')) return invalid()
        const action = options.get('action')
        if (action !== 'keyAll' && action !== 'discard') return invalid()
        const pending = pendingPoses(uid)
        if (action === 'discard') {
          if (pending.length) commands.push({ uid, operation: 'pose_discard', args: [] })
        } else if (pending.length) {
          const frames = trackFrames(targetKind, ['pose'])
          const length = plannedLength ?? index.scene?.sequence?.length
          for (const entryFrame of pending) {
            if (typeof length === 'number' && entryFrame.position > length) return invalid()
            const existing = frames.find(frame => frame.position === entryFrame.position)
            commands.push({
              uid, operation: 'pose_key',
              args: existing
                ? ['key', 'pose', existing.id, entryFrame.json]
                : ['add_key', 'pose', crypto.randomUUID(), entryFrame.position, entryFrame.json],
            })
          }
        }
        motion.push({ tool: 'pending', data: { positions: [] } })
        continue
      }
      if (text === 'pose_status') {
        if (options.size) return invalid()
        motion.push({
          tool: 'status',
          data: { enabled: getAutoKey(), positions: pendingPoses(uid).map(item => item.position) },
        })
        continue
      }
      if (text === 'list_contacts') {
        if (options.size) return invalid()
        const rows = contacts(uid)
        if (!rows) return invalid()
        motion.push({ tool: 'contacts', data: { contacts: rows } })
        continue
      }
      if (text === 'ik_contact') {
        const allowed = ['action', 'contactId', 'limb', 'startMs', 'endMs', 'weight', 'fadeMs', 'targetId', 'point']
        if ([...options.keys()].some(key => !allowed.includes(key))) return invalid()
        const action = options.get('action')
        if (action !== 'add' && action !== 'remove') return invalid()
        const rows = contacts(uid)
        if (!rows) return invalid()
        if (action === 'remove') {
          const contactId = options.get('contactId')
          if (!nonEmptyString(contactId)) return invalid()
          if (!rows.some(row => row.contactId === contactId)) return invalid()
          const next = rows.filter(row => row.contactId !== contactId)
          commands.push({ uid, operation: 'pose_contact', args: [contactId, ''] })
          motion.push({ tool: 'contact', data: { contacts: next } })
          continue
        }
        const limb = options.get('limb')
        if (!['leftHand', 'rightHand', 'leftFoot', 'rightFoot'].includes(String(limb))) return invalid()
        const rawPoint = options.get('point')
        const providedWeight = options.get('weight') ?? 1
        if (!finiteNumber(providedWeight) || providedWeight < 0 || providedWeight > 1) return invalid()
        const providedFade = options.get('fadeMs') ?? 0
        if (!finiteNumber(providedFade) || providedFade < 0) return invalid()
        const startMs = options.has('startMs')
          ? options.get('startMs')
          : (await currentSeconds()) * 1000
        if (!finiteNumber(startMs) || startMs < 0) return invalid()
        const endMs = options.has('endMs') ? options.get('endMs') : startMs + 1000
        if (!finiteNumber(endMs) || endMs <= startMs || providedFade * 2 > endMs - startMs) return invalid()
        const contactId = options.has('contactId') ? options.get('contactId') : crypto.randomUUID()
        if (!nonEmptyString(contactId)) return invalid()
        let targetId: string | undefined
        if (options.has('targetId')) {
          const rawTarget = options.get('targetId')
          if (rawTarget && typeof rawTarget === 'object' && 'ref' in rawTarget && typeof rawTarget.ref === 'string') {
            if (rawTarget.ref === target) return invalid()
            const boundUid = bindings.get(rawTarget.ref)
            const boundKey = boundUid ? index.items.get(boundUid)?.key : undefined
            if (!boundUid || !boundKey) return invalid()
            targetId = 'model:' + boundKey
          } else if (typeof rawTarget === 'string' && rawTarget.startsWith('model:') && rawTarget.length > 6) {
            targetId = rawTarget
          } else return invalid()
        }
        const length = plannedLength ?? index.scene?.sequence?.length
        if (rows.length >= 512 || rows.some(row => row.contactId === contactId) ||
          (typeof length === 'number' && endMs > length * 1000) ||
          rows.some(row => row.limb === limb && Number(row.startMs) < endMs && Number(row.endMs) > startMs)) return invalid()
        let next: Array<Record<string, unknown>>
        let submitted: Record<string, unknown>
        if (rawPoint === undefined) {
          const host = motionHost ?? defaultMotionHost(state)
          const sampled = await host.contact(uid, {
            action: 'add', contactId, limb, startMs, endMs, weight: providedWeight, fadeMs: providedFade,
            ...(targetId ? { targetId } : {}),
          })
          const added = sampled.contacts.find(row => row.contactId === contactId)
          if (!added) return rejectPipe('ik_contact 未能取得接触点采样结果')
          next = sampled.contacts
          submitted = added
        } else {
          const pointValue = vec3(rawPoint)
          if (!pointValue) return invalid()
          const row = {
            contactId, limb, startMs, endMs,
            ...(targetId ? { targetId } : {}),
            point: { x: pointValue[0], y: pointValue[1], z: pointValue[2] },
            weight: providedWeight, fadeMs: providedFade,
          }
          next = [...rows, row].sort((left, right) => Number(left.startMs) - Number(right.startMs))
          submitted = row
        }
        commands.push({ uid, operation: 'pose_contact', args: [contactId, JSON.stringify(submitted)] })
        motion.push({ tool: 'contact', data: { contacts: next } })
        continue
      }
      if (text === 'move_path_key') {
        if ([...options.keys()].some(key => !['position', 'value', 'x', 'y', 'z'].includes(key))) return invalid()
        const position = options.get('position')
        if (!finiteNumber(position) || position < 0) return invalid()
        const axes = ['x', 'y', 'z'] as const
        const individual = axes.some(axis => options.has(axis))
        if (individual && options.has('value')) return invalid()
        let values: Partial<Record<'x' | 'y' | 'z', number>> = {}
        if (individual) {
          for (const axis of axes) {
            if (!options.has(axis)) continue
            const value = options.get(axis)
            if (!finiteNumber(value)) return invalid()
            values[axis] = value
          }
        } else {
          const value = vec3(options.get('value'))
          if (!value) return invalid()
          values = { x: value[0], y: value[1], z: value[2] }
        }
        if (!Object.keys(values).length) return invalid()
        for (const axis of axes) {
          const value = values[axis]
          if (value === undefined) continue
          const frame = trackFrames(targetKind, ['position', axis]).find(item => item.position === position)
          if (!frame) return invalid()
          commands.push({ uid, operation: 'transform_key', args: ['key', `position.${axis}`, frame.id, value] })
        }
        motion.push({
          tool: 'movePoint',
          data: await trajectoryData(targetKind, uid, { position, values }),
        })
        continue
      }
      if (text === 'motion_path') {
        if (options.size) return invalid()
        motion.push({ tool: 'trajectory', data: await trajectoryData(targetKind, uid) })
        continue
      }
      if (text === 'display_path') {
        if ([...options.keys()].some(key => !['action', 'position'].includes(key))) return invalid()
        const action = options.get('action')
        if (action !== 'show' && action !== 'hide' && action !== 'select') return invalid()
        const position = options.get('position')
        if (position !== undefined && (!finiteNumber(position) || position < 0)) return invalid()
        if (typeof (api as Partial<WorkbenchApi>).motion?.pathDisplay !== 'function')
          return rejectPipe('display_path 需要当前工作台提供路径显示接口')
        if (action === 'select') {
          if (position === undefined ||
            !(['x', 'y', 'z'] as const).some(axis =>
              trackFrames(targetKind, ['position', axis]).some(frame => frame.position === position))) return invalid()
          plannedPosition = position
        }
        const entry = { tool: 'pathDisplay', data: {} as Record<string, unknown> }
        motion.push(entry)
        playback.push(async () => {
          const apiMotion = (api as Partial<WorkbenchApi>).motion
          const output = await apiMotion!.pathDisplay!({
            objectId: targetKind,
            action,
            ...(position !== undefined ? { position } : {}),
          })
          if (output?.data && typeof output.data === 'object')
            entry.data = output.data as Record<string, unknown>
        })
        continue
      }
      if (text === 'bake_motion') {
        if ([...options.keys()].some(key => key !== 'fps')) return invalid()
        const fps = options.get('fps')
        if (fps !== undefined && (!finiteNumber(fps) || !Number.isSafeInteger(fps) || fps < 1 || fps > 240)) return invalid()
        if (commands.some(command => command.uid === uid))
          return rejectPipe('bake_motion 需要目标动画已存在于当前提交，不能在同一 Pipe 中先修改再烘焙')
        const host = motionHost ?? defaultMotionHost(state)
        const output = await host.bake(uid, { ...(fps !== undefined && { fps: fps as number }) })
        commands.push({ uid, operation: 'bake_animation', args: [output.payload] })
        motion.push({ tool: 'bake', data: output.data })
        continue
      }
      if (text === 'match_motion') {
        const allowed = ['fromStripId', 'toStripId', 'blendMs', 'phaseWindowMs']
        if ([...options.keys()].some(key => !allowed.includes(key))) return invalid()
        const fromStripId = options.get('fromStripId')
        const toStripId = options.get('toStripId')
        const blendMs = options.get('blendMs')
        const phaseWindowMs = options.get('phaseWindowMs')
        if (!nonEmptyString(fromStripId) || !nonEmptyString(toStripId)) return invalid()
        if (blendMs !== undefined && (!finiteNumber(blendMs) || blendMs <= 0)) return invalid()
        if (phaseWindowMs !== undefined && (!finiteNumber(phaseWindowMs) || phaseWindowMs < 0)) return invalid()
        if (commands.some(command => command.uid === uid))
          return rejectPipe('match_motion 需要两个已存在的动画片段，不能在同一 Pipe 中先修改再对齐')
        const host = motionHost ?? defaultMotionHost(state)
        const output = await host.align(uid, {
          fromStripId, toStripId,
          ...(blendMs !== undefined && { blendMs: blendMs as number }),
          ...(phaseWindowMs !== undefined && { phaseWindowMs: phaseWindowMs as number }),
        })
        commands.push({ uid, operation: 'align_strips', args: output.args })
        motion.push({ tool: 'align', data: output.data })
        continue
      }
      if (text === 'refine_action') {
        const raw = animationShadow.get(uid) ?? index.items.get(uid)?.props.animationTracks
        if (typeof raw !== 'string') return invalid()
        const plan = refineActionPlan(uid, raw, { text, args, options }, (actionId) => {
          let count = 0
          for (const item of index.items.values()) {
            const source = item.uid === uid
              ? (animationShadow.get(uid) ?? item.props.animationTracks)
              : item.props.animationTracks
            const doc = animation(source)
            if (!doc?.actions?.some(action => action.id === actionId)) continue
            for (const track of doc.tracks)
              for (const strip of track.strips)
                if (strip.actionId === actionId) count++
          }
          return count
        })
        commands.push(...plan.commands)
        let next = raw
        try {
          for (const command of plan.commands) {
            const doc = animation(next)
            if (!doc) return invalid()
            next = String(editAnimation(doc, {
              text: command.operation,
              args: [...(command.args ?? [])],
              options: new Map(Object.entries(command.options ?? {})),
              line: 1,
              column: 1,
            } as never, (typeof index.scene?.sequence?.length === 'number' ? index.scene.sequence.length : 10) * 1000))
          }
        } catch {
          return invalid()
        }
        animationShadow.set(uid, next)
        motion.push({ tool: 'refine', data: plan.report })
        continue
      }
      return invalid()
    }
    if (text === 'root_motion') {
      const mode = args[0]
      if (!targetKind.startsWith('model:') || args.length !== 1 ||
        typeof mode !== 'string' || options.size) return invalid()
      if (!['auto', 'inPlace', 'apply', 'original'].includes(mode)) return invalid()
      const strip = animatedStrips.get(uid)
      if (!strip) return invalid()
      commands.push({
        uid, operation: 'root_motion', args: [mode],
        options: { strip: strip.stripId, settings: JSON.stringify({ mode }) },
      })
      continue
    }
    if (text === 'follow') {
      if (!targetKind.startsWith('model:') || args.length !== 1 ||
        [...options.keys()].some(key => !['orient', 'start', 'duration'].includes(key))) return invalid()
      const ref = args[0]
      if (!ref || typeof ref !== 'object' || !('ref' in ref) || typeof ref.ref !== 'string') return invalid()
      const pathUid = bindings.get(ref.ref)
      if (!pathUid || !pathUid.startsWith('path:')) return invalid()
      const orient = options.get('orient') ?? true
      if (typeof orient !== 'boolean') return invalid()
      const strip = animatedStrips.get(uid)
      const start = options.get('start')
      let startMs = strip?.startMs ?? 0
      if (start !== undefined) {
        if (!finiteNumber(start) || start < 0) return invalid()
        startMs = start * 1000
      }
      const duration = options.get('duration')
      let durationMs: number
      if (duration !== undefined) {
        if (!finiteNumber(duration) || duration <= 0) return invalid()
        durationMs = duration * 1000
      } else {
        if (!strip) return invalid()
        durationMs = strip.endMs - strip.startMs
      }
      const clipId = crypto.randomUUID()
      clipIds.push(clipId)
      commands.push({
        uid,
        operation: 'path_clip',
        args: [clipId, JSON.stringify({
          action: 'add',
          pathKey: pathUid.slice(5),
          startMs,
          endMs: startMs + durationMs,
          orient,
          progressCurve: [
            { time: 0, value: 0, interpolation: 'linear' },
            { time: 1, value: 100, interpolation: 'linear' },
          ],
        })],
      })
      continue
    }
    if (text === 'keyframe') {
      const [propArg, timeArg, valueArg] = args
      if (args.length !== 3 || options.size || typeof propArg !== 'string' ||
        !finiteNumber(timeArg) || timeArg < 0 || !finiteNumber(valueArg)) return invalid()
      const prop = propArg
      const camera = targetKind.startsWith('camera:')
      if (!/^(position|rotation|scale)\.[xyz]$/.test(prop) && !(prop === 'fov' && camera)) return invalid()
      if (prop === 'fov' && (valueArg < 1 || valueArg > 179)) return invalid()
      if (prop.startsWith('scale.') && camera) return invalid()
      if (!targetKind.startsWith('model:') && !camera && !targetKind.startsWith('path:')) return invalid()
      const rate = index.scene?.sequence?.subUnitsPerUnit
      const grid = 1 / (typeof rate === 'number' && Number.isInteger(rate) && rate >= 1 && rate <= 1000 ? rate : 30)
      const at = Number((Math.round(timeArg / grid) * grid).toFixed(3))
      const length = index.scene?.sequence?.length
      const limit = plannedLength ?? length
      if (typeof limit === 'number' && (at < 0 || at > limit)) return invalid()
      const value = prop.startsWith('rotation.') ? valueArg * Math.PI / 180 : valueArg
      const capability = camera ? 'camera' : targetKind.startsWith('path:') ? 'path' : 'transform_key'
      const key = target + '.' + prop
      const previous = pipeKeys.get(key) ?? []
      const prior = [...previous].reverse().find(entry => entry.at === at)
      let sceneFrame: { id: string; handles: number[]; type?: 'bezier' | 'hold' } | undefined
      try {
        sceneFrame = delegatedTrack(state, { objectId: targetKind, propPath: prop.split('.') })
          .frames.find(frame => frame.position === at)
      } catch { sceneFrame = undefined }
      const id = prior?.id ?? sceneFrame?.id ?? crypto.randomUUID()
      commands.push({
        uid,
        operation: capability as EditCommand['operation'],
        args: prior || sceneFrame ? ['key', prop, id, value] : ['add_key', prop, id, at, value],
      })
      const handles = prior?.handles ?? (sceneFrame?.handles.length === 4
        ? sceneFrame.handles as [number, number, number, number]
        : [0.5, 0.5, 0.5, 0.5] as [number, number, number, number])
      const type = prior?.type ?? sceneFrame?.type ?? 'bezier'
      pipeKeys.set(key, [...previous, { at, id, handles, type }])
      continue
    }
    if (text === 'linear' || text === 'curve') {
      const prop = args[0]
      if (args.length !== (text === 'linear' ? 1 : 5) || options.size || typeof prop !== 'string') return invalid()
      const camera = targetKind.startsWith('camera:')
      if (!/^(position|rotation|scale)\.[xyz]$/.test(prop) && !(prop === 'fov' && camera)) return invalid()
      if (!targetKind.startsWith('model:') && !camera && !targetKind.startsWith('path:')) return invalid()
      const pair = pipeKeys.get(target + '.' + prop) ?? []
      const left = pair[pair.length - 2]
      const right = pair[pair.length - 1]
      if (!left || !right || left.at >= right.at) return invalid()
      const capability = camera ? 'camera' : targetKind.startsWith('path:') ? 'path' : 'transform_key'
      if (text === 'linear') {
        const leftHandles: [number, number, number, number] = [left.handles[0], left.handles[1], 0, 0]
        const rightHandles: [number, number, number, number] = [1, 1, right.handles[2], right.handles[3]]
        commands.push({
          uid,
          operation: capability as EditCommand['operation'],
          args: ['curve', prop, left.id, 'bezier', leftHandles],
        })
        commands.push({
          uid,
          operation: capability as EditCommand['operation'],
          args: ['curve', prop, right.id, right.type, rightHandles],
        })
        pipeKeys.set(target + '.' + prop, [
          ...pair.slice(0, -2),
          { ...left, handles: leftHandles, type: 'bezier' },
          { ...right, handles: rightHandles },
        ])
        continue
      }
      const curveArgs = args.slice(1)
      if (curveArgs.length !== 4 || !curveArgs.every(finiteNumber)) return invalid()
      const [x1, y1, x2, y2] = curveArgs as [number, number, number, number]
      if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) return invalid()
      const leftHandles: [number, number, number, number] = [left.handles[0], left.handles[1], x1, y1]
      const rightHandles: [number, number, number, number] = [x2, y2, right.handles[2], right.handles[3]]
      commands.push({
        uid,
        operation: capability as EditCommand['operation'],
        args: ['curve', prop, left.id, 'bezier', leftHandles],
      })
      commands.push({
        uid,
        operation: capability as EditCommand['operation'],
        args: ['curve', prop, right.id, right.type, rightHandles],
      })
      pipeKeys.set(target + '.' + prop, [
        ...pair.slice(0, -2),
        { ...left, handles: leftHandles, type: 'bezier' },
        { ...right, handles: rightHandles },
      ])
      continue
    }
    if (text.startsWith('action_')) {
      const explicit = options.get('strip')
      if (!targetKind.startsWith('model:') || (explicit !== undefined && typeof explicit !== 'string')) return invalid()
      const stripId = explicit ?? animatedStrips.get(uid)?.stripId
      if (!stripId) return invalid()
      const raw = animationShadow.get(uid) ?? index.items.get(uid)?.props.animationTracks
      const plan = pipeActionCommands(uid, raw, stripId, {
        text, args, options,
      }, index.scene?.sequence?.subUnitsPerUnit ?? 24)
      commands.push(...plan.commands)
      let next: string = typeof raw === 'string' ? raw : invalid()
      try {
        for (const command of plan.commands) {
          const doc = animation(next)
          if (!doc) return invalid()
          next = String(editAnimation(doc, {
            text: command.operation,
            args: [...(command.args ?? [])],
            options: new Map(Object.entries(command.options ?? {})),
            line: 1, column: 1,
          } as never, (typeof index.scene?.sequence?.length === 'number' ? index.scene.sequence.length : 10) * 1000))
        }
      } catch {
        return invalid()
      }
      animationShadow.set(uid, next)
      continue
    }
    if (text === 'features') {
      if (!targetKind.startsWith('model:') || args.length !== 1 ||
        [...options.keys()].some(key => key !== 'offset' && key !== 'limit')) return invalid()
      const source = args[0]
      if (typeof source !== 'string' || !source.trim()) return invalid()
      let query: unknown
      try { query = JSON.parse(source) } catch { return invalid() }
      if (!validFeatureQuery(query)) return invalid()
      const offsetValue = options.get('offset')
      const limitValue = options.get('limit')
      if ((options.has('offset') && (!finiteNumber(offsetValue) || offsetValue < 0)) ||
        (options.has('limit') && (!finiteNumber(limitValue) || limitValue < 1 || limitValue > 128))) return invalid()
      const offset = options.has('offset') ? offsetValue as number : undefined
      const limit = options.has('limit') ? limitValue as number : undefined
      if ((offset !== undefined && !Number.isSafeInteger(offset)) ||
        (limit !== undefined && !Number.isSafeInteger(limit))) return invalid()
      const request = {
        objectId: targetKind as `model:${string}`,
        query,
        ...(offset === undefined ? {} : { offset }),
        ...(limit === undefined ? {} : { limit }),
      }
      const entry = { target, ...request }
      featureRequests.push(entry)
      if (!dirtyModels.has(uid) && index.items.has(uid)) {
        features.push({ target, ...await api.modeling.features(request) })
      } else {
        featureReads.push(entry)
      }
      continue
    }
    if (!['modeling', 'bevel', 'resize', 'blend_track', 'move_strip', 'blend_strip'].includes(text) ||
      !Object.hasOwn(sharedCapabilities, text)) return invalid()
    if (sharedModelingOperations.has(text)) dirtyModels.add(uid)
    if (text === 'modeling') {
      if (args.length !== 1 || typeof args[0] !== 'string' || options.size) return invalid()
      try {
        const parsed: unknown = JSON.parse(args[0])
        if (!Array.isArray(parsed) || !parsed.length || parsed.length > maxBatch) return invalid()
      } catch { return invalid() }
    }
    if (text === 'move_strip') {
      if (args.length !== 2 || !args.every(value => typeof value === 'string') ||
        [...options.keys()].some(key => key !== 'start') ||
        (options.has('start') && (!finiteNumber(options.get('start')) || Number(options.get('start')) < 0))) {
        return invalid()
      }
    }
    commands.push({ uid, operation: text as EditCommand['operation'], args, options: Object.fromEntries(options) })
  }
  if (!commands.length && !playback.length && !motion.length) return invalid()
  return {
    commands, playback, steps: calls.length, stripIds, clipIds, objects: Object.fromEntries(objects), assetIds,
    ...(motion.length ? { motion } : {}),
    ...(contextInspection ? { context: contextInspection } : {}),
    ...(features.length ? { features } : {}),
    featureReads,
    featureRequests,
    ...(precondition ? { precondition } : {}),
  }
}

function stripCurve(curve: [number, number, number, number] | undefined) {
  return curve && curve[0] === curve[1] && curve[2] === curve[3] ? 'linear' : curve
}

function stripSeconds(ms: number | undefined) {
  return ms === undefined ? undefined : ms / 1000
}

export async function editSharedStage(
  shared: SharedCameraScene, command: Edit, signal: AbortSignal,
  api: WorkbenchApi, dramaId: string, motionHost?: SharedMotionHost,
) {
  const { operation: op, expectedRevision: base } = command
  const { state } = sharedCameraSnapshot(shared, base)
  const resolve = resolver(state)
  const commands: EditCommand[] = []
  const add = (uid: string, operation: EditCommand['operation'], args: unknown[], options?: Record<string, unknown>) =>
    commands.push({ uid, operation, args, ...(options && { options: Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)) }) })
  let result: unknown = op
  switch (op.type) {
    case 'replaceModel':
    case 'retryModel':
    case 'repairAsset':
    case 'mapBones':
    case 'removeBoneMapping':
      commands.push(...assetCommands(state, op))
      break
    case 'pasteObjectSnapshot':
    case 'runRuntimeExtension':
    case 'editRuntimeExtension':
      commands.push(...snapshotCommands(state, op))
      break
    case 'deleteSceneAsset':
      if (op.assetId !== op.confirmAssetId) throw new CameraAgentError('INVALID_STAGE_EDIT')
      add(op.assetId, 'delete_asset', [])
      break
    case 'clearScene':
      if (op.confirmSceneId !== command.sceneId) throw new CameraAgentError('INVALID_STAGE_EDIT')
      add('scene:Scene', 'forget_scene', [])
      break
    case 'editOutline': {
      const raw = readScene(state).objects['Workbench / Tree']?.layout
      const layout = typeof raw === 'string' && raw ? JSON.parse(raw) : {}
      const field = op.action === 'moveToFront' ? 'order' : 'hidden'
      const previous: string[] = layout[field] ?? []
      const keys = op.objectIds.map(id => {
        resolve(id)
        return id.slice(id.indexOf(':') + 1)
      })
      const selected = new Set(keys)
      if (selected.size !== keys.length) return invalid()
      const rest = previous.filter(key => !selected.has(key))
      const next = op.action === 'moveToFront' ? [...keys, ...rest]
        : op.action === 'hide' ? [...new Set([...previous, ...keys])] : rest
      add('scene:tree', 'tree_layout', [field, next])
      break
    }
    case 'duplicateObject': {
      add(resolve(op.objectId), 'duplicate', [crypto.randomUUID(), op.name])
      result = { ...op, createdId: 'model:' + op.name }
      break
    }
    case 'setParent':
      add(resolve(op.objectId), 'parent', [op.parentId === null ? '' : resolve(op.parentId)])
      break
    case 'updateProperty':
      add(resolve(op.propertyId), 'property', ['set', op.path, op.value])
      break
    case 'transformModels':
      for (const target of op.targets) commands.push(...patchCommands(resolve(target.objectId), target.transform))
      break
    case 'editTimelineKeys': {
      const { edit } = op
      for (const target of [op, ...(op.additionalTracks ?? [])]) {
        const track = delegatedTrack(state, { objectId: target.objectId, propPath: target.property.split('.') })
        const selected = new Set(target.timesSeconds)
        const frames = track.frames.filter(frame => selected.has(frame.position))
        if (frames.length !== selected.size) return invalid()
        // 移动时先腾出同一选区内将被占用的时间点。
        if (edit.kind === 'move' && edit.deltaSeconds > 0) frames.reverse()
        for (const frame of frames) {
          const key = [track.prop, frame.id]
          if (edit.kind === 'delete') add(track.uid, track.kind, ['delete_key', ...key])
          else if (edit.kind === 'curve') add(track.uid, track.kind, ['curve', ...key, edit.interpolation, edit.handles])
          else {
            const targetTime = frame.position + edit.deltaSeconds
            const rounded = Number(targetTime.toFixed(9))
            const tolerance = Number.EPSILON * Math.max(1, Math.abs(targetTime)) * 4
            const at = Math.abs(rounded - targetTime) <= tolerance ? rounded : targetTime
            if (at === frame.position || at < 0) return invalid()
            if (track.frames.some(other => Math.abs(other.position - at) <= tolerance &&
              (edit.kind === 'duplicate' || !selected.has(other.position)))) return invalid()
            if (edit.kind === 'move') add(track.uid, track.kind, ['move_key', ...key, at])
            else add(track.uid, track.kind, [
              'paste_key', track.prop, crypto.randomUUID(), at, frame.value, frame.type, frame.handles, frame.connectedRight,
            ])
          }
        }
      }
      break
    }
    case 'importModel': {
      const assetId = 'model-' + op.blobId
      commands.push({
        uid: assetId, operation: 'import_asset', blobId: op.blobId,
        args: [op.name, op.rig, op.boneCount, op.vertexCount, Date.now()],
      })
      result = { ...op, assetId }
      break
    }
    case 'createMesh':
    case 'editMeshes':
    case 'editTopology':
    case 'editModifiers':
    case 'editGeometry':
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
    case 'updateMaterial': {
      const uid = resolve(op.objectId)
      const slot = sharedMaterialSlots(state, uid)[op.slot ?? 0]
      if (typeof slot !== 'string' || !slot) return invalid()
      const scalars = ['metalness', 'roughness', 'opacity', 'transmission', 'ior'] as const
      const textures = ['mapBlobId', 'normalMapBlobId', 'roughnessMapBlobId',
        'metalnessMapBlobId', 'emissiveMapBlobId'] as const
      if (op.color !== undefined || scalars.some(field => op[field] !== undefined)) {
        const options: Record<string, unknown> = { slot }
        const args: unknown[] = op.color === undefined ? [] : [op.color]
        for (const field of scalars) if (op[field] !== undefined) options[field] = op[field]
        commands.push({ uid, operation: 'material', args, options })
      }
      for (const field of textures) {
        if (op[field] === undefined) continue
        commands.push({ uid, operation: 'texture', args: [field, op[field] ?? ''], options: { slot } })
      }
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
    case 'editPath':
    case 'createAnchor':
    case 'setAnchorParent':
    case 'setCameraAim': {
      const changes = await editStageResource(resources(shared, signal), op, base)
      return parseCameraAgentResult({ type: command.type, sceneId: command.sceneId, ...changes }, command)
    }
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
      const { position: at } = determinePoseFrameMode(
        track.frames.map(frame => frame.position), track.time(op.timeSeconds), time => track.time(time, true),
      )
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
        start: stripSeconds(op.startMs), source_in: stripSeconds(op.sourceInMs),
        source_out: stripSeconds(op.sourceOutMs), repeat: op.repeat, curve: stripCurve(op.playbackCurve),
      })
      break
    }
    case 'packTransform': {
      const clipId = crypto.randomUUID()
      const scope = op.axis ? op.property + '.' + op.axis : op.property ?? '*'
      add(resolve(op.objectId), 'pack_transform', [clipId, scope])
      result = { ...op, clipId }
      break
    }
    case 'unpackTransform':
      add(resolve(op.objectId), 'unpack_transform', [op.clipId, op.allowBake ?? false])
      break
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
      add(uid, 'insert_strip', [op.trackId, clipId, op.assetId, op.startMs, op.sourceOutMs, op.repeat], {
        sourceInMs: op.sourceInMs || undefined, curve: op.playbackCurve,
      })
      result = { ...op, clipId }
      break
    }
    case 'removeAnimationClip': add(resolve(op.objectId), 'remove_strip', [op.clipId]); break
    case 'moveAnimationClip': add(resolve(op.objectId), 'move_strip', [op.clipId, op.trackId], { start: stripSeconds(op.startMs) }); break
    case 'setRootMotion': add(resolve(op.objectId), 'root_motion', [op.mode], {
      strip: op.clipId,
      settings: JSON.stringify({ mode: op.mode, ...(op.synchronization && { synchronization: op.synchronization }) }),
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
      const {
        commands: edits, playback, featureReads: _pendingReads, featureRequests, precondition, ...plan
      } = await cameraPipePlan(state, op.script, api, motionHost)
      parseCameraAgentResult({
        type: command.type, sceneId: command.sceneId, revision: base,
        operation: { type: op.type, ...plan, jobIds: [] },
      }, command)
      let revision = base
      if (edits.length) {
        if (precondition) await precondition()
        revision = await submitCameraEdits(shared, edits, base, signal).catch(error => { throw pipeError(error) })
      }
      const jobIds: string[] = []
      for (const step of playback) {
        assertCameraAgentActive(signal)
        const output = await step()
        if (typeof output === 'string') jobIds.push(output)
      }
      if (featureRequests.length) {
        const all: Record<string, unknown>[] = []
        for (const read of featureRequests) {
          assertCameraAgentActive(signal)
          const { target, ...request } = read
          all.push({ target, ...await api.modeling.features(request) })
        }
        plan.features = all
      }
      result = { type: op.type, ...plan, stripIds: plan.stripIds, clipIds: plan.clipIds, jobIds }
      return parseCameraAgentResult({
        type: command.type, sceneId: command.sceneId, revision, operation: result,
      }, command)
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
  const receipt = parseCameraAgentResult({
    type: command.type, sceneId: command.sceneId, revision: base, operation: result,
  }, command, 'preflight')
  const confirmedSceneId = op.type === 'clearScene' || op.type === 'deleteSceneAsset' ? command.sceneId : undefined
  const revision = await submitCameraEdits(shared, commands, base, signal, false, confirmedSceneId).catch(error => { throw pipeError(error) })
  return { ...receipt, revision }
}
