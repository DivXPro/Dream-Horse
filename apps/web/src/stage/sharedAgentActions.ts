import { maxTransactionEdits, type EditCommand } from '@dreamerbird/workbench/collaboration'
import { editSelection, selectionId } from '@camera-sdk/actionEditor/batch.js'
import {
  channelId, sameKeyTime,
  type ActionEditorChannel, type ActionEditorChannelRef,
  type ActionEditorComponent, type ActionEditorKey,
} from '@camera-sdk/actionEditor/keys.js'
import { refineChannel, type Refinement } from '@camera-sdk/actionEditor/refine.js'
import { animation } from '@camera-sdk/collaboration/domainAnimation.js'
import { editableActionFor, findAnimationStrip } from '@camera-sdk/animationStrips/model.js'
import { CameraAgentError, type CameraAgentCommand } from '@dreamloom/script-core'

type Operation = Extract<Extract<CameraAgentCommand, { type: 'editStage' }>['operation'],
  { type: 'setActionCurve' | 'setActionKeyframe' | 'moveActionKeyframe' | 'deleteActionKeyframe' | 'editActionKeys' }>
type PipeInterpolationOp = {
  type: 'pipeInterpolation'
  objectId: string
  clipId: string
  timeMs: number
  channel: ActionEditorChannelRef
  scope?: 'strip' | 'all'
  interpolation: 'linear' | 'hold' | 'bezier'
  handles?: [number, number, number, number]
}
type PipeComponentOp = {
  type: 'pipeComponent'
  objectId: string
  clipId: string
  timeMs: number
  channel: ActionEditorChannelRef
  scope?: 'strip' | 'all'
  component: ActionEditorComponent
  value: number
  toTimeMs?: number
}
type ActionOperation = Operation | PipeInterpolationOp | PipeComponentOp
export type PipeActionCall = {
  text: string
  args: unknown[]
  options: Map<string, unknown>
}
function invalid(): never { throw new CameraAgentError('INVALID_STAGE_EDIT') }

function components(value: ActionEditorKey['value']): number[][] {
  if ('position' in value) return [...components(value.position), ...components(value.quaternion), ...components(value.scale)]
  return ['w' in value ? [value.x, value.y, value.z, value.w] : [value.x, value.y, value.z]]
}

function replaceComponent(
  value: ActionEditorKey['value'],
  component: ActionEditorComponent,
  next: number,
) {
  const [group, axis] = component.split('.') as ['position' | 'quaternion' | 'scale', 'x' | 'y' | 'z' | 'w']
  const bone = 'position' in value ? value : undefined
  const vector = (bone ? bone[group] : value) as Record<string, number>
  if (!(axis in vector)) invalid()
  const replaced = { ...vector, [axis]: next } as Record<'x' | 'y' | 'z' | 'w', number>
  if (group === 'quaternion' && Math.hypot(
    Number(replaced.x), Number(replaced.y), Number(replaced.z), Number(replaced.w),
  ) < 1e-10) invalid()
  const typed = group === 'quaternion'
    ? { x: Number(replaced.x), y: Number(replaced.y), z: Number(replaced.z), w: Number(replaced.w) }
    : { x: Number(replaced.x), y: Number(replaced.y), z: Number(replaced.z) }
  return (bone ? { ...bone, [group]: typed } : typed) as ActionEditorKey['value']
}

function componentOf(channel: ActionEditorChannelRef, value: unknown): ActionEditorComponent {
  if (typeof value !== 'string' || !/^(position|quaternion|scale)\.[xyzw]$/.test(value)) invalid()
  const [group, axis] = value.split('.') as [string, string]
  if (axis === 'w' && group !== 'quaternion') invalid()
  if (channel.kind !== 'bone' && group !== channel.kind) invalid()
  return value as ActionEditorComponent
}

function pipeChannel(value: unknown): ActionEditorChannelRef {
  if (typeof value !== 'string' || !value.trim()) invalid()
  if (value.startsWith('bone:')) {
    const boneName = value.slice(5)
    if (!boneName.trim()) invalid()
    return { kind: 'bone', boneName }
  }
  if (value === 'position' || value === 'scale' || value === 'quaternion') return { kind: value }
  return invalid()
}

