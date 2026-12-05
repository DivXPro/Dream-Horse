import {
  CameraAgentError,
  parseCameraAgentCommand,
  parseCameraAgentResult,
  type CameraAgentCommand,
  type CameraAgentErrorCode,
  type CameraAgentExecutor,
  type CameraAgentResult,
  type CameraAgentScope,
  type CameraProductionDestination,
  type SaveCameraProductionExport,
} from '@dreamloom/script-core/camera-agent'
import { randomUUID } from 'node:crypto'
import { rename, rm, writeFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { BrowserWindow, dialog, ipcMain, MenuItem, type BaseWindow, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron'
import {
  backgroundStageParameter,
  cameraAgentFailureCode,
  cameraChannels,
  type CameraAgentRequest,
  type CameraAgentViewState,
  type CameraExportReceipt,
  parseCameraCommand,
  parseCameraEditorMounted,
  parseCameraExport,
  parseCameraSave,
  parseProductionStageReady,
  parseSceneAddress,
  parseSceneClosed,
  type CameraCommand,
  type SceneAddress,
} from './camera-protocol.js'
import { generateFormaModel } from './forma-model.js'
import type { DesktopRuntime } from './runtime.js'

type StoredScene = { id: string; dramaId: string; name: string; state: unknown; revision: number }
type SceneCommit = { id: string; snapshot: string }
type Session = {
  address: SceneAddress
  scene: StoredScene
  pending?: SceneCommit
  destination?: CameraProductionDestination
  revisionOffset: number
  minimumRevision: number
  lastRevision?: { value: number; storageRevision: number }
}
type CameraWindow = {
  hasScene(): boolean
  command(command: CameraCommand): Promise<void>
  bindAgent(scope: CameraAgentScope, lifetime?: AbortSignal): CameraAgentExecutor
}

type PendingAgentCommand = {
  request: CameraAgentRequest
  session: Session
  target: WebContents
  settled: Promise<void>
  startedHostOperation: boolean
  saveProductionExport?: SaveCameraProductionExport
  controller: AbortController
  receipt?: CameraExportReceipt
  finish(outcome: CameraAgentResult | CameraAgentError): void
}

type BackgroundEditor = {
  window: BrowserWindow
  target: WebContents
  session: Session
  ready: Promise<void>
  mounted: boolean
  finish(error?: CameraAgentError): void
}

type PendingProductionOpen = {
  dramaId: string
  destination: CameraProductionDestination
  finish(outcome: Session | CameraAgentError): void
}

function sameDestination(left: CameraProductionDestination | undefined, right: CameraProductionDestination) {
  return left?.sceneId === right.sceneId && left.rollId === right.rollId &&
    left.episodeId === right.episodeId && left.scriptSceneId === right.scriptSceneId
}

function isAgentExport(type: CameraAgentCommand['type']): type is 'exportStill' | 'exportVideo' {
  return type === 'exportStill' || type === 'exportVideo'
}
const windows = new WeakMap<BrowserWindow, CameraWindow>()

export function disposeCameraWindow(win: BrowserWindow): Promise<void> | undefined {
  const camera = windows.get(win)
  if (camera?.hasScene()) return camera.command({ type: 'dispose' })
}

export function bindCameraAgentSession(win: BrowserWindow | null, scope: CameraAgentScope, lifetime?: AbortSignal): CameraAgentExecutor {
  const camera = win && windows.get(win)
  if (!camera) return async () => { throw new CameraAgentError('EDITOR_UNAVAILABLE') }
  return camera.bindAgent(scope, lifetime)
}

function scenePath(address: SceneAddress): string {
  return `/api/dramas/${encodeURIComponent(address.dramaId)}/scenes3d/${encodeURIComponent(address.projectId.slice(6))}`
}

async function sceneRequest(runtime: DesktopRuntime, address: SceneAddress, init?: RequestInit) {
  const headers = new Headers(init?.headers)
  if (runtime.token) headers.set('X-DreamLoom-Local-Token', runtime.token)
  const response = await fetch(new URL(scenePath(address), runtime.origin), { ...init, headers })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
    const message = body?.error?.message ?? 'Camera Studio scene request failed'
    throw new Error(`[${response.status}] ${message}`)
  }
  return response
}

export function attachCameraIpc(win: BrowserWindow, runtime: DesktopRuntime, createBackgroundWindow: () => BrowserWindow) {
  const contents = win.webContents
  let active: Session | undefined
  let visible = false
  let closingVisible = false
  let background: BackgroundEditor | undefined
  let transition: { ready: Promise<void>; finish(): void } | undefined
  let loading = false
  let rendererGeneration = 0
  let writes = Promise.resolve()
  let requestId = 0
  let productionOpen: PendingProductionOpen | undefined
  let disposing: Promise<void> | undefined
  let takeover: { id: string; view: CameraAgentViewState; release(): void } | undefined
  let renderingRequests = 0
  let restoreThrottling = false
  let allowClose = false
  const pending = new Map<number, { type: CameraCommand['type']; target: WebContents; finish(error?: string): void }>()
  const agentCommands = new Map<number, PendingAgentCommand>()
  const handles: string[] = []

  function keepAgentRendering() {
    if (renderingRequests === 0) {
      restoreThrottling = contents.getBackgroundThrottling()
      if (restoreThrottling) contents.setBackgroundThrottling(false)
    }
    renderingRequests += 1
    return () => {
      renderingRequests -= 1
      if (renderingRequests === 0 && restoreThrottling && !contents.isDestroyed()) {
        contents.setBackgroundThrottling(true)
      }
    }
  }

  function rendererRole(event: IpcMainInvokeEvent | IpcMainEvent) {
    const frame = event.senderFrame
    if (frame?.parent !== null) return
    const url = URL.parse(frame.url)
    if (url?.origin !== runtime.origin) return
    const isBackground = url.searchParams.has(backgroundStageParameter)
    if (!isBackground && event.sender === contents) return 'visible'
    if (isBackground && event.sender === background?.target) return 'background'
  }

  type RendererRole = NonNullable<ReturnType<typeof rendererRole>>

  function requireScene(projectId: string, role: RendererRole = 'visible'): Session {
    if (!active || active.address.projectId !== projectId ||
      (role === 'visible' ? !visible : background?.session !== active)) {
      throw new Error('Camera Studio scene is not open')
    }
    return active
  }

  function handle(channel: string, handler: (value: unknown, role: RendererRole, target: WebContents) => unknown,
    allowed: RendererRole | 'both' = 'visible') {
    ipcMain.handle(channel, (event, value: unknown) => {
      const role = rendererRole(event)
      if (!role || (allowed !== 'both' && role !== allowed)) throw new Error('Unknown Camera Studio renderer')
      return handler(value, role, event.sender)
    })
    handles.push(channel)
  }

  function beginTransition(release = () => {}) {
    let resolve!: () => void
    const ready = new Promise<void>((done) => { resolve = done })
    const step = {
      ready,
      finish() {
        if (transition !== step) return
        transition = undefined
        release()
        resolve()
      },
    }
    transition = step
    return step
  }

  function destroyBackground(editor: BackgroundEditor) {
    if (!editor.window.isDestroyed()) editor.window.destroy()
  }

  function drainAgentCommands(target: WebContents) {
    return Promise.all([...agentCommands.values()]
      .filter((pending) => pending.target === target)
      .map(({ settled }) => settled))
  }

  function startBackground(session: Session) {
    if (background) return background
    const window = createBackgroundWindow()
    const target = window.webContents
    let resolve!: () => void
    let reject!: (error: CameraAgentError) => void
    const ready = new Promise<void>((done, fail) => { resolve = done; reject = fail })
    const fail = () => destroyBackground(editor)
    const timeout = setTimeout(fail, 30_000)
    const editor: BackgroundEditor = {
      window, target, session, ready, mounted: false,
      finish(error) {
        clearTimeout(timeout)
        if (error) reject(error)
        else {
          editor.mounted = true
          resolve()
        }
      },
    }
    background = editor
    target.once('render-process-gone', fail)
    window.once('closed', () => {
      if (background === editor) background = undefined
      editor.finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
      for (const pending of agentCommands.values()) {
        if (pending.target === target) pending.finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
      }
      for (const request of pending.values()) {
        if (request.target === target) request.finish('Camera Studio background renderer disconnected')
      }
    })
    const url = new URL(runtime.origin)
    url.searchParams.set(backgroundStageParameter, '1')
    void window.loadURL(url.href).catch(fail)
    return editor
  }

  async function stopBackground() {
    const editor = background
    if (!editor) return
    if (editor.mounted) {
      try {
        await drainAgentCommands(editor.target)
        if (background !== editor) return
        await send({ type: 'dispose' }, editor.target)
      } catch (error) {
        if (background === editor) throw error
      }
    }
    destroyBackground(editor)
  }

  handle(cameraChannels.loadScene, async (value) => {
    const address = parseSceneAddress(value)
    if (loading || visible || disposing) throw new Error('Close the current Camera Studio scene first')
    const step = beginTransition()
    loading = true
    const generation = rendererGeneration
    let loaded = false
    try {
      await stopBackground()
      await writes
      if (active?.pending) await commitSnapshot(active, active.pending)
      const response = await sceneRequest(runtime, address)
      const { scene } = await response.json() as { scene: StoredScene }
      if (generation !== rendererGeneration) throw new Error('Camera Studio renderer disconnected')
      if (active?.address.dramaId === address.dramaId && active.address.projectId === address.projectId) {
        active.scene = scene
      } else {
        takeover?.release()
        active = { address, scene, revisionOffset: 0, minimumRevision: 0 }
      }
      visible = true
      loaded = true
      return { initialState: scene.state, name: scene.name }
    } finally {
      if (generation === rendererGeneration) loading = false
      if (!loaded) step.finish()
    }
  })

  handle(cameraChannels.loadBackgroundScene, () => {
    const editor = background
    if (!editor || editor.session !== active || visible) throw new CameraAgentError('SCENE_NOT_OPEN')
    const { address, scene } = editor.session
    return { ...address, initialState: scene.state, name: scene.name }
  }, 'background')

  handle(cameraChannels.editorMounted, (input, role) => {
    const { projectId, revision } = parseCameraEditorMounted(input)
    const session = requireScene(projectId, role)
    const previous = session.lastRevision
    if (previous) {
      const current = previous.value + (previous.storageRevision === session.scene.revision ? 0 : 1)
      session.revisionOffset = current - revision
      session.minimumRevision = current
    }
    if (role === 'background') background?.finish()
    else if (!closingVisible) transition?.finish()
  }, 'both')

  handle(cameraChannels.sceneReady, (value) => {
    const { projectId, destination } = parseProductionStageReady(value)
    const session = requireScene(projectId)
    if (session.scene.id !== destination.sceneId) throw new CameraAgentError('SCENE_MISMATCH')
    session.destination = destination
    if (productionOpen?.dramaId === session.address.dramaId && sameDestination(destination, productionOpen.destination)) {
      productionOpen.finish(session)
    }
  })

  function openProductionStage(dramaId: string, destination: CameraProductionDestination, signal?: AbortSignal): Promise<Session> {
    if (signal?.aborted) throw new CameraAgentError('ABORTED')
    if (productionOpen || disposing) throw new CameraAgentError('EDITOR_UNAVAILABLE')
    if (visible && active?.address.dramaId === dramaId && sameDestination(active.destination, destination)) return Promise.resolve(active)
    const releaseRendering = keepAgentRendering()
    return new Promise<Session>((resolve, reject) => {
      const abort = () => opening.finish(new CameraAgentError('ABORTED'))
      const timer = setTimeout(() => opening.finish(new CameraAgentError('EDITOR_UNAVAILABLE')), 30_000)
      const opening: PendingProductionOpen = {
        dramaId, destination,
        finish(outcome) {
          clearTimeout(timer)
          signal?.removeEventListener('abort', abort)
          if (productionOpen === opening) productionOpen = undefined
          if (outcome instanceof CameraAgentError) reject(outcome)
          else resolve(outcome)
        },
      }
      productionOpen = opening
      signal?.addEventListener('abort', abort, { once: true })
      try {
        win.webContents.send(cameraChannels.openProductionStage, { dramaId, ...destination })
      } catch {
        opening.finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
      }
    }).finally(releaseRendering)
  }

  async function commitSnapshot(session: Session, commit: SceneCommit) {
    const { address, scene } = session
    // A failed response may arrive after SQLite committed. Retry the same
    // request and key so the host route can replay the recorded revision.
    const response = await sceneRequest(runtime, address, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json-patch+json',
        'If-Match': `"${scene.revision}"`,
        'Idempotency-Key': commit.id,
      },
      body: `[{"op":"replace","path":"","value":${commit.snapshot}}]`,
    })
    const tag = /^"(\d+)"$/.exec(response.headers.get('ETag') ?? '')
    if (!tag || !Number.isSafeInteger(Number(tag[1]))) throw new Error('Invalid Camera Studio scene revision')
    scene.revision = Number(tag[1])
    scene.state = JSON.parse(commit.snapshot)
    delete session.pending
  }

  handle(cameraChannels.saveScene, (value, role) => {
    const { projectId, state } = parseCameraSave(value)
    const session = requireScene(projectId, role)
    const snapshot = JSON.stringify(state)
    const commit = writes.then(async () => {
      if (session !== active) throw new Error('Camera Studio scene has changed')
      if (session.pending) await commitSnapshot(session, session.pending)
      if (snapshot === JSON.stringify(session.scene.state)) return
      session.pending = { id: randomUUID(), snapshot }
      await commitSnapshot(session, session.pending)
    })
    writes = commit.catch(() => {})
    return commit
  }, 'both')

  async function saveExport(
    { fileName, data, extension }: ReturnType<typeof parseCameraExport>,
    verify = () => {},
  ): Promise<CameraExportReceipt> {
    const safeName = basename(fileName, extname(fileName)).replace(/[:*?"<>|]/g, '_')
    const target = await dialog.showSaveDialog(win, {
      defaultPath: `${safeName}.${extension}`,
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    })
    verify()
    if (target.canceled || !target.filePath) return { status: 'canceled' }
    const temporary = `${target.filePath}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, Buffer.from(data), { flag: 'wx' })
      verify()
      await rename(temporary, target.filePath)
      const savedName = basename(target.filePath)
      return /^[^/\\\u0000-\u001f\u007f]{1,255}$/.test(savedName)
        ? { status: 'saved', fileName: savedName }
        : { status: 'saved' }
    } finally {
      await rm(temporary, { force: true })
    }
  }

  handle(cameraChannels.saveExport, async (value) => {
    const output = parseCameraExport(value)
    const session = requireScene(output.projectId)
    await saveExport(output, () => {
      if (!visible || active !== session) throw new Error('Camera Studio scene has changed')
    })
  })

  handle(cameraChannels.saveAgentExport, async (value, _role, target) => {
    if (typeof value !== 'object' || value === null || !('id' in value) ||
        typeof value.id !== 'number' || !('output' in value)) {
      throw new CameraAgentError('COMMAND_FAILED')
    }
    const command = agentCommands.get(value.id)
    if (!command || target !== command.target || active !== command.session || command.startedHostOperation ||
        !isAgentExport(command.request.command.type)) {
      throw new CameraAgentError('COMMAND_FAILED')
    }
    const output = parseCameraExport(value.output)
    const expectedKind = command.request.command.type === 'exportStill' ? 'image' : 'video'
    if (output.projectId !== command.session.address.projectId || output.kind !== expectedKind) {
      throw new CameraAgentError('SCENE_MISMATCH')
    }
    command.startedHostOperation = true
    const destination = command.session.destination
    const { command: exportCommand } = command.request
    if ('rollId' in exportCommand && exportCommand.rollId) {
      if (!destination || destination.rollId !== exportCommand.rollId || !command.saveProductionExport) {
        throw new CameraAgentError('PRODUCTION_DESTINATION_UNAVAILABLE')
      }
      const production = await command.saveProductionExport(destination, output, command.controller.signal)
      command.receipt = { status: 'saved', fileName: output.fileName, production }
      return command.receipt
    }
    const receipt = await saveExport(output, () => {
      if (agentCommands.get(command.request.id) !== command || active !== command.session) {
        throw new CameraAgentError('ABORTED')
      }
    })
    command.receipt = receipt
    return receipt
  }, 'both')

  handle(cameraChannels.generateFormaModel, (value, _role, target) => {
    const pending = typeof value === 'number' ? agentCommands.get(value) : undefined
    const command = pending?.request.command
    if (!pending || pending.target !== target || pending.session !== active || pending.startedHostOperation ||
        command?.type !== 'createFormaModel') {
      throw new CameraAgentError('COMMAND_FAILED')
    }
    pending.startedHostOperation = true
    return generateFormaModel(command.script, pending.controller.signal)
  }, 'both')

  function cancelAgentCommand(pending: PendingAgentCommand, code: CameraAgentErrorCode) {
    pending.finish(new CameraAgentError(code))
    try {
      pending.target.send(cameraChannels.agentCancel, pending.request.id)
    } catch { /* The renderer may disconnect before it receives cancellation. */ }
  }

  handle(cameraChannels.prepareSceneClose, (value) => {
    const { projectId } = parseSceneClosed(value)
    requireScene(projectId)
    if (!closingVisible) {
      closingVisible = true
      beginTransition(keepAgentRendering())
    }
    return drainAgentCommands(contents)
  })

  function finishVisibleClose() {
    closingVisible = false
    transition?.finish()
  }

  handle(cameraChannels.cancelSceneClose, (value) => {
    const { projectId } = parseSceneClosed(value)
    requireScene(projectId)
    if (closingVisible) finishVisibleClose()
  })

  handle(cameraChannels.sceneClosed, async (value, role) => {
    const { projectId } = parseSceneClosed(value)
    requireScene(projectId, role)
    if (role === 'background') {
      if (background) destroyBackground(background)
      return
    }
    await drainAgentCommands(contents)
    await writes
    visible = false
    finishVisibleClose()
    for (const request of pending.values()) {
      if (request.target === contents && request.type === 'dispose') request.finish()
    }
  }, 'both')

  function agentResult(event: IpcMainEvent, id: unknown, response: unknown) {
    if (!rendererRole(event) || typeof id !== 'number') return
    const pending = agentCommands.get(id)
    if (!pending || event.sender !== pending.target) return
    if (active !== pending.session) {
      cancelAgentCommand(pending, 'SCENE_NOT_OPEN')
      return
    }

    const { sceneId, command } = pending.request
    try {
      if (!response || typeof response !== 'object' || !('ok' in response)) {
        throw new CameraAgentError('COMMAND_FAILED')
      }
      if (response.ok === false && 'code' in response) {
        throw new CameraAgentError(cameraAgentFailureCode(response.code))
      }
      if (response.ok !== true || !('result' in response)) throw new CameraAgentError('COMMAND_FAILED')
      const result = parseCameraAgentResult(response.result)
      if (result.type !== command.type || result.sceneId !== sceneId) {
        throw new CameraAgentError('COMMAND_FAILED')
      }
      if (command.type === 'updateCamera' || command.type === 'activateCamera') {
        if (!('objectId' in result) || result.objectId !== command.objectId) {
          throw new CameraAgentError('COMMAND_FAILED')
        }
      }
      if (command.type === 'listResources' && (result.type !== 'listResources' || result.kind !== command.kind)) {
        throw new CameraAgentError('COMMAND_FAILED')
      }
      if (command.type === 'previewFrames') {
        const times = command.timesMs
        if (result.type !== 'previewFrames' || (command.cameraId && result.cameraId !== command.cameraId) ||
          result.frames.length !== (times?.length ?? 1) ||
          (times && result.frames.some(({ timeMs }, index) => Math.abs(times[index]! - timeMs) > 1e-6))) {
          throw new CameraAgentError('COMMAND_FAILED')
        }
      }
      if (command.type === 'editStage') {
        const operation = command.operation
        if (result.type !== 'editStage' || result.operation.type !== operation.type ||
          ('objectId' in operation && (!('objectId' in result.operation) || result.operation.objectId !== operation.objectId))) {
          throw new CameraAgentError('COMMAND_FAILED')
        }
      }
      if (isAgentExport(command.type)) {
        // Main returns the receipt only after the file or production node is saved.
        if (!pending.receipt) throw new CameraAgentError('COMMAND_FAILED')
        pending.finish(parseCameraAgentResult({ type: command.type, sceneId, ...pending.receipt }))
      } else {
        const view = takeover?.id === pending.request.turnId ? takeover?.view : undefined
        if (view) {
          if (result.type === 'activateCamera') view.cameraId = result.objectId
          if (result.type === 'editStage' && result.operation.type === 'seekTimeline') {
            view.timeSeconds = result.operation.timeSeconds
          }
          if (command.type === 'previewFrames' && command.view) {
            view.previewView = command.view
            delete view.cameraId
          }
        }
        if ('revision' in result) {
          result.revision += pending.session.revisionOffset
          pending.session.lastRevision = { value: result.revision, storageRevision: pending.session.scene.revision }
        }
        pending.finish(result)
      }
    } catch (error) {
      pending.finish(error instanceof CameraAgentError ? error : new CameraAgentError('COMMAND_FAILED'))
    }
  }

  function waitForRenderer(ready: Promise<void>, signal?: AbortSignal) {
    if (!signal) return ready
    if (signal.aborted) return Promise.reject(new CameraAgentError('ABORTED'))
    return new Promise<void>((resolve, reject) => {
      const abort = () => reject(new CameraAgentError('ABORTED'))
      signal.addEventListener('abort', abort, { once: true })
      void ready.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    })
  }

  async function executeAgent(
    session: Session | undefined,
    scope: CameraAgentScope,
    command: CameraAgentCommand,
    signal?: AbortSignal,
    saveProductionExport?: SaveCameraProductionExport,
    turnId?: string,
    reserve?: () => void,
  ): Promise<CameraAgentResult> {
    if (!session || session.address.dramaId !== scope.dramaId) {
      throw new CameraAgentError('SCENE_NOT_OPEN')
    }
    const { id: sceneId } = session.scene
    let target: WebContents
    while (true) {
      if (signal?.aborted) throw new CameraAgentError('ABORTED')
      if (!active || disposing) throw new CameraAgentError('SCENE_NOT_OPEN')
      if (active !== session || (command.sceneId !== undefined && command.sceneId !== sceneId)) {
        throw new CameraAgentError('SCENE_MISMATCH')
      }
      if (takeover && takeover.id !== turnId) throw new CameraAgentError('EDITOR_UNAVAILABLE')
      if (transition) {
        await waitForRenderer(transition.ready, signal)
        continue
      }
      if (visible) {
        target = contents
        break
      }
      const editor = startBackground(session)
      if (editor.mounted) {
        target = editor.target
        break
      }
      await waitForRenderer(editor.ready, signal)
    }
    if (isAgentExport(command.type) && 'rollId' in command && command.rollId &&
        (session.destination?.rollId !== command.rollId || !saveProductionExport)) {
      throw new CameraAgentError('PRODUCTION_DESTINATION_UNAVAILABLE')
    }
    if ('expectedRevision' in command && command.expectedRevision !== undefined) {
      if (command.expectedRevision < session.minimumRevision) throw new CameraAgentError('REVISION_CONFLICT')
      command = { ...command, expectedRevision: command.expectedRevision - session.revisionOffset }
    }
    reserve?.()
    const id = ++requestId
    const releaseRendering = target === contents ? keepAgentRendering() : () => {}
    return new Promise<CameraAgentResult>((resolve, reject) => {
      const timeout = isAgentExport(command.type) ? 15 * 60_000 : command.type === 'createFormaModel' ? 60_000 : 30_000
      const onAbort = () => cancelAgentCommand(pending, 'ABORTED')
      const timer = setTimeout(() => cancelAgentCommand(pending, 'EDITOR_UNAVAILABLE'), timeout)
      let settle!: () => void
      const pending: PendingAgentCommand = {
        request: {
          id, dramaId: scope.dramaId, sceneId, command,
          ...(turnId && { turnId, view: { ...takeover?.view, timeSeconds: takeover?.view.timeSeconds ?? 0 } }),
        },
        session, target,
        settled: new Promise<void>((resolve) => { settle = resolve }),
        startedHostOperation: false,
        controller: new AbortController(),
        ...(saveProductionExport ? { saveProductionExport } : {}),
        finish(outcome) {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          agentCommands.delete(id)
          settle()
          if (outcome instanceof CameraAgentError) {
            pending.controller.abort()
            reject(outcome)
          }
          else resolve(outcome)
        },
      }
      agentCommands.set(id, pending)
      signal?.addEventListener('abort', onAbort, { once: true })
      try {
        target.send(cameraChannels.agentCommand, pending.request)
      } catch {
        pending.finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
      }
    }).finally(releaseRendering)
  }

  const commandResult = (event: IpcMainEvent, id: unknown, error: unknown) => {
    if (rendererRole(event) && typeof id === 'number' && (error === undefined || typeof error === 'string')) {
      const request = pending.get(id)
      if (request?.target === event.sender) request.finish(error)
    }
  }

  function send(input: CameraCommand, target = contents): Promise<void> {
    const command = parseCameraCommand(input)
    return new Promise((resolve, reject) => {
      const id = ++requestId
      const timer = setTimeout(
        () => pending.get(id)?.finish('Camera Studio did not respond'),
        command.type === 'startVideo' || command.type === 'captureStill' ? 15 * 60_000 : 30_000,
      )
      pending.set(id, { type: command.type, target, finish(error) {
        clearTimeout(timer)
        pending.delete(id)
        if (error !== undefined) reject(new Error(error))
        else resolve()
      } })
      try {
        target.send(cameraChannels.command, id, command)
      } catch (error) {
        pending.get(id)?.finish(String(error))
      }
    })
  }

  const camera: CameraWindow = {
    bindAgent(scope, lifetime) {
      const generation = rendererGeneration
      const turnId = lifetime && randomUUID()
      let session = active
      function release() {
        if (!turnId || takeover?.id !== turnId) return
        takeover = undefined
        lifetime?.removeEventListener('abort', release)
        for (const pending of agentCommands.values()) {
          if (pending.request.turnId === turnId) cancelAgentCommand(pending, 'ABORTED')
        }
        try {
          const target = visible ? contents : background?.target
          target?.send(cameraChannels.agentTurnEnded, turnId)
        } catch {}
      }
      function reserve() {
        if (!turnId || takeover) return
        takeover = { id: turnId, release, view: { timeSeconds: 0 } }
        lifetime?.addEventListener('abort', release, { once: true })
      }
      return async (input, signal, saveProductionExport) => {
        if (generation !== rendererGeneration) throw new CameraAgentError('EDITOR_UNAVAILABLE')
        const command = parseCameraAgentCommand(input)
        if (lifetime?.aborted) throw new CameraAgentError('ABORTED')
        if (command.type !== 'openProductionStage') {
          const abort = lifetime && signal ? AbortSignal.any([lifetime, signal]) : lifetime ?? signal
          return executeAgent(session, scope, command, abort, saveProductionExport, turnId, reserve)
        }
        if (active !== session) throw new CameraAgentError('SCENE_MISMATCH')
        if (takeover && takeover.id !== turnId) throw new CameraAgentError('EDITOR_UNAVAILABLE')
        const { type, name: _name, ...destination } = command
        if (!sameDestination(session?.destination, destination)) release()
        session = await openProductionStage(scope.dramaId, destination, signal)
        if (signal?.aborted) throw new CameraAgentError('ABORTED')
        return { type, name: session.scene.name, ...destination }
      }
    },
    hasScene: () => visible || loading || active !== undefined || disposing !== undefined,
    command(command) {
      if (command.type !== 'dispose') return visible ? send(command) : Promise.resolve()
      disposing ??= Promise.resolve().then(async () => {
        for (const pending of agentCommands.values()) cancelAgentCommand(pending, 'ABORTED')
        takeover?.release()
        if (closingVisible) await transition?.ready
        if (visible || loading) {
          const restore = keepAgentRendering()
          try { await send(command) } finally { restore() }
        }
        await stopBackground()
        await writes
        if (active?.pending) await commitSnapshot(active, active.pending)
        active = undefined
      }).finally(() => { disposing = undefined })
      return disposing
    },
  }
  windows.set(win, camera)
  ipcMain.on(cameraChannels.commandResult, commandResult)
  ipcMain.on(cameraChannels.agentResult, agentResult)

  win.on('close', (event) => {
    if (allowClose || !camera.hasScene()) return
    event.preventDefault()
    if (disposing) return
    void camera.command({ type: 'dispose' }).then(() => {
      allowClose = true
      win.close()
    }).catch((error: unknown) => console.error('[camera-studio] window close failed:', error))
  })

  const clearPending = () => {
    rendererGeneration++
    takeover?.release()
    loading = false
    visible = false
    active = undefined
    finishVisibleClose()
    if (background) destroyBackground(background)
    productionOpen?.finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
    for (const request of pending.values()) request.finish('Camera Studio renderer disconnected')
    for (const pending of agentCommands.values()) pending.finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
  }
  win.webContents.on('render-process-gone', clearPending)
  win.webContents.on('did-navigate', clearPending)
  win.once('closed', () => {
    clearPending()
    for (const channel of handles) ipcMain.removeHandler(channel)
    ipcMain.removeListener(cameraChannels.commandResult, commandResult)
    ipcMain.removeListener(cameraChannels.agentResult, agentResult)
    windows.delete(win)
  })
}

export type CameraMenuItemCopy = {
  title: string
  closeScene: string
  exportImage: string
  exportVideo: string
}

export function createCameraMenuItem(copy: CameraMenuItemCopy) {
  // Native commands only address the active scene in the focused window.
  function action(command: CameraCommand) {
    return (_item: MenuItem, win?: BaseWindow) => {
      const camera = win instanceof BrowserWindow ? windows.get(win) : undefined
      if (!camera?.hasScene()) return
      void camera.command(command).catch((error: unknown) => console.error('[camera-studio] command failed:', error))
    }
  }
  return new MenuItem({
    id: 'camera-studio',
    label: copy.title,
    submenu: [
      { id: 'camera-close', label: copy.closeScene, click: action({ type: 'close' }) },
      { id: 'camera-export-image', label: copy.exportImage, click: action({ type: 'captureStill' }) },
      { id: 'camera-export-video', label: copy.exportVideo, click: action({ type: 'startVideo' }) },
      { type: 'separator' },
      { id: 'camera-locale-zh', label: '简体中文', click: action({ type: 'setLocale', locale: 'zh-CN' }) },
      { id: 'camera-locale-en', label: 'English', click: action({ type: 'setLocale', locale: 'en' }) },
      { id: 'camera-locale-ja', label: '日本語', click: action({ type: 'setLocale', locale: 'ja' }) },
    ],
  })
}
