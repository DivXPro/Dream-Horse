import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { base64ToBytes } from '@dreamloom/script-core'
import {
  CameraAgentError, cameraAgentErrorCodes, cameraAgentInputs, cameraCommandTimeoutMs, cameraEditorHeader, cameraPreviewLimits, observationLimits, parseCameraAgentResult,
  type CameraAgentCommand, type CameraAgentExecutor, type CameraAgentResult, type CameraAgentScope,
} from '@dreamloom/script-core/camera-agent'
import { z } from 'zod'
import { requireTenant } from '../tenancy.js'

type PendingCommand = {
  background: boolean
  command: CameraAgentCommand
  sceneId: string
  finish(outcome: CameraAgentResult | CameraAgentError): void
}

type Editor = {
  dramaId: string
  userId: string
  sceneId: string | null
  origin: string
  sceneAnnouncement: number
  bind(lifetime?: AbortSignal): CameraAgentExecutor
  pending: Map<number, PendingCommand>
}

const browserPreview = (command: Extract<CameraAgentCommand, { type: 'previewFrames' }>) => {
  const limits = command.observe ? observationLimits(command.quality) : cameraPreviewLimits
  return z.object({
    frames: z.array(z.object({
      timeMs: z.number(),
      data: z.string().max(4 * Math.ceil(limits.bytesPerFrame / 3))
        .transform((data) => base64ToBytes(data).buffer),
    }).strict()).min(1).max(limits.framesPerCall),
  }).passthrough()
}

function supportsEditorCommand(command: CameraAgentCommand) {
  return command.type !== 'openProductionStage' && command.type !== 'exportStill' &&
    command.type !== 'exportVideo'
}

function sameOrigin(request: FastifyRequest) {
  const { host, origin } = request.headers
  const site = request.headers['sec-fetch-site']
  if (!origin || !host || (site !== undefined && site !== 'same-origin')) return
  const url = URL.parse(origin)
  if (url?.host === host && url.origin === origin && (url.protocol === 'https:' || url.protocol === 'http:')) return origin
}

const sceneAnnouncement = z.object({ type: z.literal('scene'), sceneId: cameraAgentInputs.openStage.shape.sceneId.nullable() }).strict()

