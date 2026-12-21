import { bytesToBase64 } from '@dreamloom/script-core'
import {
  CameraAgentError, cameraEditorHeader, headlessCameraTools, parseCameraAgentCommand, type CameraAgentResult,
} from '@dreamloom/script-core/camera-agent'
import type { CameraAgentRequest } from '../../../desktop/src/camera-protocol.js'
import { appConfig } from '../config.js'
import { runCameraAgentCommand, type CameraAgentView } from './cameraAgent.js'
import { createCameraAgentTakeover } from './cameraAgentTakeover.js'
import { abortable, createStageRendererFrame } from './isolatedStageRenderer.js'
import type { BrowserStageEditor } from './browserStageEditorFrame.js'

type EditorHandle = Parameters<typeof runCameraAgentCommand>[0] & {
  flushState(): Promise<void>
  setReadOnly(locked: boolean): Promise<void>
}

type AttachedEditor = {
  instance: symbol
  scene: Parameters<typeof runCameraAgentCommand>[1]
  getEditor: () => EditorHandle
  detached: AbortSignal
  takeover: ReturnType<typeof createCameraAgentTakeover>
}

type BrowserCameraConnection = {
  dramaId: string
  announceScene(): void
  ready: Promise<string | undefined>
}

let attachedEditor: AttachedEditor | undefined
let currentConnection: BrowserCameraConnection | undefined

export async function browserCameraChatHeaders(dramaId: string) {
  const connection = currentConnection
  if (connection?.dramaId !== dramaId) return
  let timer: number | undefined
  try {
    const editorId = await Promise.race([
      connection.ready,
      new Promise<undefined>((resolve) => { timer = window.setTimeout(resolve, 750) }),
    ])
    if (editorId && currentConnection === connection) return { [cameraEditorHeader]: editorId }
  } finally {
    window.clearTimeout(timer)
  }
}

export async function dispatchEditor(editor: AttachedEditor, request: CameraAgentRequest, signal: AbortSignal) {
  const active = AbortSignal.any([signal, editor.detached])
  return editor.takeover.run(request.turnId, active, async (view) => {
    const handle = editor.getEditor()
    const result = await runCameraAgentCommand(handle, editor.scene, request, async () => {
      throw new CameraAgentError('EDITOR_UNAVAILABLE')
    }, active, view)
    if (!editor.scene.shared && (result.type === 'editStage' || result.type === 'createCamera' || result.type === 'updateCamera')) {
      await handle.flushState()
    }
    return result
  })
}

export function createBrowserCameraEditor(
  scene: AttachedEditor['scene'],
  getEditor: () => EditorHandle,
  onTakeover: (locked: boolean) => void,
  render: Pick<CameraAgentView, 'preview' | 'sampleObjects'>,
  releaseRenderer: () => void,
) {
  const lifetime = new AbortController()
  const editor: AttachedEditor = {
    instance: Symbol(),
    detached: lifetime.signal,
    scene,
    getEditor,
    takeover: createCameraAgentTakeover((locked) => scene.shared ? Promise.resolve() : getEditor().setReadOnly(locked), onTakeover, releaseRenderer, render),
  }
  return { editor, detach: () => { lifetime.abort(); return editor.takeover.release() } }
}

// Installed only in the dedicated Chromium context created by the Agent Service.
// No URL, message listener, or network endpoint can opt a user tab into this host.
function headlessHost() {
  if (!navigator.webdriver) return
  return (window as Window & {
    dreamloomHeadless?: {
      run?: unknown
      attach(scene: AttachedEditor['scene'], run: (request: CameraAgentRequest, signal: AbortSignal) => Promise<unknown>): void
    }
  }).dreamloomHeadless
}