function finite(value: unknown, min = -Infinity, max = Infinity) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) invalid()
  return value
}

function pipeSeconds(value: unknown) {
  return finite(value, 0, Number.MAX_SAFE_INTEGER / 1000) * 1000
}

function vectorOf(value: unknown, size: 3 | 4) {
  if (!Array.isArray(value) || value.length !== size) invalid()
  const numbers = (value as unknown[]).map(item => finite(item))
  if (size === 4) {
    const length = Math.hypot(...numbers)
    if (length < 1e-10) invalid()
    return numbers.map(item => item / length) as [number, number, number, number]
  }
  return numbers as [number, number, number]
}

function handlesOf(value: unknown) {
  if (!Array.isArray(value) || value.length !== 4) invalid()
  const handles = (value as unknown[]).map(item => finite(item)) as [number, number, number, number]
  if (handles[0] < 0 || handles[0] > 1 || handles[2] < 0 || handles[2] > 1) invalid()
  return handles
}

function pipeKeyValue(channel: ActionEditorChannelRef, args: unknown[]) {
  if (channel.kind === 'bone') {
    if (args.length !== 5) invalid()
    const [x, y, z] = vectorOf(args[2], 3)
    const [qx, qy, qz, qw] = vectorOf(args[3], 4)
    const [sx, sy, sz] = vectorOf(args[4], 3)
    return {
      position: { x, y, z },
      quaternion: { x: qx, y: qy, z: qz, w: qw },
      scale: { x: sx, y: sy, z: sz },
    }
  }
  if (args.length !== 3) invalid()
  if (channel.kind === 'quaternion') {
    const [x, y, z, w] = vectorOf(args[2], 4)
    return { x, y, z, w }
  }
  const [x, y, z] = vectorOf(args[2], 3)
  return { x, y, z }
}

