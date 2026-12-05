import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { base64ToBytes } from '@dreamloom/script-core'
import {
  CameraAgentError, cameraAgentErrorCodes, cameraEditorHeader, cameraPreviewLimits, parseCameraAgentResult,
  type CameraAgentCommand, type CameraAgentExecutor, type CameraAgentResult, type CameraAgentScope,
} from '@dreamloom/script-core/camera-agent'
import { z } from 'zod'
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
  bind(lifetime?: AbortSignal): CameraAgentExecutor
  pending: Map<number, PendingCommand>
}

const browserPreview = z.object({
  frames: z.array(z.object({
    timeMs: z.number(),
    data: z.string().max(4 * Math.ceil(cameraPreviewLimits.bytesPerFrame / 3))
      .transform((data) => base64ToBytes(data).buffer),
  }).strict()).min(1).max(cameraPreviewLimits.framesPerCall),
}).passthrough()

function supportsEditorCommand(command: CameraAgentCommand) {
  return command.type !== 'openProductionStage' && command.type !== 'exportStill' &&
    command.type !== 'exportVideo' && command.type !== 'createFormaModel'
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
    bind(request: FastifyRequest, scope: CameraAgentScope, lifetime?: AbortSignal) {
      if (requireTenant(request).principal.actorType === 'user') return editorFor(request, scope)?.bind(lifetime)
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
        let takeover: { id: string; release(): void } | undefined
        const execute = async (command: CameraAgentCommand, signal?: AbortSignal, turnId?: string): Promise<CameraAgentResult> => {
          if (signal?.aborted) throw new CameraAgentError('ABORTED')
          if (!editors.has(editorId) || socket.readyState !== socket.OPEN || (takeover && takeover.id !== turnId)) {
            throw new CameraAgentError('EDITOR_UNAVAILABLE')
          }
          if (command.sceneId !== undefined && command.sceneId !== sceneId) throw new CameraAgentError('SCENE_MISMATCH')
          if (!supportsEditorCommand(command)) throw new CameraAgentError('EDITOR_UNAVAILABLE')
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
            socket.send(JSON.stringify({ type: 'command', request: { id, dramaId, sceneId, turnId, command } }), (error?: Error) => {
              if (error) finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
            })
          })
        }
        function bind(lifetime?: AbortSignal): CameraAgentExecutor {
          if (!lifetime) return (command, signal) => execute(command, signal)
          const id = randomUUID()
          const release = () => {
            if (takeover?.id !== id) return
            takeover = undefined
            lifetime.removeEventListener('abort', release)
            if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ type: 'turnEnded', turnId: id }))
          }
          return async (command, signal) => {
            if (lifetime.aborted || signal?.aborted) throw new CameraAgentError('ABORTED')
            if (socket.readyState === socket.OPEN && !takeover &&
                (command.sceneId === undefined || command.sceneId === sceneId) &&
                supportsEditorCommand(command)) {
              takeover = { id, release }
              lifetime.addEventListener('abort', release, { once: true })
            }
            return execute(command, signal ? AbortSignal.any([signal, lifetime]) : lifetime, id)
          }
        }
        editors.set(editorId, { dramaId, userId, sceneId, origin: localOrigin(request)!, bind, pending })
        const heartbeat = setInterval(() => {
          if (socket.readyState === socket.OPEN) socket.ping()
        }, 25_000)
        socket.on('error', () => socket.terminate())
        socket.once('close', () => {
          clearInterval(heartbeat)
          takeover?.release()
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
          const parsed = parseCameraAgentResult(pending.command.type === 'previewFrames' ? browserPreview.parse(result) : result)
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