export function attachBrowserCameraEditor(
  scene: AttachedEditor['scene'],
  getEditor: () => EditorHandle,
  onTakeover: (locked: boolean) => void,
  render: Pick<CameraAgentView, 'preview' | 'sampleObjects'>,
  releaseRenderer: () => void,
) {
  const { editor, detach } = createBrowserCameraEditor(scene, getEditor, onTakeover, render, releaseRenderer)
  const host = headlessHost()
  host?.attach({ dramaId: scene.dramaId, sceneId: scene.sceneId, name: scene.name }, async (request, signal) => {
    try {
      const command = parseCameraAgentCommand(request.command)
      if (!request.turnId || !Object.hasOwn(headlessCameraTools, command.type)) {
        throw new CameraAgentError('COMMAND_FAILED')
      }
      const result = await dispatchEditor(editor, { ...request, command }, signal)
      return { result }
    } catch (error) {
      return error instanceof CameraAgentError ? { error: error.code, pipe: error.pipe } : { error: 'COMMAND_FAILED' }
    } finally {
      await editor.takeover.release(request.turnId)
    }
  })
  attachedEditor = editor
  currentConnection?.announceScene()
  return () => {
    void detach().catch(() => {})
    if (attachedEditor === editor) {
      if (host) delete host.run
      attachedEditor = undefined
      currentConnection?.announceScene()
    }
  }
}

