import { randomUUID } from 'node:crypto'
import {
  CameraAgentError, cameraProductionDestinationSchema, cameraProductionReceiptSchema,
  parseCameraAgentCommand, parseCameraAgentResult,
  type CameraAgentCapability, type CameraAgentCommand, type CameraAgentErrorCode,
  type CameraAgentExecutor, type CameraAgentResult, type CameraAgentScope,
  type CameraProductionDestination, type CameraProductionExport, type CameraProductionReceipt, type SaveCameraProductionExport,
} from '@dreamloom/script-core/camera-agent'
import { cameraAgentFailureCode, parseCameraExport } from './camera-protocol.js'

type Address = { turnId: string; id: number }
type Outcome<Value> = { value: Value } | { error: CameraAgentErrorCode; pipe?: CameraAgentError['pipe'] }
export type CameraProcessMessage = Address & (
  | { type: 'camera-command'; command: CameraAgentCommand }
  | { type: 'camera-cancel' }
  | { type: 'camera-result'; outcome: Outcome<CameraAgentResult> }
  | { type: 'camera-save'; target: CameraProductionDestination; output: CameraProductionExport }
  | { type: 'camera-save-cancel' }
  | { type: 'camera-receipt'; outcome: Outcome<CameraProductionReceipt> }
)
type Post = (message: CameraProcessMessage) => void

function addressed(message: unknown): message is CameraProcessMessage {
  return !!message && typeof message === 'object' && 'type' in message &&
    'turnId' in message && typeof message.turnId === 'string' && 'id' in message &&
    typeof message.id === 'number' && Number.isSafeInteger(message.id) && message.id > 0
}

function unpack<Value>(outcome: Outcome<Value>): Value {
  if ('error' in outcome) throw new CameraAgentError(cameraAgentFailureCode(outcome.error), outcome.pipe)
  return outcome.value
}

function isRollExport(command: CameraAgentCommand, target: CameraProductionDestination, kind: CameraProductionExport['kind']) {
  return (command.type === 'exportStill' ? kind === 'image' : command.type === 'exportVideo' && kind === 'video') &&
    'rollId' in command && command.rollId === target.rollId && command.sceneId === target.sceneId
}

type HostCommand = {
  controller: AbortController
  receipt?: (outcome: Outcome<CameraProductionReceipt>) => void
}

export function createCameraProcessHost(post: Post) {
  const turns = new Map<string, { scope: CameraAgentScope; execute: CameraAgentExecutor; commands: Map<number, HostCommand> }>()
  let disconnected = false

  function closeTurn(id: string) {
    const turn = turns.get(id)
    turns.delete(id)
    for (const command of turn?.commands.values() ?? []) command.controller.abort()
  }

  async function dispatch({ turnId, id, command: input }: Address & { command: unknown }): Promise<CameraAgentResult> {
    const turn = turns.get(turnId)
    if (!turn) throw new CameraAgentError('EDITOR_UNAVAILABLE')
    if (turn.commands.has(id)) throw new CameraAgentError('COMMAND_FAILED')
    const command = parseCameraAgentCommand(input)
    const pending: HostCommand = { controller: new AbortController() }
    turn.commands.set(id, pending)
    const save: SaveCameraProductionExport = async (target, { kind, mimeType, fileName, data }, signal) => {
      if (!isRollExport(command, target, kind) || pending.receipt) throw new CameraAgentError('PRODUCTION_DESTINATION_UNAVAILABLE')
      const saving = AbortSignal.any([signal, pending.controller.signal])
      if (saving.aborted) throw new CameraAgentError('ABORTED')
      function cancel() {
        pending.receipt?.({ error: 'ABORTED' })
        if (!disconnected) post({ type: 'camera-save-cancel', turnId, id })
      }
      saving.addEventListener('abort', cancel, { once: true })
      let outcome: Outcome<CameraProductionReceipt>
      try {
        outcome = await new Promise<Outcome<CameraProductionReceipt>>((resolve) => {
          pending.receipt = resolve
          post({ type: 'camera-save', turnId, id, target, output: { kind, mimeType, fileName, data } })
        })
      } finally {
        saving.removeEventListener('abort', cancel)
      }
      const receipt = cameraProductionReceiptSchema.parse(unpack(outcome))
      if (receipt.rollId !== target.rollId) throw new CameraAgentError('PRODUCTION_DESTINATION_UNAVAILABLE')
      return receipt
    }
    try {
      const result = await turn.execute(command, pending.controller.signal,
        'rollId' in command && (command.type === 'exportStill' || command.type === 'exportVideo') && command.rollId ? save : undefined)
      if (pending.controller.signal.aborted) throw new CameraAgentError('ABORTED')
      return result
    } finally {
      turn.commands.delete(id)
      pending.controller.abort()
    }
  }

  return {
    openCameraTurn(scope: CameraAgentScope, execute: CameraAgentExecutor) {
      if (disconnected) return
      const id = randomUUID()
      turns.set(id, { scope, execute, commands: new Map() })
      return { id, close: () => closeTurn(id) }
    },
    isCameraTurnActive(id: string, scope: CameraAgentScope) {
      const bound = turns.get(id)?.scope
      return bound?.dramaId === scope.dramaId && bound.userId === scope.userId && bound.sessionId === scope.sessionId
    },
    async receive(message: unknown) {
      if (disconnected || !addressed(message)) return
      const { turnId, id } = message
      if (message.type === 'camera-command') {
        let outcome: Outcome<CameraAgentResult>
        try {
          outcome = { value: await dispatch(message) }
        } catch (error) {
          outcome = { error: cameraAgentFailureCode(error), ...(error instanceof CameraAgentError && error.pipe && { pipe: error.pipe }) }
        }
        if (!disconnected) post({ type: 'camera-result', turnId, id, outcome })
      } else {
        const pending = turns.get(turnId)?.commands.get(id)
        if (message.type === 'camera-cancel') pending?.controller.abort()
        if (message.type === 'camera-receipt') pending?.receipt?.(message.outcome)
      }
    },
    close() {
      disconnected = true
      for (const id of turns.keys()) closeTurn(id)
    },
  }
}

