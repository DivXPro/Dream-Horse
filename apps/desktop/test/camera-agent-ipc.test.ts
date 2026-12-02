import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachCameraIpc, bindCameraAgentSession, disposeCameraWindow } from '../src/camera-ipc.js'
import { cameraChannels } from '../src/camera-protocol.js'

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  showSaveDialog: vi.fn(),
}))

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    ipcMain: Object.assign(new EventEmitter(), {
      handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
        electron.handlers.set(channel, handler)
      },
      removeHandler: (channel: string) => { electron.handlers.delete(channel) },
    }),
    dialog: { showSaveDialog: electron.showSaveDialog },
  }
})

import { ipcMain } from 'electron'

const origin = 'http://127.0.0.1:18787'
const scope = { dramaId: 'drama_1', userId: 'user_1', sessionId: 'session_1' }
const address = { dramaId: scope.dramaId, projectId: 'stage:stage_1' }

const windowEvents = new EventEmitter()
const webContents = Object.assign(new EventEmitter(), {
  send: vi.fn(),
  getBackgroundThrottling: vi.fn(() => true),
  setBackgroundThrottling: vi.fn(),
  isDestroyed: vi.fn(() => false),
})
const win = Object.assign(windowEvents, { webContents, close: vi.fn() }) as unknown as BrowserWindow
const sender = { sender: webContents, senderFrame: { url: origin, parent: null } }
const backgroundContents = Object.assign(new EventEmitter(), { send: vi.fn() })
const backgroundWindow = Object.assign(new EventEmitter(), {
  webContents: backgroundContents, destroy: vi.fn(), isDestroyed: vi.fn(() => false), loadURL: vi.fn(async () => {}),
})
const backgroundSender = { sender: backgroundContents, senderFrame: { url: `${origin}/?stage-background-editor`, parent: null } }
const makeBackground = vi.fn(() => backgroundWindow as unknown as BrowserWindow)

async function invoke(channel: string, ...args: unknown[]) {
  return await electron.handlers.get(channel)!(sender, ...args)
}

async function invokeBackground(channel: string, ...args: unknown[]) {
  return await electron.handlers.get(channel)!(backgroundSender, ...args)
}

beforeEach(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    scene: { id: 'stage_1', dramaId: scope.dramaId, name: 'Studio', state: null, revision: 1 },
  })))
  webContents.send.mockClear()
  webContents.getBackgroundThrottling.mockReturnValue(true)
  webContents.setBackgroundThrottling.mockClear()
  electron.showSaveDialog.mockReset()
  makeBackground.mockClear()
  backgroundContents.send.mockClear()
  backgroundWindow.destroy.mockReset()
  backgroundWindow.destroy.mockImplementation(() => { backgroundWindow.emit('closed') })
  attachCameraIpc(win, { origin, token: 'test-token', close: async () => {} }, makeBackground)
  await invoke(cameraChannels.loadScene, address)
  await invoke(cameraChannels.editorMounted, { projectId: address.projectId, revision: 1 })
})

afterEach(() => {
  windowEvents.emit('closed')
  windowEvents.removeAllListeners()
  webContents.removeAllListeners()
  vi.unstubAllGlobals()
})

