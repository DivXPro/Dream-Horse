import type { EditCommand } from '@dreamerbird/workbench/collaboration'
import { channelId, sameKeyTime, type ActionEditorKey, type ActionEditorChannelRef } from '@camera-sdk/actionEditor/keys.js'
import { animation } from '@camera-sdk/collaboration/domainAnimation.js'
import { findAnimationStrip } from '@camera-sdk/animationStrips/model.js'
import { CameraAgentError, type CameraAgentCommand } from '@dreamloom/script-core'

type Operation = Extract<Extract<CameraAgentCommand, { type: 'editStage' }>['operation'],
  { type: 'setActionCurve' | 'setActionKeyframe' | 'moveActionKeyframe' | 'deleteActionKeyframe' | 'editActionKeys' }>
const invalid = (): never => { throw new CameraAgentError('INVALID_STAGE_EDIT') }

function components(value: ActionEditorKey['value']): number[][] {
  if ('position' in value) return [...components(value.position), ...components(value.quaternion), ...components(value.scale)]
  return ['w' in value ? [value.x, value.y, value.z, value.w] : [value.x, value.y, value.z]]
}

export function sharedActionCommands(uid: string, raw: unknown, op: Operation, fps: number) {
  const doc = animation(raw)
  const found = doc && findAnimationStrip(doc, op.clipId)
  const action = doc?.actions?.find(item => item.id === found?.strip.actionId)
  if (!action) return invalid()
  const commands: EditCommand[] = []
  const options = { strip: op.clipId, ...(op.scope && { scope: op.scope }) }
  function key(channel: ActionEditorChannelRef, timeMs: number) {
    return action?.channels.find(c => channelId(c) === channelId(channel))?.keys.find(k => sameKeyTime(k.timeMs, timeMs))
  }
  function write(channel: string, timeMs: number, value: ActionEditorKey['value'], existing?: ActionEditorKey, copy?: ActionEditorKey) {
    const source = existing ?? copy
    commands.push({
      uid, operation: 'action_key', args: [channel, timeMs / 1000, ...components(value)],
      options: {
        ...options, ...(!existing && { keyId: crypto.randomUUID() }),
        ...(source?.interpolation && { interpolation: source.interpolation }),
        ...(source?.handles && { handles: source.handles }),
        ...(source?.componentCurves && { componentCurves: JSON.stringify(source.componentCurves) }),
      },
    })
  }
  if (op.type === 'setActionCurve') {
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
    const first = Math.min(...op.keys.map(k => k.timeMs))
    const moving = edit.kind === 'move' || edit.kind === 'scale'
    const steps = op.keys.map(({ channel, timeMs }) => {
      const current = key(channel, timeMs)
      if (!current) return invalid()
      const destination = edit.kind === 'delete' ? timeMs : edit.kind === 'scale'
        ? edit.pivotMs + (timeMs - edit.pivotMs) * edit.factor
        : edit.kind === 'copy' ? edit.toTimeMs + timeMs - first : timeMs + edit.deltaMs
      const to = op.snapToFrame ? Math.round(destination * fps / 1000) * 1000 / fps : destination
      return { channel: channelId(channel), current, timeMs, to }
    })
    // Move away from occupied slots first, so a shift by one frame is atomic.
    if (moving) steps.sort((a, b) => Math.sign(a.to - a.timeMs) - Math.sign(b.to - b.timeMs) ||
      (a.to > a.timeMs ? b.timeMs - a.timeMs : a.timeMs - b.timeMs))
    for (const { channel, current, timeMs, to } of steps) {
      if (edit.kind === 'delete') commands.push({ uid, operation: 'action_delete', args: [channel, timeMs / 1000], options })
      else if (!moving) write(channel, to, current.value, undefined, current)
      else if (!sameKeyTime(to, timeMs)) commands.push({ uid, operation: 'action_move', args: [channel, timeMs / 1000, to / 1000], options })
    }
  } else {
    const args = [channelId(op.channel), op.timeMs / 1000]
    if (op.type === 'moveActionKeyframe') commands.push({ uid, operation: 'action_move', args: [...args, op.toTimeMs / 1000], options })
    else commands.push({ uid, operation: 'action_delete', args, options })
  }
  if (!commands.length) return invalid()
  return { commands, actionId: action.id }
}
