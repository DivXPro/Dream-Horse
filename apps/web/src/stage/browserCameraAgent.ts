import { bytesToBase64 } from '@dreamloom/script-core'
import {
  CameraAgentError, cameraEditorHeader, parseCameraAgentCommand,
} from '@dreamloom/script-core/camera-agent'
import type { CameraAgentRequest } from '../../../desktop/src/camera-protocol.js'
import { runCameraAgentCommand, sequenceCameraAgentCommands, type CameraAgentView } from './cameraAgent.js'
import { createCameraAgentTakeover } from './cameraAgentTakeover.js'

type Editor = {
  dramaId: string
  sceneId: string
  id: string
}

let currentEditor: Editor | undefined

export function browserCameraChatHeaders(dramaId: string, sceneId: string) {
  if (currentEditor?.dramaId === dramaId && currentEditor.sceneId === sceneId) {
    return { [cameraEditorHeader]: currentEditor.id }
  }
}

export function connectBrowserCamera(
  sceneUrl: string,
  scene: { dramaId: string; sceneId: string; name: string },
  getEditor: () => Parameters<typeof runCameraAgentCommand>[0] & {
    flushState(): Promise<void>
    setReadOnly(locked: boolean): Promise<void>
  },
  onTakeover: (locked: boolean) => void,
  render: Pick<CameraAgentView, 'preview' | 'sampleObjects'>,
  releaseRenderer: () => void,
) {
  const resultUrl = new URL(`${sceneUrl}/agent-editor`, location.href)
  if (resultUrl.origin !== location.origin) return
  const socketUrl = new URL(resultUrl)
  socketUrl.protocol = resultUrl.protocol === 'https:' ? 'wss:' : 'ws:'
  let socket: WebSocket
  let reconnect: ReturnType<typeof setTimeout> | undefined
  let disconnect = () => {}
  let closed = false
  let connected = false
  const takeover = createCameraAgentTakeover((locked) => getEditor().setReadOnly(locked), onTakeover, releaseRenderer, render)
  const failExport = async () => { throw new CameraAgentError('EDITOR_UNAVAILABLE') }
  const dispatch = sequenceCameraAgentCommands(async (request, signal) => {
    const editor = getEditor()
    return takeover.run(request.turnId, signal, async (view) => {
      const result = await runCameraAgentCommand(editor, scene, request, failExport, signal, view)
      if (result.type === 'editStage' || result.type === 'createCamera' || result.type === 'updateCamera') {
        await editor.flushState()
      }
      return result
    })
  })

  function connect() {
    const connection = new WebSocket(socketUrl)
    socket = connection
    const commands = new Map<number, AbortController>()
    let editor: Editor | undefined
    const clearConnection = () => {
      if (editor && currentEditor === editor) currentEditor = undefined
      for (const controller of commands.values()) controller.abort()
      commands.clear()
      void takeover.release().catch(() => {})
    }
    disconnect = clearConnection

    const respond = async (request: CameraAgentRequest, editorId: string) => {
      const { id } = request
      if (commands.has(id)) return
      const controller = new AbortController()
      commands.set(id, controller)
      const { signal } = controller
      try {
        const outcome = await (async () => {
          try {
            const command = parseCameraAgentCommand(request.command)
            const result = await dispatch({ ...request, command }, signal)
            if (result.type !== 'previewFrames') return { result }
            const frames = result.frames.map(({ timeMs, data }) => ({ timeMs, data: bytesToBase64(new Uint8Array(data)) }))
            return { result: { ...result, frames } }
          } catch (error) {
            return { error: error instanceof CameraAgentError ? error.code : 'COMMAND_FAILED' }
          }
        })()
        if (!signal.aborted) {
          await fetch(resultUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json', [cameraEditorHeader]: editorId },
            body: JSON.stringify({ id, ...outcome }),
            signal,
          })
        }
      } finally {
        commands.delete(id)
      }
    }

    connection.addEventListener('message', (message: MessageEvent<string>) => {
      if (closed || socket !== connection) return
      const event = JSON.parse(message.data) as
        | { type: 'ready'; editorId: string }
        | { type: 'command'; request: CameraAgentRequest }
        | { type: 'cancel'; id: number }
        | { type: 'turnEnded'; turnId: string }
      if (event.type === 'ready') {
        connected = true
        currentEditor = editor = { dramaId: scene.dramaId, sceneId: scene.sceneId, id: event.editorId }
      } else if (event.type === 'command' && editor) {
        void respond(event.request, editor.id).catch(() => {})
      } else if (event.type === 'cancel') {
        commands.get(event.id)?.abort()
      } else if (event.type === 'turnEnded') {
        void takeover.release(event.turnId).catch(() => {})
      }
    })
    connection.addEventListener('close', () => {
      clearConnection()
      if (!closed && connected) reconnect = setTimeout(connect, 1000)
    })
  }

  connect()
  return () => {
    closed = true
    clearTimeout(reconnect)
    disconnect()
    socket.close()
  }
}
