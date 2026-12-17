import { CameraAgentError, type CameraAgentResult } from '@dreamloom/script-core'
import type { CameraAgentRequest, CameraIpc } from '../../../desktop/src/camera-protocol.js'
import { sequenceCameraAgentCommands } from './cameraAgent.js'

export function listenForDesktopCameraAgent(
  ipc: CameraIpc,
  execute: (request: CameraAgentRequest, signal: AbortSignal) => Promise<CameraAgentResult>,
  releaseTurn: (turnId: string) => void,
) {
  const dispatch = sequenceCameraAgentCommands(execute)
  const requests = new Map<number, { turnId: string | undefined; controller: AbortController; done: Promise<CameraAgentResult> }>()
  const stopCommands = ipc.onAgentCommand(async (request) => {
    if (requests.has(request.id)) throw new CameraAgentError('COMMAND_FAILED')
    const controller = new AbortController()
    const done = dispatch(request, controller.signal)
    requests.set(request.id, { turnId: request.turnId, controller, done })
    try {
      return await done
    } catch (error) {
      // Electron contextBridge discards custom fields on rejected Error objects.
      if (error instanceof CameraAgentError && error.pipe) return { error: error.code, pipe: error.pipe }
      throw error
    } finally {
      requests.delete(request.id)
    }
  })
  const stopCancel = ipc.onAgentCancel((id) => requests.get(id)?.controller.abort())

  function cancel(turnId?: string) {
    for (const request of requests.values()) {
      if (turnId === undefined || request.turnId === turnId) request.controller.abort()
    }
  }

  const stopTurn = ipc.onAgentTurnEnded((id) => {
    cancel(id)
    releaseTurn(id)
  })

  return {
    cancel,
    async drain() {
      await Promise.allSettled([...requests.values()].map(({ done }) => done))
    },
    dispose() {
      stopCommands()
      stopCancel()
      stopTurn()
      cancel()
    },
  }
}