export function pipeActionPlan(
  call: PipeActionCall,
  clipId: string,
  resolve: (operation: ActionOperation) => ReturnType<typeof sharedActionCommands>,
) {
  const { text, args, options } = call
  const allowed = new Set(['scope', 'strip'])
  const scope = options.get('scope') ?? 'strip'
  if (scope !== 'strip' && scope !== 'all') invalid()
  if (options.has('strip') && typeof options.get('strip') !== 'string') invalid()
  const base = { objectId: '', clipId, scope: scope as 'strip' | 'all' }
  const only = (...extra: string[]) => {
    for (const key of options.keys())
      if (!allowed.has(key) && !extra.includes(key)) invalid()
  }
  if (text.endsWith('_keys')) {
    only('snap')
    const expected = text === 'action_delete_keys' ? 1 : text === 'action_scale_keys' ? 3 : 2
    if (args.length !== expected) invalid()
    const list = args[0]
    if (!Array.isArray(list) || !list.length || list.length > 512) invalid()
    const keys = list.map(entry => {
      if (!Array.isArray(entry) || entry.length !== 2) invalid()
      return { channel: pipeChannel(entry[0]), timeMs: pipeSeconds(entry[1]) }
    })
    if (new Set(keys.map(key => JSON.stringify(key))).size !== keys.length) invalid()
    if (options.has('snap') && typeof options.get('snap') !== 'boolean') invalid()
    const selection = {
      keys,
      scope: base.scope,
      snapToFrame: options.has('snap') && options.get('snap') === true,
    }
    if (text === 'action_delete_keys')
      return resolve({ ...base, type: 'editActionKeys', ...selection, edit: { kind: 'delete' } } as Operation)
    if (text === 'action_scale_keys') {
      const factor = finite(args[1])
      if (factor <= 0) invalid()
      return resolve({
        ...base, type: 'editActionKeys', ...selection,
        edit: { kind: 'scale', factor, pivotMs: pipeSeconds(args[2]) },
      } as Operation)
    }
    if (text === 'action_copy_keys')
      return resolve({
        ...base, type: 'editActionKeys', ...selection,
        edit: { kind: 'copy', toTimeMs: pipeSeconds(args[1]) },
      } as Operation)
    if (text !== 'action_move_keys' && text !== 'action_duplicate_keys') return invalid()
    const limit = Number.MAX_SAFE_INTEGER / 1000
    const deltaMs = finite(args[1], -limit, limit) * 1000
    return resolve({
      ...base, type: 'editActionKeys', ...selection,
      edit: text === 'action_move_keys'
        ? { kind: 'move', deltaMs }
        : { kind: 'duplicate', deltaMs },
    } as Operation)
  }
  const channel = pipeChannel(args[0])
  const timeMs = pipeSeconds(args[1])
  if (text === 'action_key') {
    only()
    return resolve({
      ...base, type: 'setActionKeyframe', timeMs,
      assignment: { channel, value: pipeKeyValue(channel, args) },
    } as Operation)
  }
  if (text === 'action_move' || text === 'action_duplicate') {
    only()
    if (args.length !== 3) invalid()
    const toTimeMs = pipeSeconds(args[2])
    if (Math.abs(toTimeMs - timeMs) <= 0.000001) invalid()
    if (text === 'action_move')
      return resolve({
        ...base, type: 'moveActionKeyframe', channel, timeMs, toTimeMs,
      } as Operation)
    return resolve({
      ...base, type: 'editActionKeys', keys: [{ channel, timeMs }], scope: base.scope,
      edit: { kind: 'copy', toTimeMs },
    } as Operation)
  }
  if (text === 'action_delete') {
    only()
    if (args.length !== 2) invalid()
    return resolve({
      ...base, type: 'deleteActionKeyframe', channel, timeMs,
    } as Operation)
  }
  if (text === 'action_curve') {
    only('handles')
    if (args.length !== 3) invalid()
    const interpolation = args[2]
    if (interpolation !== 'linear' && interpolation !== 'hold' && interpolation !== 'bezier') invalid()
    const handles = options.has('handles') ? handlesOf(options.get('handles')) : undefined
    if (handles && interpolation !== 'bezier') invalid()
    return resolve({
      ...base, type: 'pipeInterpolation', channel, timeMs,
      interpolation, ...(handles ? { handles } : {}),
    } as PipeInterpolationOp)
  }
  if (text === 'action_component') {
    only('to')
    if (args.length !== 4) invalid()
    const component = componentOf(channel, args[2])
    const value = finite(args[3])
    const toTimeMs = options.has('to') ? pipeSeconds(options.get('to')) : undefined
    return resolve({
      ...base, type: 'pipeComponent', channel, timeMs, component, value,
      ...(toTimeMs === undefined ? {} : { toTimeMs }),
    } as PipeComponentOp)
  }
  if (text === 'action_component_curve') {
    only('handles')
    if (args.length !== 4) invalid()
    const component = componentOf(channel, args[2])
    const interpolation = args[3]
    const handles = options.has('handles') ? handlesOf(options.get('handles')) : undefined
    if (interpolation === 'reset') {
      if (handles) invalid()
      return resolve({
        ...base, type: 'setActionCurve', channel, timeMs, component,
        curve: null,
      } as Operation)
    }
    if (interpolation !== 'linear' && interpolation !== 'hold' && interpolation !== 'bezier') invalid()
    if (interpolation === 'bezier' ? !handles : !!handles) invalid()
    return resolve({
      ...base, type: 'setActionCurve', channel, timeMs, component,
      curve: interpolation === 'bezier'
        ? { interpolation, handles: handles! }
        : { interpolation },
    } as Operation)
  }
  return invalid()
}

export function pipeActionCommands(
  uid: string,
  raw: unknown,
  clipId: string,
  call: PipeActionCall,
  fps: number,
) {
  return pipeActionPlan(call, clipId, operation =>
    sharedActionCommands(uid, raw, operation as Operation, fps))
}

