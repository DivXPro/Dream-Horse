import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachCameraIpc, bindCameraAgentSession } from '../src/camera-ipc.js'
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
const webContents = Object.assign(new EventEmitter(), { send: vi.fn() })
const win = Object.assign(windowEvents, { webContents, close: vi.fn() }) as unknown as BrowserWindow
const sender = { sender: webContents, senderFrame: { url: origin, parent: null } }

async function invoke(channel: string, ...args: unknown[]) {
  return await electron.handlers.get(channel)!(sender, ...args)
}

beforeEach(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    scene: { id: 'stage_1', dramaId: scope.dramaId, name: 'Studio', state: null, revision: 1 },
  })))
  webContents.send.mockClear()
  electron.showSaveDialog.mockReset()
  attachCameraIpc(win, { origin, token: 'test-token', close: async () => {} })
  await invoke(cameraChannels.loadScene, address)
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

  it('keeps a chat turn bound to its original editor mount', async () => {
    const execute = bindCameraAgentSession(win, scope)
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
    await invoke(cameraChannels.loadScene, address)

    await expect(execute({ type: 'inspect' })).rejects.toMatchObject({ code: 'SCENE_MISMATCH' })
    expect(webContents.send).not.toHaveBeenCalled()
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
      await invoke(cameraChannels.loadScene, address)
    } else {
      webContents.emit('did-navigate')
    }
    const rejected = expect(execute({ type: 'openProductionStage', name: 'Studio', ...target }))
      .rejects.toMatchObject({ code: change === 'reopened scene' ? 'SCENE_MISMATCH' : 'EDITOR_UNAVAILABLE' })
    if (change === 'reloaded window') await invoke(cameraChannels.loadScene, address)
    await invoke(cameraChannels.sceneReady, { projectId: address.projectId, destination: target })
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
    expect(webContents.send).toHaveBeenLastCalledWith(cameraChannels.openProductionStage, { ...destination, dramaId: scope.dramaId })
    await invoke(cameraChannels.sceneReady, { projectId: address.projectId, destination })
    await expect(open).resolves.toEqual({ type: 'openProductionStage', ...target })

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