describe('Agent IPC for the active Camera Studio scene', () => {
  it('only dispatches the current drama and scene and accepts a projected renderer result', async () => {
    await expect(bindCameraAgentSession(win, { ...scope, dramaId: 'other' })({ type: 'inspect' }))
      .rejects.toMatchObject({ code: 'SCENE_NOT_OPEN' })
    await expect(bindCameraAgentSession(win, scope)({ type: 'createCamera', sceneId: 'other' }))
      .rejects.toMatchObject({ code: 'SCENE_MISMATCH' })
    expect(webContents.send).not.toHaveBeenCalled()

    const response = bindCameraAgentSession(win, scope)({ type: 'inspect' })
    const [channel, request] = webContents.send.mock.lastCall!
    expect(channel).toBe(cameraChannels.agentCommand)
    expect(request).toMatchObject({ dramaId: scope.dramaId, sceneId: 'stage_1', command: { type: 'inspect' } })
    const result = { type: 'inspect', sceneId: 'stage_1', name: 'Studio', revision: 0, activeCameraId: null, cameras: [] }
    ipcMain.emit(cameraChannels.agentResult, { sender: {} }, request.id, { ok: true, result })
    ipcMain.emit(cameraChannels.agentResult, sender, request.id, { ok: true, result })
    await expect(response).resolves.toEqual(result)
  })

  it('keeps a chat turn bound to its original scene when a different scene opens', async () => {
    const execute = bindCameraAgentSession(win, scope)
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
    await invoke(cameraChannels.loadScene, { ...address, projectId: 'stage:stage_2' })

    await expect(execute({ type: 'inspect' })).rejects.toMatchObject({ code: 'SCENE_MISMATCH' })
    expect(webContents.send).not.toHaveBeenCalled()
  })

  it('drains the visible editor and transfers the same turn, camera, and revision to the background', async () => {
    const lifetime = new AbortController()
    const execute = bindCameraAgentSession(win, scope, lifetime.signal)
    const cameraId = 'camera:agent'
    const sceneId = 'stage_1'
    const inspected = { type: 'inspect', sceneId, name: 'Studio', revision: 12, activeCameraId: null, cameras: [] }
    const first = execute({ type: 'inspect' })
    const [, inspection] = webContents.send.mock.lastCall!
    ipcMain.emit(cameraChannels.agentResult, sender, inspection.id, { ok: true, result: inspected })
    await expect(first).resolves.toEqual(inspected)
    const activating = execute({ type: 'activateCamera', sceneId, objectId: cameraId })
    void activating.catch(() => {})
    const [, activation] = webContents.send.mock.lastCall!
    const prepared = invoke(cameraChannels.prepareSceneClose, { projectId: address.projectId })
    const operation = { type: 'placePrimitive', kind: 'box', position: { x: 0, y: 0, z: 0 } } as const
    const editing = execute({ type: 'editStage', sceneId, expectedRevision: 12, operation })
    expect(webContents.send).toHaveBeenCalledTimes(2)
    ipcMain.emit(cameraChannels.agentResult, sender, activation.id, {
      ok: true, result: { type: 'activateCamera', sceneId, objectId: cameraId },
    })
    await activating
    await prepared
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
    await vi.waitFor(() => expect(makeBackground).toHaveBeenCalledOnce())
    await expect(invokeBackground(cameraChannels.loadBackgroundScene))
      .resolves.toMatchObject({ ...address, initialState: null })
    expect(backgroundContents.send).not.toHaveBeenCalled()
    await invokeBackground(cameraChannels.editorMounted, { projectId: address.projectId, revision: 2 })
    await vi.waitFor(() => expect(backgroundContents.send).toHaveBeenCalledOnce())
    const [, edit] = backgroundContents.send.mock.lastCall!
    expect(edit).toMatchObject({
      turnId: activation.turnId, view: { cameraId },
      command: { expectedRevision: 2, operation },
    })
    ipcMain.emit(cameraChannels.agentResult, sender, edit.id, { ok: false, code: 'COMMAND_FAILED' })
    ipcMain.emit(cameraChannels.agentResult, backgroundSender, edit.id, {
      ok: true, result: { type: 'editStage', sceneId, revision: 3, operation: { ...operation, objectId: 'model:box' } },
    })
    await expect(editing).resolves.toMatchObject({ type: 'editStage', revision: 13 })

    lifetime.abort()
    const reopening = invoke(cameraChannels.loadScene, address)
    await vi.waitFor(() => expect(backgroundContents.send).toHaveBeenLastCalledWith(
      cameraChannels.command, expect.any(Number), { type: 'dispose' },
    ))
    const [, requestId] = backgroundContents.send.mock.lastCall!
    ipcMain.emit(cameraChannels.commandResult, backgroundSender, requestId)
    await expect(reopening).resolves.toMatchObject({ name: 'Studio' })
    expect(backgroundWindow.destroy).toHaveBeenCalledOnce()
  })

  it('disposes an unused background scene on app quit without contacting the visible renderer', async () => {
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
    await expect(disposeCameraWindow(win)).resolves.toBeUndefined()
    expect(makeBackground).not.toHaveBeenCalled()
    expect(webContents.send).not.toHaveBeenCalled()
    await expect(bindCameraAgentSession(win, scope)({ type: 'inspect' }))
      .rejects.toMatchObject({ code: 'SCENE_NOT_OPEN' })
  })

  it('cancels the background request and waits for the editor to dispose when the app quits', async () => {
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
    const editing = bindCameraAgentSession(win, scope)({ type: 'inspect' })
    const aborted = expect(editing).rejects.toMatchObject({ code: 'ABORTED' })
    await invokeBackground(cameraChannels.editorMounted, { projectId: address.projectId, revision: 1 })
    await vi.waitFor(() => expect(backgroundContents.send).toHaveBeenCalledOnce())
    const [, inspect] = backgroundContents.send.mock.lastCall!
    const disposed = disposeCameraWindow(win)
    await aborted
    await vi.waitFor(() => expect(backgroundContents.send).toHaveBeenCalledTimes(3))
    expect(backgroundContents.send).toHaveBeenCalledWith(cameraChannels.agentCancel, inspect.id)
    const [channel, requestId, command] = backgroundContents.send.mock.lastCall!
    expect([channel, command]).toEqual([cameraChannels.command, { type: 'dispose' }])
    expect(backgroundWindow.destroy).not.toHaveBeenCalled()
    ipcMain.emit(cameraChannels.commandResult, backgroundSender, requestId)
    await expect(disposed).resolves.toBeUndefined()
    expect(backgroundWindow.destroy).toHaveBeenCalledOnce()
  })

  it('finishes native quit when the visible editor is already closing itself', async () => {
    const disposed = disposeCameraWindow(win)
    await vi.waitFor(() => expect(webContents.send).toHaveBeenLastCalledWith(
      cameraChannels.command, expect.any(Number), { type: 'dispose' },
    ))
    await invoke(cameraChannels.prepareSceneClose, { projectId: address.projectId })
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
    await expect(disposed).resolves.toBeUndefined()
    expect(makeBackground).not.toHaveBeenCalled()
  })

  it('keeps rendering while Camera Studio commands overlap and restores throttling after the last command', async () => {
    const execute = bindCameraAgentSession(win, scope)
    const abort = new AbortController()
    const inspect = execute({ type: 'inspect' })
    const [, request] = webContents.send.mock.lastCall!
    const preview = execute({ type: 'previewFrames', sceneId: 'stage_1' }, abort.signal)
    expect(webContents.setBackgroundThrottling.mock.calls).toEqual([[false]])

    const result = { type: 'inspect', sceneId: 'stage_1', name: 'Studio', revision: 1, activeCameraId: null, cameras: [] }
    ipcMain.emit(cameraChannels.agentResult, sender, request.id, { ok: true, result })
    await expect(inspect).resolves.toEqual(result)
    expect(webContents.setBackgroundThrottling.mock.calls).toEqual([[false]])

    abort.abort()
    await expect(preview).rejects.toMatchObject({ code: 'ABORTED' })
    expect(webContents.setBackgroundThrottling.mock.calls).toEqual([[false], [true]])
  })

  it('keeps the scene reserved between commands and releases it when the turn ends', async () => {
    const lifetime = new AbortController()
    const execute = bindCameraAgentSession(win, scope, lifetime.signal)
    const response = execute({ type: 'inspect' })
    const [channel, request] = webContents.send.mock.lastCall!
    expect(channel).toBe(cameraChannels.agentCommand)
    expect(request.turnId).toEqual(expect.any(String))
    const result = { type: 'inspect', sceneId: 'stage_1', name: 'Studio', revision: 1, activeCameraId: null, cameras: [] }
    ipcMain.emit(cameraChannels.agentResult, sender, request.id, { ok: true, result })
    await expect(response).resolves.toEqual(result)

    const competing = new AbortController()
    await expect(bindCameraAgentSession(win, scope, competing.signal)({ type: 'inspect' }))
      .rejects.toMatchObject({ code: 'EDITOR_UNAVAILABLE' })
    lifetime.abort()
    expect(webContents.send).toHaveBeenLastCalledWith(cameraChannels.agentTurnEnded, request.turnId)
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
  })

  it.each(['reopened scene', 'reloaded window'])('rejects delayed production navigation after a %s', async (change) => {
    const target = { sceneId: 'stage_1', rollId: 'roll_1', episodeId: 'episode_1', scriptSceneId: 'scene_1' }
    const closing = { projectId: address.projectId }
    if (change === 'reloaded window') await invoke(cameraChannels.sceneClosed, closing)
    const execute = bindCameraAgentSession(win, scope)
    if (change === 'reopened scene') {
      await invoke(cameraChannels.sceneClosed, closing)
      await invoke(cameraChannels.loadScene, { ...address, projectId: 'stage:stage_2' })
    } else {
      webContents.emit('did-navigate')
    }
    const rejected = expect(execute({ type: 'openProductionStage', name: 'Studio', ...target }))
      .rejects.toMatchObject({ code: change === 'reopened scene' ? 'SCENE_MISMATCH' : 'EDITOR_UNAVAILABLE' })
    if (change === 'reloaded window') {
      await invoke(cameraChannels.loadScene, address)
      await invoke(cameraChannels.sceneReady, { projectId: address.projectId, destination: target })
    }
    await rejected
    expect(webContents.send).not.toHaveBeenCalled()
  })

  it('returns a receipt only after writing the requested export', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dreamloom-camera-ipc-test-'))
    try {
      const filePath = join(directory, 'confirmed.png')
      electron.showSaveDialog.mockResolvedValue({ canceled: false, filePath })
      const response = bindCameraAgentSession(win, scope)({ type: 'exportStill', sceneId: 'stage_1' })
      const [, request] = webContents.send.mock.lastCall!
      const exportReceipt = await invoke(cameraChannels.saveAgentExport, {
        id: request.id,
        output: {
          projectId: address.projectId, kind: 'image', mimeType: 'image/png',
          fileName: 'suggested.png', data: Uint8Array.of(1, 2, 3).buffer,
        },
      })
      expect(exportReceipt).toEqual({ status: 'saved', fileName: 'confirmed.png' })
      expect(await readFile(filePath)).toEqual(Buffer.from([1, 2, 3]))
      ipcMain.emit(cameraChannels.agentResult, sender, request.id, {
        ok: true, result: { type: 'exportStill', sceneId: 'stage_1', ...exportReceipt as object },
      })
      await expect(response).resolves.toEqual({
        type: 'exportStill', sceneId: 'stage_1', status: 'saved', fileName: 'confirmed.png',
      })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('rejects a claimed save without a main-process receipt', async () => {
    const response = bindCameraAgentSession(win, scope)({ type: 'exportStill', sceneId: 'stage_1' })
    const [, request] = webContents.send.mock.lastCall!
    ipcMain.emit(cameraChannels.agentResult, sender, request.id, {
      ok: true, result: { type: 'exportStill', sceneId: 'stage_1', status: 'saved', fileName: 'unsaved.png' },
    })
    await expect(response).rejects.toMatchObject({ code: 'COMMAND_FAILED' })
  })

  it('waits for the requested linked editor and saves an export to its roll without a dialog', async () => {
    const target = { sceneId: 'stage_1', rollId: 'proll_1', episodeId: 'episode_1', scriptSceneId: 'scene_1', name: 'Studio' }
    const { name: _name, ...destination } = target
    const execute = bindCameraAgentSession(win, scope)
    const open = execute({ type: 'openProductionStage', ...target })
    expect(webContents.setBackgroundThrottling.mock.calls).toEqual([[false]])
    expect(webContents.send).toHaveBeenLastCalledWith(cameraChannels.openProductionStage, { ...destination, dramaId: scope.dramaId })
    await invoke(cameraChannels.sceneReady, { projectId: address.projectId, destination })
    await expect(open).resolves.toEqual({ type: 'openProductionStage', ...target })
    expect(webContents.setBackgroundThrottling.mock.calls).toEqual([[false], [true]])

    const production = { rollId: target.rollId, assetId: 'asset_1', nodeId: 'image:pimage_1' }
    const save = vi.fn(async () => production)
    await expect(execute({ type: 'exportStill', sceneId: target.sceneId, rollId: 'other' }, undefined, save))
      .rejects.toMatchObject({ code: 'PRODUCTION_DESTINATION_UNAVAILABLE' })
    const response = execute({ type: 'exportStill', sceneId: target.sceneId, rollId: target.rollId }, undefined, save)
    const [, request] = webContents.send.mock.lastCall!
    const output = { projectId: address.projectId, kind: 'image', mimeType: 'image/png', fileName: 'farm.png', data: new ArrayBuffer(4) }
    const receipt = await invoke(cameraChannels.saveAgentExport, { id: request.id, output })
    expect(save).toHaveBeenCalledWith(destination, expect.objectContaining(output), expect.any(AbortSignal))
    expect(receipt).toEqual({ status: 'saved', fileName: output.fileName, production })
    expect(electron.showSaveDialog).not.toHaveBeenCalled()
    ipcMain.emit(cameraChannels.agentResult, sender, request.id, { ok: true, result: { type: 'exportStill', sceneId: target.sceneId, ...receipt as object } })
    await expect(response).resolves.toMatchObject({ production })
  })

  it('cancels a pending request and refuses a late export', async () => {
    const controller = new AbortController()
    const response = bindCameraAgentSession(win, scope)({ type: 'exportVideo', sceneId: 'stage_1' }, controller.signal)
    const [, request] = webContents.send.mock.lastCall!
    controller.abort()
    await expect(response).rejects.toMatchObject({ code: 'ABORTED' })
    expect(webContents.send).toHaveBeenLastCalledWith(cameraChannels.agentCancel, request.id)
    await expect(invoke(cameraChannels.saveAgentExport, {
      id: request.id,
      output: {
        projectId: address.projectId, kind: 'video', mimeType: 'video/webm',
        fileName: 'shot.webm', data: new ArrayBuffer(4),
      },
    })).rejects.toThrow()
    expect(electron.showSaveDialog).not.toHaveBeenCalled()
  })
})
