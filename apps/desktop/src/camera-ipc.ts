import {
  CameraAgentError,
  cameraCommandTimeoutMs,
  parseCameraAgentCommand,
  matchesStageEdit,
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
import { app, BrowserWindow, dialog, ipcMain, MenuItem, type BaseWindow, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron'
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
  type CameraSceneSnapshot,
  type SceneAddress,
} from './camera-protocol.js'
import type { DesktopRuntime } from './runtime.js'

type StoredScene = Omit<CameraSceneSnapshot, 'initialState'> & { id: string; dramaId: string; state: unknown }

function sceneSnapshot(scene: StoredScene): CameraSceneSnapshot {
  return {
    initialState: scene.state, name: scene.name, revision: scene.revision,
    ...(scene.protocol !== undefined && { protocol: scene.protocol }),
    ...(scene.canEdit !== undefined && { canEdit: scene.canEdit }),
    ...(scene.collaboration !== undefined && { collaboration: scene.collaboration }),
    ...(scene.coverVersion && { coverVersion: scene.coverVersion, coverLocked: !!scene.coverLocked }),
  }
}

function isSceneReadOnly(scene: StoredScene) {
  return scene.canEdit === false || (scene.collaboration && scene.protocol !== 4)
}
type SceneCommit = { id: string; snapshot: string }
type Session = {
  address: SceneAddress
  scene: StoredScene
  writes: Promise<void>
  boundTurns: number
  keepBackgroundWarm?: boolean
  background?: BackgroundEditor
  takeover?: { id: string; view: CameraAgentViewState; release(): void }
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
  destination?: CameraProductionDestination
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
  reclaimTimer?: ReturnType<typeof setTimeout>
  closeFailures: number
  stopping?: Promise<void>
  finish(error?: CameraAgentError): void
}

const backgroundIdleMs = 30_000
const backgroundCloseRetryMs = 5_000
const backgroundCloseAttempts = 3

class CameraCommandTimeout extends Error {}
class SceneRequestError extends Error {
  constructor(readonly status: number, message: string) { super(`[${status}] ${message}`) }
}

type PendingStageOpen = {
  dramaId: string
  sceneId: string
  destination?: CameraProductionDestination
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
    throw new SceneRequestError(response.status, message)
  }
  return response
}

async function loadStoredScene(runtime: DesktopRuntime, address: SceneAddress, signal?: AbortSignal): Promise<StoredScene> {
  const response = await sceneRequest(runtime, address, signal ? { signal } : undefined)
  const { scene, protocol, canEdit, collaboration } = await response.json() as {
    scene: StoredScene; protocol?: 3 | 4; canEdit?: boolean; collaboration?: boolean
  }
  return {
    ...scene,
    ...(protocol !== undefined && { protocol }),
    ...(canEdit !== undefined && { canEdit }),
    ...(collaboration !== undefined && { collaboration }),
  }
}