export function sharedActionCommands(uid: string, raw: unknown, op: ActionOperation, fps: number) {
  const doc = animation(raw)
  const found = doc && findAnimationStrip(doc, op.clipId)
  const action = doc?.actions?.find(item => item.id === found?.strip.actionId)
  if (!action || !found) return invalid()
  const commands: EditCommand[] = []
  const options = { strip: op.clipId, ...(op.scope && { scope: op.scope }) }
  const getChannel = (channel: ActionEditorChannelRef) => action.channels.find(c => channelId(c) === channelId(channel))
  function key(channel: ActionEditorChannelRef, timeMs: number) {
    return getChannel(channel)?.keys.find(k => sameKeyTime(k.timeMs, timeMs))
  }
  function write(channel: string, timeMs: number, value: ActionEditorKey['value'], existing?: ActionEditorKey) {
    commands.push({
      uid, operation: 'action_key', args: [channel, timeMs / 1000, ...components(value)],
      options: {
        ...options, ...(!existing && { keyId: crypto.randomUUID() }),
        ...(existing?.interpolation && { interpolation: existing.interpolation }),
        ...(existing?.handles && { handles: existing.handles }),
        ...(existing?.componentCurves && { componentCurves: JSON.stringify(existing.componentCurves) }),
      },
    })
  }
  if (op.type === 'pipeInterpolation') {
    const current = key(op.channel, op.timeMs)
    if (!current) return invalid()
    commands.push({
      uid, operation: 'action_key',
      args: [channelId(op.channel), op.timeMs / 1000, ...components(current.value)],
      options: {
        ...options,
        interpolation: op.interpolation,
        ...(op.handles ? { handles: op.handles } : {}),
        componentCurves: '{}',
      },
    })
  } else if (op.type === 'pipeComponent') {
    const current = key(op.channel, op.timeMs)
    if (!current) return invalid()
    const value = replaceComponent(current.value, op.component, op.value)
    const curve = {
      ...options,
      ...(current.interpolation && { interpolation: current.interpolation }),
      ...(current.handles && { handles: current.handles }),
      ...(current.componentCurves && { componentCurves: JSON.stringify(current.componentCurves) }),
    }
    if (op.toTimeMs !== undefined && !sameKeyTime(op.toTimeMs, op.timeMs))
      commands.push({
        uid, operation: 'action_move',
        args: [channelId(op.channel), op.timeMs / 1000, op.toTimeMs / 1000], options,
      })
    commands.push({
      uid, operation: 'action_key',
      args: [channelId(op.channel), (op.toTimeMs ?? op.timeMs) / 1000, ...components(value)],
      options: curve,
    })
  } else if (op.type === 'setActionCurve') {
    const current = key(op.channel, op.timeMs)
    if (!current) return invalid()
    const componentCurves = { ...current.componentCurves }
    if (op.curve) componentCurves[op.component] = op.curve
    else delete componentCurves[op.component]
    write(channelId(op.channel), op.timeMs, current.value, { ...current, componentCurves })
  } else if (op.type === 'setActionKeyframe') {
    const { channel, value } = op.assignment
    write(channelId(channel), op.timeMs, value, key(channel, op.timeMs))
  } else if (op.type === 'editActionKeys') {
    const { edit } = op
    const selection = op.keys.map(({ channel, timeMs }) => {
      const current = key(channel, timeMs)
      if (!current) return invalid()
      return { ref: { ...channel, keyId: current.id }, key: current }
    })
    const active = selection.at(-1)
    if (!active || new Set(selection.map(({ ref }) => selectionId(ref))).size !== selection.length) invalid()

    const durationMs = found.strip.sourceDurationMs ?? found.strip.sourceOutMs
    const snapTime = (time: number) => op.snapToFrame && time >= 0 && time <= durationMs
      ? Math.min(durationMs, Math.round(time * fps / 1000) * 1000 / fps)
      : time
    let selectionEdit: Parameters<typeof editSelection>[4]
    if (edit.kind === 'delete') {
      selectionEdit = { kind: 'delete' }
    } else if (edit.kind === 'scale') {
      if (edit.pivotMs > durationMs) invalid()
      selectionEdit = { kind: 'move', time: time => snapTime(edit.pivotMs + (time - edit.pivotMs) * edit.factor) }
    } else {
      if (edit.kind === 'copy' && edit.toTimeMs > durationMs) invalid()
      const anchor = edit.kind === 'copy'
        ? Math.min(...selection.map(({ key }) => key.timeMs))
        : active.key.timeMs
      const delta = snapTime(edit.kind === 'copy' ? edit.toTimeMs : anchor + edit.deltaMs) - anchor
      const time = (timeMs: number) => timeMs + delta
      selectionEdit = edit.kind === 'move' ? { kind: 'move', time }
        : { kind: 'insert', time, newId: () => crypto.randomUUID() }
    }
    const next = editSelection(action.channels, getChannel, selection, durationMs, selectionEdit)
    if (!next?.channels.length) invalid()
    commands.push(...actionDiffCommands(uid, options, action.channels, next.channels))
  } else {
    const args = [channelId(op.channel), op.timeMs / 1000]
    if (op.type === 'moveActionKeyframe') commands.push({ uid, operation: 'action_move', args: [...args, op.toTimeMs / 1000], options })
    else commands.push({ uid, operation: 'action_delete', args, options })
  }
  if (!commands.length) return invalid()
  return { commands, actionId: action.id }
}