export function createCameraWorkerClient(post: Post) {
  let sequence = 0
  const commands = new Map<number, {
    turnId: string
    command: CameraAgentCommand
    controller: AbortController
    save?: SaveCameraProductionExport
    finish: (outcome: Outcome<CameraAgentResult>) => void
  }>()

  function forTurn(turnId: string): CameraAgentCapability {
    return () => async (command, signal, save) => {
      if (signal?.aborted) throw new CameraAgentError('ABORTED')
      const id = ++sequence
      const controller = new AbortController()
      const outcome = await new Promise<Outcome<CameraAgentResult>>((resolve) => {
        function cancel() {
          try {
            post({ type: 'camera-cancel', turnId, id })
          } finally {
            finish({ error: 'ABORTED' })
          }
        }
        function finish(value: Outcome<CameraAgentResult>) {
          signal?.removeEventListener('abort', cancel)
          commands.delete(id)
          controller.abort()
          resolve(value)
        }
        commands.set(id, { turnId, command, controller, finish, ...(save && { save }) })
        signal?.addEventListener('abort', cancel, { once: true })
        try {
          post({ type: 'camera-command', turnId, id, command })
        } catch {
          finish({ error: 'EDITOR_UNAVAILABLE' })
        }
      })
      return parseCameraAgentResult(unpack(outcome), command)
    }
  }

  return {
    forTurn,
    async receive(message: unknown) {
      if (!addressed(message)) return
      const { turnId, id } = message
      const pending = commands.get(id)
      if (!pending || pending.turnId !== turnId) return
      if (message.type === 'camera-result') pending.finish(message.outcome)
      if (message.type === 'camera-save-cancel') pending.controller.abort()
      if (message.type !== 'camera-save') return
      let outcome: Outcome<CameraProductionReceipt>
      try {
        const target = cameraProductionDestinationSchema.parse(message.target)
        const { kind, mimeType, fileName, data } = parseCameraExport({ ...message.output, projectId: `stage:${target.sceneId}` })
        if (!pending.save || !isRollExport(pending.command, target, kind)) throw new CameraAgentError('PRODUCTION_DESTINATION_UNAVAILABLE')
        const save = pending.save
        delete pending.save
        outcome = { value: await save(target, { kind, mimeType, fileName, data }, pending.controller.signal) }
      } catch (error) {
        outcome = { error: cameraAgentFailureCode(error) }
      }
      if (!pending.controller.signal.aborted) post({ type: 'camera-receipt', turnId, id, outcome })
    },
  }
}
