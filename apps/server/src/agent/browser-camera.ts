import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import {
  CameraAgentError, cameraAgentErrorCodes, cameraEditorHeader, parseCameraAgentResult,
  type CameraAgentCommand, type CameraAgentExecutor, type CameraAgentResult, type CameraAgentScope,
} from '@dreamloom/script-core/camera-agent'
import { requireTenant } from '../tenancy.js'

type PendingCommand = {
  command: CameraAgentCommand
  finish(outcome: CameraAgentResult | CameraAgentError): void
}

type Editor = {
  dramaId: string
  userId: string
  sceneId: string
  origin: string
  execute: CameraAgentExecutor
  pending: Map<number, PendingCommand>
}

function localOrigin(request: FastifyRequest) {
  const { host, origin } = request.headers
  if (host && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) && origin === `http://${host}`) {
    return origin
  }
}

export function createBrowserCamera() {
  const editors = new Map<string, Editor>()

  function editorFor(request: FastifyRequest, scope: Pick<CameraAgentScope, 'dramaId' | 'userId'>) {
    const id = request.headers[cameraEditorHeader]
    const editor = typeof id === 'string' ? editors.get(id) : undefined
    if (editor && editor.origin === localOrigin(request) &&
      editor.dramaId === scope.dramaId && editor.userId === scope.userId) return editor
  }

  return {
    bind(request: FastifyRequest, scope: CameraAgentScope) {
      if (requireTenant(request).principal.actorType === 'user') return editorFor(request, scope)?.execute
    },
    register(app: FastifyInstance, scenePath: string, readScene: (dramaId: string, sceneId: string) => Promise<unknown>) {
      const url = `${scenePath}/agent-editor`
      type Params = { dramaId: string; sceneId: string }
      app.get<{ Params: Params }>(url, {
        websocket: true,
        preHandler: async (request, reply) => {
          const { dramaId, role, principal } = requireTenant(request)
          if (!localOrigin(request) || principal.actorType !== 'user' || role === 'viewer') return reply.code(403).send()
          if (!await readScene(dramaId, request.params.sceneId)) return reply.code(404).send()
        },
      }, (socket, request) => {
        const { dramaId, userId } = requireTenant(request)
        const { sceneId } = request.params
        const editorId = randomUUID()
        const pending = new Map<number, PendingCommand>()
        let sequence = 0
        const execute: CameraAgentExecutor = async (command, signal) => {
          if (signal?.aborted) throw new CameraAgentError('ABORTED')
          if (editors.get(editorId)?.execute !== execute || socket.readyState !== socket.OPEN) {
            throw new CameraAgentError('EDITOR_UNAVAILABLE')
          }
          if (command.sceneId !== undefined && command.sceneId !== sceneId) throw new CameraAgentError('SCENE_MISMATCH')
          if (command.type === 'openProductionStage' || command.type === 'previewFrames' ||
            command.type === 'exportStill' || command.type === 'exportVideo') {
            throw new CameraAgentError('EDITOR_UNAVAILABLE')
          }
          const id = ++sequence
          return new Promise((resolve, reject) => {
            function finish(outcome: CameraAgentResult | CameraAgentError) {
              if (!pending.delete(id)) return
              clearTimeout(timer)
              signal?.removeEventListener('abort', abort)
              if (outcome instanceof CameraAgentError) reject(outcome)
              else resolve(outcome)
            }
            function cancel(code: 'ABORTED' | 'EDITOR_UNAVAILABLE' = 'ABORTED') {
              finish(new CameraAgentError(code))
              if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ type: 'cancel', id }))
            }
            const abort = () => cancel()
            const timer = setTimeout(() => cancel('EDITOR_UNAVAILABLE'), 30_000)
            pending.set(id, { command, finish })
            signal?.addEventListener('abort', abort, { once: true })
            socket.send(JSON.stringify({ type: 'command', request: { id, dramaId, sceneId, command } }), (error?: Error) => {
              if (error) finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
            })
          })
        }
        editors.set(editorId, { dramaId, userId, sceneId, origin: localOrigin(request)!, execute, pending })
        const heartbeat = setInterval(() => {
          if (socket.readyState === socket.OPEN) socket.ping()
        }, 25_000)
        socket.on('error', () => socket.terminate())
        socket.once('close', () => {
          clearInterval(heartbeat)
          editors.delete(editorId)
          for (const command of pending.values()) command.finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
        })
        socket.send(JSON.stringify({ type: 'ready', editorId }))
      })

      app.post<{ Params: Params; Body: { id?: number; result?: unknown; error?: unknown } }>(url, (request, reply) => {
        const tenant = requireTenant(request)
        const editor = tenant.principal.actorType === 'user' && editorFor(request, tenant)
        if (!editor || editor.sceneId !== request.params.sceneId) return reply.code(404).send()
        const { id, result, error } = request.body ?? {}
        const pending = typeof id === 'number' ? editor.pending.get(id) : undefined
        if (!pending) return reply.code(404).send()
        try {
          if (error !== undefined) {
            const code = cameraAgentErrorCodes.find((candidate) => candidate === error)
            throw new CameraAgentError(code ?? 'COMMAND_FAILED')
          }
          const parsed = parseCameraAgentResult(result)
          if (parsed.type !== pending.command.type || parsed.sceneId !== editor.sceneId) {
            throw new CameraAgentError('COMMAND_FAILED')
          }
          pending.finish(parsed)
        } catch (cause) {
          pending.finish(cause instanceof CameraAgentError ? cause : new CameraAgentError('COMMAND_FAILED'))
        }
        return reply.code(204).send()
      })
    },
  }
}