function actionDiffCommands(
  uid: string,
  options: { strip: string; scope?: 'strip' | 'all' },
  beforeChannels: readonly ActionEditorChannel[],
  afterChannels: readonly ActionEditorChannel[],
) {
  const commands: EditCommand[] = []
  const removed: EditCommand[] = []
  for (const channel of afterChannels) {
    const name = channelId(channel)
    const before = beforeChannels.find((candidate) => channelId(candidate) === name)
    const keys = new Map<string, ActionEditorKey>(
      before?.keys.map((key) => [key.id, key] as const),
    )
    const next = new Set(channel.keys.map((key) => key.id))
    const seed =
      before && !before.keys.some((key) => next.has(key.id))
        ? channel.keys[0]
        : undefined
    const replaces =
      seed && before?.keys.find((key) => sameKeyTime(key.timeMs, seed.timeMs))
    const insertAt = commands.length
    const occupied = new Map<string, number>()
    for (const key of keys.values()) {
      if (key === replaces) continue
      if (!next.has(key.id))
        commands.push({
          uid,
          operation: 'action_delete',
          args: [name, key.timeMs / 1000],
          options,
        })
      else occupied.set(key.id, key.timeMs)
    }
    const moves = channel.keys.filter(
      (key) => keys.has(key.id) && !sameKeyTime(keys.get(key.id)!.timeMs, key.timeMs),
    )
    while (moves.length) {
      const index = moves.findIndex(
        (key) =>
          ![...occupied].some(
            ([id, time]) => id !== key.id && sameKeyTime(time, key.timeMs),
          ),
      )
      if (index < 0) invalid()
      const [key] = moves.splice(index, 1)
      if (!key) invalid()
      commands.push({
        uid,
        operation: 'action_move',
        args: [name, occupied.get(key.id)! / 1000, key.timeMs / 1000],
        options,
      })
      occupied.set(key.id, key.timeMs)
    }
    for (const key of channel.keys) {
      const prior = keys.get(key.id)
      const sameCurves =
        JSON.stringify(prior?.componentCurves) === JSON.stringify(key.componentCurves)
      if (
        prior &&
        sameCurves &&
        JSON.stringify(prior.value) === JSON.stringify(key.value) &&
        prior.interpolation === key.interpolation &&
        JSON.stringify(prior.handles) === JSON.stringify(key.handles)
      )
        continue
      const entryOptions: Record<string, unknown> = { ...options }
      if (!prior) entryOptions.keyId = key.id
      if (key === seed && replaces) entryOptions.replaces = replaces.id
      if (key.interpolation || prior?.interpolation)
        entryOptions.interpolation = key.interpolation ?? 'linear'
      if (key.handles) entryOptions.handles = [...key.handles]
      if (!sameCurves)
        entryOptions.componentCurves = JSON.stringify(key.componentCurves ?? {})
      commands.splice(key === seed ? insertAt : commands.length, 0, {
        uid,
        operation: 'action_key',
        args: [name, key.timeMs / 1000, ...components(key.value)],
        options: entryOptions,
      })
    }
  }
  for (const channel of beforeChannels) {
    const name = channelId(channel)
    if (afterChannels.some((candidate) => channelId(candidate) === name)) continue
    for (const key of channel.keys)
      removed.push({
        uid,
        operation: 'action_delete',
        args: [name, key.timeMs / 1000],
        options,
      })
  }
  commands.push(...removed)
  if (commands.length > maxTransactionEdits) invalid()
  return commands
}