export function connectBrowserCamera(dramaId: string, openScene: (sceneId: string) => void) {
  if (headlessHost()) return
  const resultUrl = new URL(`${appConfig.apiBase.replace(/\/$/, '')}/dramas/${encodeURIComponent(dramaId)}/stage-agent`, location.href)
  if (resultUrl.origin !== location.origin || typeof WebSocket !== 'function') return
  const socketUrl = new URL(resultUrl)
  socketUrl.protocol = resultUrl.protocol === 'https:' ? 'wss:' : 'ws:'
  let reconnect: ReturnType<typeof setTimeout> | undefined
  let close = () => {}
  let stopped = false
  const sceneInstances = new Map<string, { instance: symbol; needsInspect: boolean }>()

  function connect() {
    const socket = new WebSocket(socketUrl)
    const lifetime = new AbortController()
    const commands = new Map<number, { controller: AbortController; turnId: string | undefined }>()
    const sceneChanged = new EventTarget()
    let editorId: string | undefined
    let announcedEditor: AttachedEditor | undefined
    let announcements = Promise.resolve()
    let queue = Promise.resolve()
    let background: {
      instance: symbol
      sceneId: string
      turnId: string | undefined
      editor: BrowserStageEditor
      frame: ReturnType<typeof createStageRendererFrame>
      lifetime: AbortController
    } | undefined
    let resolveReady!: (value?: string) => void
    const connection: BrowserCameraConnection = {
      dramaId,
      announceScene,
      ready: new Promise((resolve) => { resolveReady = resolve }),
    }
    currentConnection = connection

    function currentEditor() {
      return attachedEditor?.scene.dramaId === dramaId ? attachedEditor : undefined
    }

    async function post(body: unknown, signal: AbortSignal) {
      signal.throwIfAborted()
      return fetch(resultUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [cameraEditorHeader]: editorId! },
        body: JSON.stringify(body),
        signal,
      })
    }

    function announceScene() {
      if (!editorId || lifetime.signal.aborted) return
      const editor = currentEditor()
      if (editor && background?.sceneId === editor.scene.sceneId) closeBackground()
      announcements = announcements.then(async () => {
        const response = await post({ type: 'scene', sceneId: editor?.scene.sceneId ?? null }, lifetime.signal)
        if (!response.ok || lifetime.signal.aborted) return
        announcedEditor = editor
        sceneChanged.dispatchEvent(new Event('change'))
      }).catch(() => {})
    }

    function waitForScene(sceneId: string, signal: AbortSignal): Promise<AttachedEditor> {
      signal.throwIfAborted()
      return new Promise((resolve, reject) => {
        const cleanup = () => {
          sceneChanged.removeEventListener('change', onChange)
          signal.removeEventListener('abort', abort)
        }
        const onChange = () => {
          if (announcedEditor?.scene.sceneId !== sceneId || announcedEditor !== currentEditor()) return
          cleanup()
          resolve(announcedEditor)
        }
        const abort = () => {
          cleanup()
          reject(new CameraAgentError('ABORTED'))
        }
        sceneChanged.addEventListener('change', onChange)
        signal.addEventListener('abort', abort, { once: true })
        onChange()
      })
    }

    function closeBackground() {
      const target = background
      if (!target) return
      background = undefined
      target.lifetime.abort()
      try {
        if (target.frame.available()) target.editor.dispose()
      } catch {
      } finally {
        target.frame.dispose()
      }
    }

    async function openBackground(sceneId: string, turnId: string | undefined, signal: AbortSignal) {
      if (background?.sceneId === sceneId && background.turnId === turnId && background.frame.available()) {
        return background.editor.name
      }
      closeBackground()
      signal.throwIfAborted()
      const frame = createStageRendererFrame(signal)
      let editor: BrowserStageEditor | undefined
      try {
        const renderer = await frame.ready
        editor = await abortable(renderer.openBackgroundStage(dramaId, sceneId, signal), signal)
        signal.throwIfAborted()
        if (!frame.available()) throw new CameraAgentError('EDITOR_UNAVAILABLE')
        if (currentEditor()?.scene.sceneId === sceneId) {
          editor.dispose()
          frame.dispose()
          return (await waitForScene(sceneId, signal)).scene.name
        }
        background = { instance: Symbol(), sceneId, turnId, editor, frame, lifetime: new AbortController() }
        return editor.name
      } catch {
        try {
          if (frame.available()) editor?.dispose()
        } catch {
        } finally {
          frame.dispose()
        }
        throw new CameraAgentError(signal.aborted ? 'ABORTED' : 'EDITOR_UNAVAILABLE')
      }
    }

    async function runInEditor(
      request: CameraAgentRequest,
      instance: symbol,
      shared: boolean,
      run: () => Promise<CameraAgentResult>,
    ) {
      if (shared) return run()
      const previous = sceneInstances.get(request.sceneId)
      // 协议 3 的编辑器实例会从头计数，上一实例的版本号可能在当前实例中重复。
      const current = previous?.instance === instance ? previous : { instance, needsInspect: !!previous }
      sceneInstances.set(request.sceneId, current)
      const { type } = request.command
      if (current.needsInspect && (type === 'editStage' || type === 'createCamera' || type === 'updateCamera')) {
        throw new CameraAgentError('REVISION_CONFLICT')
      }
      const result = await run()
      if (result.type === 'inspect') current.needsInspect = false
      return result
    }

    async function dispatch(request: CameraAgentRequest, signal: AbortSignal): Promise<CameraAgentResult> {
      signal.throwIfAborted()
      if (request.dramaId !== dramaId) throw new CameraAgentError('SCENE_MISMATCH')
      const command = parseCameraAgentCommand(request.command)
      const editor = currentEditor()
      if (command.type === 'openStage') {
        if (command.sceneId !== request.sceneId) throw new CameraAgentError('SCENE_MISMATCH')
        if (command.background) {
          if (editor?.scene.sceneId === command.sceneId && editor === announcedEditor) {
            closeBackground()
            return { type: 'openStage', sceneId: command.sceneId, name: editor.scene.name, background: true }
          }
          await editor?.takeover.release(request.turnId)
          const name = await openBackground(command.sceneId, request.turnId, signal)
          return { type: 'openStage', sceneId: command.sceneId, name, background: true }
        }
        closeBackground()
        if (editor?.scene.sceneId !== command.sceneId) {
          if (editor) {
            if (!editor.scene.shared) await editor.getEditor().flushState()
            await editor.takeover.release(request.turnId)
            if (editor !== currentEditor()) throw new CameraAgentError('EDITOR_UNAVAILABLE')
          }
          signal.throwIfAborted()
          openScene(command.sceneId)
        }
        const target = await waitForScene(command.sceneId, signal)
        return { type: 'openStage', sceneId: command.sceneId, name: target.scene.name }
      }
      const parsedRequest = { ...request, command }
      if (editor?.scene.sceneId === request.sceneId && editor === announcedEditor) {
        closeBackground()
        return runInEditor(parsedRequest, editor.instance, !!editor.scene.shared, () => dispatchEditor(editor, parsedRequest, signal))
      }
      const target = background
      if (!target || target.sceneId !== request.sceneId || target.turnId !== request.turnId || !target.frame.available()) {
        throw new CameraAgentError('EDITOR_UNAVAILABLE')
      }
      return runInEditor(parsedRequest, target.instance, target.editor.shared, async () => {
        const active = AbortSignal.any([signal, target.lifetime.signal])
        const cancel = () => { if (background === target) closeBackground() }
        signal.addEventListener('abort', cancel, { once: true })
        try {
          active.throwIfAborted()
          const outcome = await abortable(target.editor.run(parsedRequest, active), active)
          if ('error' in outcome) throw new CameraAgentError(outcome.error, outcome.pipe)
          return outcome.result
        } finally {
          signal.removeEventListener('abort', cancel)
        }
      })
    }

    async function respond(request: CameraAgentRequest, signal: AbortSignal) {
      const outcome = await (async () => {
        try {
          const result = await dispatch(request, signal)
          if (result.type !== 'previewFrames') return { result }
          const frames = result.frames.map(({ timeMs, data }) => ({ timeMs, data: bytesToBase64(new Uint8Array(data)) }))
          return { result: { ...result, frames } }
        } catch (error) {
          if (!(error instanceof CameraAgentError)) return { error: 'COMMAND_FAILED' }
          return { error: error.code, ...(error.pipe && { pipe: error.pipe }) }
        }
      })()
      if (!signal.aborted) await post({ id: request.id, ...outcome }, signal)
    }

    function disconnect() {
      lifetime.abort()
      resolveReady()
      if (currentConnection === connection) currentConnection = undefined
      for (const { controller } of commands.values()) controller.abort()
      commands.clear()
      void currentEditor()?.takeover.release().catch(() => {})
      closeBackground()
    }

    socket.addEventListener('message', (message: MessageEvent<string>) => {
      if (lifetime.signal.aborted) return
      const event = JSON.parse(message.data) as
        | { type: 'ready'; editorId: string }
        | { type: 'command'; request: CameraAgentRequest }
        | { type: 'cancel'; id: number }
        | { type: 'turnEnded'; turnId: string }
      if (event.type === 'ready') {
        editorId = event.editorId
        announceScene()
        void announcements.then(() => resolveReady(lifetime.signal.aborted ? undefined : editorId))
      } else if (event.type === 'command' && editorId) {
        const { request } = event
        if (commands.has(request.id)) return
        const controller = new AbortController()
        commands.set(request.id, { controller, turnId: request.turnId })
        queue = queue.then(async () => {
          if (!controller.signal.aborted) await respond(request, controller.signal)
        }).catch(() => {}).finally(() => commands.delete(request.id))
      } else if (event.type === 'cancel') {
        commands.get(event.id)?.controller.abort()
      } else if (event.type === 'turnEnded') {
        // Revoke both the active dispatch and queued commands before unlocking.
        for (const { controller, turnId } of commands.values()) {
          if (turnId === event.turnId) controller.abort()
        }
        void currentEditor()?.takeover.release(event.turnId).catch(() => {})
        if (background?.turnId === event.turnId) closeBackground()
      }
    })
    socket.addEventListener('close', () => {
      if (lifetime.signal.aborted) return
      disconnect()
      if (!stopped && editorId) reconnect = setTimeout(connect, 1000)
    })
    close = () => {
      disconnect()
      socket.close()
    }
  }

  connect()
  return () => {
    stopped = true
    clearTimeout(reconnect)
    close()
  }
}