export function createBrowserCamera() {
  const editors = new Map<string, Editor>()

  function editorFor(request: FastifyRequest, scope: Pick<CameraAgentScope, 'dramaId' | 'userId'>) {
    const id = request.headers[cameraEditorHeader]
    const editor = typeof id === 'string' ? editors.get(id) : undefined
    if (editor && editor.origin === sameOrigin(request) &&
      editor.dramaId === scope.dramaId && editor.userId === scope.userId) return editor
  }

  return {
    bind(request: FastifyRequest, scope: CameraAgentScope, lifetime?: AbortSignal) {
      const tenant = requireTenant(request)
      if (tenant.role !== 'viewer' && tenant.principal.actorType === 'user') return editorFor(request, scope)?.bind(lifetime)
    },
    register(app: FastifyInstance, readScene: (dramaId: string, sceneId: string) => Promise<{ collaboration: boolean; legacy: boolean } | undefined>) {
      const url = '/api/dramas/:dramaId/stage-agent'
      type Params = { dramaId: string }
      app.get<{ Params: Params }>(url, {
        websocket: true,
        preHandler: async (request, reply) => {
          const { role, principal } = requireTenant(request)
          if (!sameOrigin(request) || principal.actorType !== 'user' || role === 'viewer') return reply.code(403).send()
        },
      }, (socket, request) => {
        const { dramaId, userId } = requireTenant(request)
        const editorId = randomUUID()
        const pending = new Map<number, PendingCommand>()
        let sequence = 0
        let takeover: { id: string; release(): void } | undefined
        function available(turnId?: string) {
          return editors.get(editorId) === editor && socket.readyState === socket.OPEN && (!takeover || takeover.id === turnId)
        }
        function execute(command: CameraAgentCommand, sceneId: string, background: boolean, signal: AbortSignal | undefined, turnId: string | undefined): Promise<CameraAgentResult> {
          if (signal?.aborted) throw new CameraAgentError('ABORTED')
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
            const timer = setTimeout(() => cancel('EDITOR_UNAVAILABLE'), cameraCommandTimeoutMs(command))
            pending.set(id, { command, sceneId, background, finish })
            signal?.addEventListener('abort', abort, { once: true })
            socket.send(JSON.stringify({ type: 'command', request: { id, dramaId, sceneId, turnId, command } }), (error?: Error) => {
              if (error) finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
            })
          })
        }
        function bind(lifetime?: AbortSignal): CameraAgentExecutor {
          const id = lifetime ? randomUUID() : undefined
          let boundSceneId = editor.sceneId
          let background = false
          let queue = Promise.resolve()
          const release = () => {
            if (takeover?.id !== id) return
            takeover = undefined
            lifetime?.removeEventListener('abort', release)
            if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ type: 'turnEnded', turnId: id }))
          }
          const run: CameraAgentExecutor = async (command, signal) => {
            const abort = signal && lifetime ? AbortSignal.any([signal, lifetime]) : signal ?? lifetime
            if (abort?.aborted) throw new CameraAgentError('ABORTED')
            if (!available(id) || !supportsEditorCommand(command)) throw new CameraAgentError('EDITOR_UNAVAILABLE')
            const target = command.sceneId ?? boundSceneId
            if (!target) throw new CameraAgentError('SCENE_NOT_OPEN')
            const scene = await readScene(dramaId, target)
            if (!scene) throw new CameraAgentError('SCENE_NOT_FOUND')
            if (scene.collaboration && scene.legacy) throw new CameraAgentError('EDITOR_UNAVAILABLE')
            if (abort?.aborted) throw new CameraAgentError('ABORTED')
            if (!available(id)) throw new CameraAgentError('EDITOR_UNAVAILABLE')
            if (!command.sceneId && !background && editor.sceneId !== target) throw new CameraAgentError('SCENE_MISMATCH')
            const select = background || target !== boundSceneId || editor.sceneId !== target
            if (!id && (select || (command.type === 'openStage' && command.background))) {
              throw new CameraAgentError('EDITOR_UNAVAILABLE')
            }
            if (id && !takeover) {
              takeover = { id, release }
              lifetime?.addEventListener('abort', release, { once: true })
            }
            if (command.type === 'openStage' || select) {
              const open = command.type === 'openStage' ? command : { type: 'openStage' as const, sceneId: target, background: true }
              const result = await execute(open, target, !!open.background, abort, id)
              boundSceneId = target
              background = !!open.background && editor.sceneId !== target
              if (command.type === 'openStage') return result
            }
            return execute(command, target, background, abort, id)
          }
          return (command, signal) => {
            const next = queue.then(() => run(command, signal))
            queue = next.then(() => {}, () => {})
            return next
          }
        }
        const editor: Editor = { dramaId, userId, sceneId: null, origin: sameOrigin(request)!, sceneAnnouncement: 0, bind, pending }
        editors.set(editorId, editor)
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

      app.post<{ Params: Params; Body: { type?: unknown; id?: number; result?: unknown; error?: unknown; pipe?: unknown } }>(url, {
        bodyLimit: 4 * Math.ceil(observationLimits('high').bytesPerFrame / 3) + 4096,
      }, async (request, reply) => {
        const tenant = requireTenant(request)
        const editor = tenant.role !== 'viewer' && tenant.principal.actorType === 'user' && editorFor(request, tenant)
        if (!editor) return reply.code(404).send()
        if (request.body?.type === 'scene') {
          const announced = sceneAnnouncement.safeParse(request.body)
          if (!announced.success) return reply.code(400).send()
          const { sceneId } = announced.data
          const sequence = ++editor.sceneAnnouncement
          if (sceneId && !await readScene(tenant.dramaId, sceneId)) return reply.code(404).send()
          if (sequence !== editor.sceneAnnouncement) return reply.code(409).send()
          editor.sceneId = sceneId
          return reply.code(204).send()
        }
        const { id, result, error } = request.body ?? {}
        const pending = typeof id === 'number' ? editor.pending.get(id) : undefined
        if (!pending) return reply.code(404).send()
        try {
          if (error !== undefined) {
            const code = cameraAgentErrorCodes.find((candidate) => candidate === error)
            throw new CameraAgentError(code ?? 'COMMAND_FAILED', request.body.pipe)
          }
          const parsed = parseCameraAgentResult(pending.command.type === 'previewFrames' ? browserPreview(pending.command).parse(result) : result, pending.command)
          if (parsed.type !== pending.command.type || parsed.sceneId !== pending.sceneId) {
            throw new CameraAgentError('COMMAND_FAILED')
          }
          if (parsed.type === 'openStage' && !!parsed.background !== pending.background) {
            throw new CameraAgentError('COMMAND_FAILED')
          }
          if (!pending.background && editor.sceneId !== pending.sceneId) return reply.code(409).send()
          pending.finish(parsed)
        } catch (cause) {
          pending.finish(cause instanceof CameraAgentError ? cause : new CameraAgentError('COMMAND_FAILED'))
        }
        return reply.code(204).send()
      })
    },
  }
}