export function attachCameraIpc(win: BrowserWindow, runtime: DesktopRuntime, createBackgroundWindow: () => BrowserWindow) {
  const contents = win.webContents
  let active: Session | undefined
  let visible = false
  let closingVisible = false
  const scenes = new Map<string, Session>()
  const backgrounds = new Map<WebContents, BackgroundEditor>()
  let transition: { key: string; ready: Promise<void>; finish(): void } | undefined
  let loading = false
  let rendererGeneration = 0
  let requestId = 0
  let stageOpen: PendingStageOpen | undefined
  let disposing: Promise<void> | undefined
  let renderingRequests = 0
  let restoreThrottling = false
  let allowClose = false
  const pending = new Map<number, {
    type: CameraCommand['type']
    target: WebContents
    confirmSaved?: (writes: Promise<void>) => void
    finish(error?: Error): void
  }>()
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
    if (isBackground && backgrounds.has(event.sender)) return 'background'
  }

  type RendererRole = NonNullable<ReturnType<typeof rendererRole>>

  const sceneKey = ({ dramaId, projectId }: SceneAddress) => JSON.stringify([dramaId, projectId])

  function rendererScene(target: WebContents) {
    return target === contents ? (visible ? active : undefined) : backgrounds.get(target)?.session
  }

  function requireScene(projectId: string, target = contents): Session {
    const session = rendererScene(target)
    if (!session || session.address.projectId !== projectId) {
      throw new Error('Camera Studio scene is not open')
    }
    return session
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

  function beginTransition(key: string, release = () => {}) {
    let resolve!: () => void
    const ready = new Promise<void>((done) => { resolve = done })
    const step = {
      key,
      ready,
      finish() {
        if (transition !== step) return
        transition = undefined
        release()
        resolve()
        const session = scenes.get(key)
        if (session) reclaimUnusedScene(session)
      },
    }
    transition = step
    return step
  }

  function destroyBackground(editor: BackgroundEditor) {
    if (!editor.window.isDestroyed()) editor.window.destroy()
  }

  function cancelBackgroundReclaim(editor: BackgroundEditor | undefined) {
    if (!editor) return
    clearTimeout(editor.reclaimTimer)
    delete editor.reclaimTimer
  }

  function drainAgentCommands(target: WebContents) {
    return Promise.all([...agentCommands.values()]
      .filter((pending) => pending.target === target)
      .map(({ settled }) => settled))
  }

  function startBackground(session: Session) {
    if (session.background) return session.background
    const window = createBackgroundWindow()
    const target = window.webContents
    let resolve!: () => void
    let reject!: (error: CameraAgentError) => void
    const ready = new Promise<void>((done, fail) => { resolve = done; reject = fail })
    const fail = () => destroyBackground(editor)
    const timeout = setTimeout(fail, 30_000)
    const editor: BackgroundEditor = {
      window, target, session, ready, mounted: false, closeFailures: 0,
      finish(error) {
        clearTimeout(timeout)
        if (error) reject(error)
        else {
          editor.mounted = true
          resolve()
        }
      },
    }
    session.background = editor
    backgrounds.set(target, editor)
    target.once('render-process-gone', fail)
    window.once('closed', () => {
      cancelBackgroundReclaim(editor)
      target.off('render-process-gone', fail)
      backgrounds.delete(target)
      if (session.background === editor) delete session.background
      editor.finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
      for (const pending of agentCommands.values()) {
        if (pending.target === target) pending.finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
      }
      for (const request of pending.values()) {
        if (request.target === target) request.finish(new Error('Camera Studio background renderer disconnected'))
      }
    })
    const url = new URL(runtime.origin)
    url.searchParams.set(backgroundStageParameter, '1')
    void window.loadURL(url.href).catch(fail)
    return editor
  }

  function stopBackground(session: Session) {
    const editor = session.background
    if (!editor) return
    cancelBackgroundReclaim(editor)
    editor.stopping ??= (async () => {
      if (editor.mounted) {
        let savedWrites: Promise<void> | undefined
        try {
          await drainAgentCommands(editor.target)
          if (session.background !== editor) return
          await send({ type: 'dispose' }, editor.target, (writes) => { savedWrites = writes })
        } catch (error) {
          if (session.background !== editor) return
          // A renderer that acknowledged its flush can be destroyed if only
          // the unload failed and no newer writes were queued.
          if (!(error instanceof CameraCommandTimeout) || savedWrites !== session.writes || session.pending) throw error
        }
      }
      destroyBackground(editor)
    })().finally(() => {
      delete editor.stopping
    })
    return editor.stopping
  }

  function reclaimUnusedScene(session: Session) {
    const key = sceneKey(session.address)
    const unused = () => !disposing && transition?.key !== key &&
      session.boundTurns === 0 && scenes.get(key) === session &&
      ![...agentCommands.values()].some((command) => command.session === session)
    if (!unused()) return
    const editor = session.background
    if (!editor) {
      if (active !== session) void session.writes.then(() => {
        if (active !== session && unused() && !session.background && !session.pending) scenes.delete(key)
      })
      return
    }
    if (editor.stopping || editor.reclaimTimer || editor.closeFailures >= backgroundCloseAttempts) return
    const reclaim = () => {
      delete editor.reclaimTimer
      if (!unused() || session.background !== editor) return
      void stopBackground(session)?.then(() => reclaimUnusedScene(session)).catch((error: unknown) => {
        console.error('[camera-studio] background scene close failed:', error)
        if (disposing || session.background !== editor) return
        editor.closeFailures += 1
        if (editor.closeFailures < backgroundCloseAttempts) {
          reclaimUnusedScene(session)
        } else if (!win.isDestroyed()) {
          const chinese = /^zh(?:[-_]|$)/i.test(app.getLocale())
          void dialog.showMessageBox(win, {
            type: 'warning',
            message: chinese ? '后台摄影棚暂时无法关闭' : 'The background Camera Studio could not close',
            detail: chinese
              ? `已保留「${session.scene.name}」的编辑现场。请重新打开该场景，检查保存状态。`
              : `The editor for “${session.scene.name}” is still open. Reopen the scene to check its save status.`,
          }).catch((cause: unknown) => console.error('[camera-studio] could not show close warning:', cause))
        }
      })
    }
    if (editor.closeFailures > 0 || active === session || session.keepBackgroundWarm) {
      editor.reclaimTimer = setTimeout(reclaim, editor.closeFailures ? backgroundCloseRetryMs : backgroundIdleMs)
    } else {
      reclaim()
    }
  }

  function registerScene(address: SceneAddress, scene: StoredScene) {
    const session: Session = { address, scene, writes: Promise.resolve(), boundTurns: 0, revisionOffset: 0, minimumRevision: 0 }
    scenes.set(sceneKey(address), session)
    return session
  }

  async function readAgentScene(address: SceneAddress, generation: number, signal: AbortSignal | undefined) {
    const deadline = AbortSignal.timeout(30_000)
    const scene = await loadStoredScene(runtime, address, signal ? AbortSignal.any([signal, deadline]) : deadline).catch((error: unknown) => {
      if (signal?.aborted) throw new CameraAgentError('ABORTED')
      if (error instanceof SceneRequestError && error.status === 404) throw new CameraAgentError('SCENE_NOT_FOUND')
      throw new CameraAgentError('EDITOR_UNAVAILABLE')
    })
    if (signal?.aborted) throw new CameraAgentError('ABORTED')
    if (disposing || rendererGeneration !== generation) throw new CameraAgentError('EDITOR_UNAVAILABLE')
    if (scene.id !== address.projectId.slice(6) || scene.dramaId !== address.dramaId) throw new CameraAgentError('SCENE_MISMATCH')
    if (isSceneReadOnly(scene)) throw new CameraAgentError('EDITOR_UNAVAILABLE')
    return scene
  }

  async function refreshAgentScene(session: Session, generation: number, turnId: string | undefined, signal: AbortSignal | undefined) {
    const before = session.scene.revision
    const scene = await readAgentScene(session.address, generation, signal)
    if (session.takeover && session.takeover.id !== turnId) throw new CameraAgentError('EDITOR_UNAVAILABLE')
    if (session.scene.revision !== before || session.pending || (session === active && visible)) return
    if (session.background && (scene.protocol !== session.scene.protocol ||
        (scene.revision !== before && JSON.stringify(scene.state) !== JSON.stringify(session.scene.state)))) {
      await stopBackground(session)
    }
    if (session.scene.revision === before && !session.pending && !(session === active && visible)) session.scene = scene
  }

  handle(cameraChannels.loadScene, async (value) => {
    const address = parseSceneAddress(value)
    if (loading || visible || disposing) throw new Error('Close the current Camera Studio scene first')
    const key = sceneKey(address)
    const session = scenes.get(key)
    const step = beginTransition(key)
    loading = true
    const generation = rendererGeneration
    let loaded = false
    try {
      if (session) {
        await stopBackground(session)
        await session.writes
        if (session.pending) await commitSnapshot(session, session.pending)
      }
      const scene = await loadStoredScene(runtime, address)
      if (generation !== rendererGeneration) throw new Error('Camera Studio renderer disconnected')
      const previous = active
      active = scenes.get(key) ?? registerScene(address, scene)
      active.scene = scene
      visible = true
      loaded = true
      if (previous && previous !== active) {
        cancelBackgroundReclaim(previous.background)
        reclaimUnusedScene(previous)
      }
      return sceneSnapshot(scene)
    } finally {
      if (generation === rendererGeneration) loading = false
      if (!loaded) step.finish()
    }
  })

  handle(cameraChannels.loadBackgroundScene, (_value, _role, target) => {
    const editor = backgrounds.get(target)
    if (!editor) throw new CameraAgentError('SCENE_NOT_OPEN')
    const { address, scene } = editor.session
    return { ...address, ...sceneSnapshot(scene) }
  }, 'background')

  handle(cameraChannels.confirmBackgroundSave, async (id, _role, target) => {
    if (typeof id !== 'number') throw new CameraAgentError('COMMAND_FAILED')
    const request = pending.get(id)
    const session = backgrounds.get(target)?.session
    if (!session || request?.target !== target || !request.confirmSaved) {
      throw new CameraAgentError('COMMAND_FAILED')
    }
    const writes = session.writes
    await writes
    if (pending.get(id) !== request || session.writes !== writes || session.pending) {
      throw new CameraAgentError('COMMAND_FAILED')
    }
    request.confirmSaved(writes)
  }, 'background')

  handle(cameraChannels.editorMounted, (input, role, target) => {
    const { projectId, revision } = parseCameraEditorMounted(input)
    const session = requireScene(projectId, target)
    const previous = session.scene.protocol === 4 ? undefined : session.lastRevision
    if (previous) {
      const current = previous.value + (previous.storageRevision === session.scene.revision ? 0 : 1)
      session.revisionOffset = current - revision
      session.minimumRevision = current
    } else {
      session.revisionOffset = 0
      session.minimumRevision = 0
    }
    if (role === 'background') session.background?.finish()
    else if (!closingVisible) {
      transition?.finish()
      if (stageOpen && !stageOpen.destination && stageOpen.dramaId === session.address.dramaId && stageOpen.sceneId === session.scene.id) {
        stageOpen.finish(session)
      }
    }
  }, 'both')

  handle(cameraChannels.sceneReady, (value) => {
    const { projectId, destination } = parseProductionStageReady(value)
    const session = requireScene(projectId)
    if (session.scene.id !== destination.sceneId) throw new CameraAgentError('SCENE_MISMATCH')
    session.destination = destination
    if (stageOpen?.destination && stageOpen.dramaId === session.address.dramaId && sameDestination(destination, stageOpen.destination)) {
      stageOpen.finish(session)
    }
  })

  function openStage(dramaId: string, sceneId: string, signal?: AbortSignal, destination?: CameraProductionDestination): Promise<Session> {
    if (signal?.aborted) throw new CameraAgentError('ABORTED')
    if (stageOpen || disposing) throw new CameraAgentError('EDITOR_UNAVAILABLE')
    if (visible && !transition && active?.address.dramaId === dramaId && active.scene.id === sceneId &&
        (!destination || sameDestination(active.destination, destination))) return Promise.resolve(active)
    const releaseRendering = keepAgentRendering()
    return new Promise<Session>((resolve, reject) => {
      const abort = () => opening.finish(new CameraAgentError('ABORTED'))
      const timer = setTimeout(() => opening.finish(new CameraAgentError('EDITOR_UNAVAILABLE')), 30_000)
      const opening: PendingStageOpen = {
        dramaId, sceneId, ...(destination && { destination }),
        finish(outcome) {
          clearTimeout(timer)
          signal?.removeEventListener('abort', abort)
          if (stageOpen === opening) stageOpen = undefined
          if (outcome instanceof CameraAgentError) reject(outcome)
          else resolve(outcome)
        },
      }
      stageOpen = opening
      signal?.addEventListener('abort', abort, { once: true })
      const navigate = async () => {
        // The old editor must finish saving and release its native session before the copy loads.
        if (!destination && visible && (active?.address.dramaId !== dramaId || active.scene.id !== sceneId)) {
          await send({ type: 'close' })
        }
        if (stageOpen !== opening) return
        if (destination) contents.send(cameraChannels.openProductionStage, { dramaId, ...destination })
        else contents.send(cameraChannels.openStage, { dramaId, sceneId })
      }
      void navigate().catch(() => {
        opening.finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
      })
    }).finally(releaseRendering)
  }

  async function commitSnapshot(session: Session, commit: SceneCommit) {
    const { address, scene } = session
    if (scene.protocol === 4) throw new Error('Protocol 4 scenes cannot be saved as snapshots')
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

  handle(cameraChannels.saveScene, (value, _role, target) => {
    const { projectId, state } = parseCameraSave(value)
    const session = requireScene(projectId, target)
    if (session.scene.protocol === 4) throw new Error('Protocol 4 scenes cannot be saved as snapshots')
    if (isSceneReadOnly(session.scene)) throw new CameraAgentError('EDITOR_UNAVAILABLE')
    const snapshot = JSON.stringify(state)
    const commit = session.writes.then(async () => {
      if (session.pending) await commitSnapshot(session, session.pending)
      if (snapshot === JSON.stringify(session.scene.state)) return
      session.pending = { id: randomUUID(), snapshot }
      await commitSnapshot(session, session.pending)
    })
    session.writes = commit.catch(() => {})
    return commit.then(() => session.scene.revision)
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
    if (!command || target !== command.target || rendererScene(target) !== command.session || command.startedHostOperation ||
        !isAgentExport(command.request.command.type)) {
      throw new CameraAgentError('COMMAND_FAILED')
    }
    const output = parseCameraExport(value.output)
    const expectedKind = command.request.command.type === 'exportStill' ? 'image' : 'video'
    if (output.projectId !== command.session.address.projectId || output.kind !== expectedKind) {
      throw new CameraAgentError('SCENE_MISMATCH')
    }
    command.startedHostOperation = true
    const destination = command.destination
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
      if (agentCommands.get(command.request.id) !== command || rendererScene(target) !== command.session) {
        throw new CameraAgentError('ABORTED')
      }
    })
    command.receipt = receipt
    return receipt
  }, 'both')

  function cancelAgentCommand(pending: PendingAgentCommand, code: CameraAgentErrorCode) {
    pending.finish(new CameraAgentError(code))
    try {
      pending.target.send(cameraChannels.agentCancel, pending.request.id)
    } catch { /* The renderer may disconnect before it receives cancellation. */ }
  }

  handle(cameraChannels.prepareSceneClose, (value) => {
    const { projectId } = parseSceneClosed(value)
    const session = requireScene(projectId)
    if (!closingVisible) {
      closingVisible = true
      beginTransition(sceneKey(session.address), keepAgentRendering())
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

  handle(cameraChannels.sceneClosed, async (value, role, target) => {
    const { projectId } = parseSceneClosed(value)
    const session = requireScene(projectId, target)
    if (role === 'background') {
      if (session.background) destroyBackground(session.background)
      return
    }
    await drainAgentCommands(contents)
    await session.writes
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
    if (rendererScene(pending.target) !== pending.session) {
      cancelAgentCommand(pending, 'SCENE_NOT_OPEN')
      return
    }

    const { sceneId, command } = pending.request
    try {
      if (!response || typeof response !== 'object' || !('ok' in response)) {
        throw new CameraAgentError('COMMAND_FAILED')
      }
      if (response.ok === false && 'code' in response) {
        throw new CameraAgentError(cameraAgentFailureCode(response.code), 'pipe' in response ? response.pipe : undefined)
      }
      if (response.ok !== true || !('result' in response)) throw new CameraAgentError('COMMAND_FAILED')
      const result = parseCameraAgentResult(response.result, command)
      if (result.type !== command.type || result.sceneId !== sceneId) {
        throw new CameraAgentError('COMMAND_FAILED')
      }
      if (command.type === 'getAction' && (result.type !== 'getAction' || result.objectId !== command.objectId || result.clipId !== command.clipId)) throw new CameraAgentError('COMMAND_FAILED')
      if (command.type === 'inspectModel' && (result.type !== 'inspectModel' || result.objectId !== command.objectId)) throw new CameraAgentError('COMMAND_FAILED')
      if (command.type === 'getCameraPath' && (result.type !== 'getCameraPath' || result.objectId !== command.objectId)) throw new CameraAgentError('COMMAND_FAILED')
      if (command.type === 'measureSeatContact' && (result.type !== 'measureSeatContact' || result.characterId !== command.characterId || result.seatId !== command.seatId)) throw new CameraAgentError('COMMAND_FAILED')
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
        if (result.type !== 'editStage' || !matchesStageEdit(command.operation, result.operation)) {
          throw new CameraAgentError('COMMAND_FAILED')
        }
      }
      if (isAgentExport(command.type)) {
        // Main returns the receipt only after the file or production node is saved.
        if (!pending.receipt) throw new CameraAgentError('COMMAND_FAILED')
        pending.finish(parseCameraAgentResult({ type: command.type, sceneId, ...pending.receipt }))
      } else {
        const takeover = pending.session.takeover
        const view = takeover && takeover.id === pending.request.turnId ? takeover.view : undefined
        if (view) {
          if (result.type === 'activateCamera') view.cameraId = result.objectId
          if (result.type === 'editStage') {
            const { operation } = result
            if (operation.type === 'seekTimeline') view.timeSeconds = operation.timeSeconds
            if (operation.type === 'deleteObject' && operation.objectId === view.cameraId) delete view.cameraId
          }
          if (command.type === 'previewFrames' && command.view) {
            view.previewView = command.view
            delete view.cameraId
          }
        }
        if (result.type === 'inspect') result.name = pending.session.scene.name
        if ('revision' in result && pending.session.scene.protocol !== 4) {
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

  function agentRenderer(session: Session, turnId: string | undefined, signal?: AbortSignal): WebContents | Promise<void> {
    if (signal?.aborted) throw new CameraAgentError('ABORTED')
    if (disposing) throw new CameraAgentError('SCENE_NOT_OPEN')
    const key = sceneKey(session.address)
    if (scenes.get(key) !== session) throw new CameraAgentError('SCENE_MISMATCH')
    if (session.takeover && session.takeover.id !== turnId) throw new CameraAgentError('EDITOR_UNAVAILABLE')
    if (transition?.key === key) return waitForRenderer(transition.ready, signal)
    if (active === session && visible) return contents
    if (isSceneReadOnly(session.scene)) throw new CameraAgentError('EDITOR_UNAVAILABLE')
    const editor = startBackground(session)
    if (editor.stopping) return waitForRenderer(editor.stopping, signal)
    cancelBackgroundReclaim(editor)
    if (editor.mounted) return editor.target
    return waitForRenderer(editor.ready, signal).catch((error: unknown) => {
      if (transition?.key !== key || signal?.aborted) throw error
    })
  }

  async function executeAgent(
    session: Session,
    scope: CameraAgentScope,
    command: CameraAgentCommand,
    signal?: AbortSignal,
    saveProductionExport?: SaveCameraProductionExport,
    turnId?: string,
    reserve?: () => void,
    boundDestination?: CameraProductionDestination,
  ): Promise<CameraAgentResult> {
    const { id: sceneId } = session.scene
    if (command.sceneId !== undefined && command.sceneId !== sceneId) throw new CameraAgentError('SCENE_MISMATCH')
    let target = agentRenderer(session, turnId, signal)
    while (target instanceof Promise) {
      await target
      target = agentRenderer(session, turnId, signal)
    }
    const destination = boundDestination ?? session.destination
    if (isAgentExport(command.type) && 'rollId' in command && command.rollId &&
        (destination?.rollId !== command.rollId || !saveProductionExport)) {
      throw new CameraAgentError('PRODUCTION_DESTINATION_UNAVAILABLE')
    }
    if (session.scene.protocol !== 4 && 'expectedRevision' in command && command.expectedRevision !== undefined) {
      if (command.expectedRevision < session.minimumRevision) throw new CameraAgentError('REVISION_CONFLICT')
      command = { ...command, expectedRevision: command.expectedRevision - session.revisionOffset }
    }
    reserve?.()
    const view = session.takeover?.view
    const id = ++requestId
    const releaseRendering = target === contents ? keepAgentRendering() : () => {}
    if (target !== contents && session.background) session.background.closeFailures = 0
    return new Promise<CameraAgentResult>((resolve, reject) => {
      const timeout = cameraCommandTimeoutMs(command)
      const onAbort = () => cancelAgentCommand(pending, 'ABORTED')
      const timer = setTimeout(() => cancelAgentCommand(pending, 'EDITOR_UNAVAILABLE'), timeout)
      let settle!: () => void
      const pending: PendingAgentCommand = {
        request: {
          id, dramaId: scope.dramaId, sceneId, command,
          ...(turnId && { turnId, view: { ...view, timeSeconds: view?.timeSeconds ?? 0 } }),
        },
        session, target,
        settled: new Promise<void>((resolve) => { settle = resolve }),
        startedHostOperation: false,
        ...(destination && { destination }),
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
      if (request?.target === event.sender) request.finish(error === undefined ? undefined : new Error(error))
    }
  }

  function send(input: CameraCommand, target = contents, confirmSaved?: (writes: Promise<void>) => void): Promise<void> {
    const command = parseCameraCommand(input)
    return new Promise((resolve, reject) => {
      const id = ++requestId
      const timer = setTimeout(
        () => pending.get(id)?.finish(new CameraCommandTimeout('Camera Studio did not respond')),
        command.type === 'startVideo' || command.type === 'captureStill' ? 15 * 60_000 : 30_000,
      )
      pending.set(id, { type: command.type, target, ...(confirmSaved && { confirmSaved }), finish(error) {
        clearTimeout(timer)
        pending.delete(id)
        if (error !== undefined) reject(error)
        else resolve()
      } })
      try {
        target.send(cameraChannels.command, id, command)
      } catch (error) {
        pending.get(id)?.finish(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  const camera: CameraWindow = {
    bindAgent(scope, lifetime) {
      const generation = rendererGeneration
      const turnId = lifetime && randomUUID()
      let navigationSession = active
      let session = active?.address.dramaId === scope.dramaId ? active : undefined
      let commandOrder = 0
      let bindingOrder = 0
      const uses = new Map<Session, number>()
      const destinations = new Map<string, CameraProductionDestination>()
      const destinationKey = (sceneId: string, rollId: string) => JSON.stringify([sceneId, rollId])

      function releaseTakeover(target: Session) {
        if (!turnId || target.takeover?.id !== turnId) return
        delete target.takeover
        for (const pending of agentCommands.values()) {
          if (pending.session === target && pending.request.turnId === turnId) cancelAgentCommand(pending, 'ABORTED')
        }
        try {
          const renderer = active === target && visible ? contents : target.background?.target
          renderer?.send(cameraChannels.agentTurnEnded, turnId)
        } catch {}
      }

      function retain(target: Session) {
        const count = uses.get(target) ?? 0
        uses.set(target, count + 1)
        if (count > 0) return
        target.boundTurns += 1
        cancelBackgroundReclaim(target.background)
      }

      function release(target: Session) {
        const count = uses.get(target)!
        if (count > 1) {
          uses.set(target, count - 1)
          return
        }
        uses.delete(target)
        releaseTakeover(target)
        target.boundTurns -= 1
        reclaimUnusedScene(target)
      }

      function select(target: Session, order: number) {
        if (order < bindingOrder) return
        bindingOrder = order
        if (session === target) return
        if (turnId) {
          retain(target)
          if (session) release(session)
        }
        session = target
      }

      if (lifetime && !lifetime.aborted) {
        if (session) retain(session)
        lifetime.addEventListener('abort', () => {
          for (const target of uses.keys()) releaseTakeover(target)
          if (session) release(session)
        }, { once: true })
      }

      return async (input, signal, saveProductionExport) => {
        if (generation !== rendererGeneration || disposing) throw new CameraAgentError('EDITOR_UNAVAILABLE')
        const command = parseCameraAgentCommand(input)
        const abort = lifetime && signal ? AbortSignal.any([lifetime, signal]) : lifetime ?? signal
        if (abort?.aborted) throw new CameraAgentError('ABORTED')
        const order = ++commandOrder
        const opening = command.type === 'openProductionStage' || command.type === 'openStage'
        const destination = command.type === 'openProductionStage'
          ? { sceneId: command.sceneId, rollId: command.rollId, episodeId: command.episodeId, scriptSceneId: command.scriptSceneId }
          : undefined
        if (opening && command.background !== true) {
          if (active !== navigationSession) throw new CameraAgentError('SCENE_MISMATCH')
          if (active?.takeover && active.takeover.id !== turnId) throw new CameraAgentError('EDITOR_UNAVAILABLE')
          const opened = await openStage(scope.dramaId, command.sceneId, abort, destination)
          if (abort?.aborted) throw new CameraAgentError('ABORTED')
          navigationSession = opened
          select(opened, order)
          if (destination) destinations.set(destinationKey(destination.sceneId, destination.rollId), destination)
          return { ...command, name: opened.scene.name }
        }

        let target = session
        let validate = false
        if (command.sceneId !== undefined) {
          const address = { dramaId: scope.dramaId, projectId: `stage:${command.sceneId}` }
          const key = sceneKey(address)
          target = scenes.get(key)
          if (target) {
            validate = !(target === active && visible) && target.scene.protocol !== 4 &&
              (target !== session || opening || !!target.keepBackgroundWarm)
          } else {
            const scene = await readAgentScene(address, generation, abort)
            target = scenes.get(key) ?? registerScene(address, scene)
          }
          if (opening || target !== session) target.keepBackgroundWarm = true
        } else if (target && !turnId && bindingOrder === 0 && target !== active) {
          throw new CameraAgentError(active ? 'SCENE_MISMATCH' : 'SCENE_NOT_OPEN')
        }
        if (!target) throw new CameraAgentError('SCENE_NOT_OPEN')
        retain(target)
        try {
          if (target.takeover && target.takeover.id !== turnId) throw new CameraAgentError('EDITOR_UNAVAILABLE')
          if (validate) await refreshAgentScene(target, generation, turnId, abort)
          if (abort?.aborted) throw new CameraAgentError('ABORTED')
          if (generation !== rendererGeneration || disposing) throw new CameraAgentError('EDITOR_UNAVAILABLE')
          if (opening) {
            let renderer = agentRenderer(target, turnId, abort)
            while (renderer instanceof Promise) {
              await renderer
              renderer = agentRenderer(target, turnId, abort)
            }
            if (destination) destinations.set(destinationKey(destination.sceneId, destination.rollId), destination)
            select(target, order)
            return { ...command, name: target.scene.name }
          }
          const boundDestination = isAgentExport(command.type) && 'rollId' in command && command.rollId
            ? destinations.get(destinationKey(target.scene.id, command.rollId)) : undefined
          const result = await executeAgent(target, scope, command, abort, saveProductionExport, turnId, () => {
            if (turnId && !target.takeover) {
              target.takeover = { id: turnId, view: { timeSeconds: 0 }, release: () => releaseTakeover(target) }
            }
          }, boundDestination)
          if (!abort?.aborted) select(target, order)
          return result
        } finally {
          release(target)
        }
      }
    },
    hasScene: () => visible || loading || scenes.size > 0 || disposing !== undefined,
    command(command) {
      if (command.type !== 'dispose') return visible ? send(command) : Promise.resolve()
      disposing ??= Promise.resolve().then(async () => {
        for (const pending of agentCommands.values()) cancelAgentCommand(pending, 'ABORTED')
        for (const session of scenes.values()) session.takeover?.release()
        if (closingVisible) await transition?.ready
        if (visible || loading) {
          const restore = keepAgentRendering()
          try { await send(command) } finally { restore() }
        }
        const closed = await Promise.allSettled([...scenes.values()].map(async (session) => {
          await stopBackground(session)
          await session.writes
          if (session.pending) await commitSnapshot(session, session.pending)
        }))
        for (const result of closed) {
          if (result.status === 'rejected') throw result.reason
        }
        scenes.clear()
        active = undefined
      }).finally(() => {
        disposing = undefined
        // A failed quit leaves the app open. Resume idle cleanup for any
        // scene whose save or unload prevented it from closing.
        for (const session of scenes.values()) reclaimUnusedScene(session)
      })
      return disposing
    },
  }
  windows.set(win, camera)
  ipcMain.on(cameraChannels.commandResult, commandResult)
  ipcMain.on(cameraChannels.agentResult, agentResult)

  win.on('close', (event) => {
    if (event.defaultPrevented || allowClose || !camera.hasScene()) return
    event.preventDefault()
    if (disposing) return
    void camera.command({ type: 'dispose' }).then(() => {
      allowClose = true
      win.close()
    }).catch((error: unknown) => console.error('[camera-studio] window close failed:', error))
  })

  const clearPending = () => {
    rendererGeneration++
    for (const session of scenes.values()) session.takeover?.release()
    loading = false
    visible = false
    active = undefined
    finishVisibleClose()
    for (const editor of backgrounds.values()) destroyBackground(editor)
    stageOpen?.finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
    for (const request of pending.values()) request.finish(new Error('Camera Studio renderer disconnected'))
    for (const pending of agentCommands.values()) pending.finish(new CameraAgentError('EDITOR_UNAVAILABLE'))
    for (const session of scenes.values()) reclaimUnusedScene(session)
  }
  win.webContents.on('render-process-gone', clearPending)
  win.webContents.on('did-navigate', clearPending)
  win.once('closed', () => {
    clearPending()
    scenes.clear()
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