export function refineActionPlan(
  uid: string,
  raw: unknown,
  call: PipeActionCall,
  references: (actionId: string) => number,
) {
  if (call.args.length) invalid()
  const allowed = ['stripId', 'operation', 'tolerance', 'strength', 'exponent', 'boneName']
  if ([...call.options.keys()].some((key) => !allowed.includes(key))) invalid()
  const stripId = call.options.get('stripId')
  if (typeof stripId !== 'string' || !stripId.trim()) invalid()
  const operation = call.options.get('operation')
  if (
    operation !== 'simplify' &&
    operation !== 'smooth' &&
    operation !== 'remap' &&
    operation !== 'loop'
  )
    invalid()
  const numberOption = (key: string, fallback: number, check: (value: number) => boolean) => {
    if (!call.options.has(key)) return fallback
    const value = call.options.get(key)
    if (typeof value !== 'number' || !Number.isFinite(value) || !check(value)) invalid()
    return value
  }
  const tolerance = numberOption('tolerance', 0.01, (value) => value >= 0)
  const strength = numberOption('strength', 0.5, (value) => value >= 0 && value <= 1)
  const exponent = numberOption('exponent', 2, (value) => value > 0)
  const boneName = call.options.get('boneName')
  if (boneName !== undefined && (typeof boneName !== 'string' || !boneName.trim())) invalid()
  const settings: Refinement =
    operation === 'simplify'
      ? { operation, tolerance }
      : operation === 'smooth'
        ? { operation, strength }
        : operation === 'remap'
          ? { operation, exponent }
          : { operation }
  const doc = animation(raw)
  if (!doc) invalid()
  const found = findAnimationStrip(doc, stripId)
  if (!found) invalid()
  const action = editableActionFor(doc, found.strip)
  if (!action) invalid()
  const targets =
    boneName === undefined
      ? action.channels
      : action.channels.filter(
          (channel) => channel.kind === 'bone' && channel.boneName === boneName,
        )
  if (!targets.length) invalid()
  let before = 0
  let after = 0
  let changedChannels = 0
  const start = found.strip.sourceInMs
  const end = Math.min(
    found.strip.sourceDurationMs ?? found.strip.sourceOutMs,
    found.strip.sourceOutMs,
  )
  const nextChannels = action.channels.map((channel) => {
    if (!targets.includes(channel)) return channel
    if (!channel.keys.length) invalid()
    let next
    try {
      next = refineChannel(channel, settings, start, end, () => crypto.randomUUID())
    } catch {
      return invalid()
    }
    before += channel.keys.length
    after += next.keys.length
    if (JSON.stringify(next.keys) === JSON.stringify(channel.keys)) return channel
    changedChannels++
    return next
  })
  const report = {
    stripId,
    operation,
    before,
    after,
    changedChannels,
  }
  if (!changedChannels) return { commands: [] as EditCommand[], report }
  const commands: EditCommand[] = []
  if (references(action.id) > 1) {
    commands.push({
      uid,
      operation: 'action_fork',
      args: [crypto.randomUUID()],
      options: { strip: stripId },
    })
  }
  commands.push(
    ...actionDiffCommands(uid, { strip: stripId, scope: 'strip' }, action.channels, nextChannels),
  )
  return { commands, report }
}
