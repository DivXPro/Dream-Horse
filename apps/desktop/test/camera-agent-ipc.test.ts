import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CameraAgentCommand } from '@dreamloom/script-core'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachCameraIpc, bindCameraAgentSession, disposeCameraWindow } from '../src/camera-ipc.js'
import { cameraChannels } from '../src/camera-protocol.js'

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  showSaveDialog: vi.fn(),
  showMessageBox: vi.fn(async () => ({ response: 0, checkboxChecked: false })),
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
    app: { getLocale: () => 'zh-CN' },
    dialog: { showSaveDialog: electron.showSaveDialog, showMessageBox: electron.showMessageBox },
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
const win = Object.assign(windowEvents, { webContents, close: vi.fn(), isDestroyed: () => false }) as unknown as BrowserWindow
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
  electron.showMessageBox.mockClear()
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
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('protocol 4 scene metadata', () => {
  it('passes metadata to visible and background editors and rejects snapshot saves', async () => {
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      scene: { id: 'stage_1', dramaId: scope.dramaId, name: 'Studio', state: null, revision: 2 },
      protocol: 4, collaboration: true, canEdit: false,
    }))
    expect(await invoke(cameraChannels.loadScene, address)).toMatchObject({
      protocol: 4, collaboration: true, canEdit: false,
    })
    await invoke(cameraChannels.editorMounted, { projectId: address.projectId, revision: 2 })
    const state = { sheetsById: {}, definitionVersion: '1', revisionHistory: [] }
    const calls = vi.mocked(fetch).mock.calls.length
    await expect(invoke(cameraChannels.saveScene, { projectId: address.projectId, state })).rejects.toThrow('Protocol 4')
    expect(fetch).toHaveBeenCalledTimes(calls)
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
    const controller = new AbortController()
    const pending = bindCameraAgentSession(win, scope, controller.signal)({ type: 'inspect' })
    const rejected = expect(pending).rejects.toThrow()
    await vi.waitFor(() => expect(makeBackground).toHaveBeenCalled())
    expect(await invokeBackground(cameraChannels.loadBackgroundScene)).toMatchObject({
      protocol: 4, collaboration: true, canEdit: false,
    })
    await expect(invokeBackground(cameraChannels.saveScene, { projectId: address.projectId, state })).rejects.toThrow('Protocol 4')
    controller.abort()
    await rejected
  })
})

describe('Agent IPC for the active Camera Studio scene', () => {
  async function inspectBackground(lifetime: AbortController, mount = true) {
    const result = bindCameraAgentSession(win, scope, lifetime.signal)({ type: 'inspect' })
    if (mount) await invokeBackground(cameraChannels.editorMounted, { projectId: address.projectId, revision: 1 })
    await vi.advanceTimersByTimeAsync(0)
    const [channel, request] = backgroundContents.send.mock.lastCall!
    expect(channel).toBe(cameraChannels.agentCommand)
    ipcMain.emit(cameraChannels.agentResult, backgroundSender, request.id, {
      ok: true, result: { type: 'inspect', sceneId: 'stage_1', name: 'Studio', revision: 1, activeCameraId: null, cameras: [] },
    })
    await result
  }

  function backgroundDisposalId(): number {
    expect(backgroundContents.send).toHaveBeenLastCalledWith(cameraChannels.command, expect.any(Number), { type: 'dispose' })
    return backgroundContents.send.mock.lastCall![1]
  }

  it('keeps a background editor across turns, then reclaims it and resumes the current scene', async () => {
    vi.useFakeTimers()
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
    const first = new AbortController()
    await inspectBackground(first)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(backgroundWindow.destroy).not.toHaveBeenCalled()
    first.abort()

    await vi.advanceTimersByTimeAsync(29_999)
    const second = new AbortController()
    await inspectBackground(second, false)
    await vi.advanceTimersByTimeAsync(1)
    expect(makeBackground).toHaveBeenCalledOnce()
    expect(backgroundWindow.destroy).not.toHaveBeenCalled()
    second.abort()

    await vi.advanceTimersByTimeAsync(30_000)
    const disposeId = backgroundDisposalId()
    const third = new AbortController()
    const reopening = bindCameraAgentSession(win, scope, third.signal)({ type: 'inspect' })
    await vi.advanceTimersByTimeAsync(0)
    expect(makeBackground).toHaveBeenCalledOnce()
    ipcMain.emit(cameraChannels.commandResult, backgroundSender, disposeId)
    await vi.advanceTimersByTimeAsync(0)
    expect(backgroundWindow.destroy).toHaveBeenCalledOnce()
    expect(makeBackground).toHaveBeenCalledTimes(2)
    await invokeBackground(cameraChannels.editorMounted, { projectId: address.projectId, revision: 1 })
    await vi.advanceTimersByTimeAsync(0)
    const [channel, request] = backgroundContents.send.mock.lastCall!
    expect(channel).toBe(cameraChannels.agentCommand)
    ipcMain.emit(cameraChannels.agentResult, backgroundSender, request.id, {
      ok: true, result: { type: 'inspect', sceneId: 'stage_1', name: 'Studio', revision: 1, activeCameraId: null, cameras: [] },
    })
    await expect(reopening).resolves.toMatchObject({ sceneId: 'stage_1' })
    third.abort()
  })

  it('can reclaim an editor that confirms persistence and then hangs during unload', async () => {
    vi.useFakeTimers()
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
    const lifetime = new AbortController()
    await inspectBackground(lifetime)
    lifetime.abort()
    await vi.advanceTimersByTimeAsync(30_000)
    const disposeId = backgroundDisposalId()
    await expect(invoke(cameraChannels.confirmBackgroundSave, disposeId)).rejects.toThrow()
    await invokeBackground(cameraChannels.confirmBackgroundSave, disposeId)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(backgroundWindow.destroy).toHaveBeenCalledOnce()
    expect(electron.showMessageBox).not.toHaveBeenCalled()
  })

  it('requires a fresh save checkpoint if another write starts during shutdown', async () => {
    vi.useFakeTimers()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
      const lifetime = new AbortController()
      await inspectBackground(lifetime)
      lifetime.abort()
      await vi.advanceTimersByTimeAsync(30_000)
      const firstDispose = backgroundDisposalId()
      await invokeBackground(cameraChannels.confirmBackgroundSave, firstDispose)

      const newest = { sheetsById: {}, definitionVersion: '1', revisionHistory: [] }
      vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }))
      await expect(invokeBackground(cameraChannels.saveScene, { projectId: address.projectId, state: newest }))
        .rejects.toThrow('[503]')
      await vi.advanceTimersByTimeAsync(30_000)
      expect(backgroundWindow.destroy).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(5_000)
      const retry = backgroundDisposalId()
      expect(retry).not.toBe(firstDispose)
      await expect(invokeBackground(cameraChannels.confirmBackgroundSave, firstDispose)).rejects.toThrow()
      vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { headers: { ETag: '"2"' } }))
      await invokeBackground(cameraChannels.saveScene, { projectId: address.projectId, state: newest })
      await invokeBackground(cameraChannels.confirmBackgroundSave, retry)
      ipcMain.emit(cameraChannels.commandResult, backgroundSender, retry)
      await vi.advanceTimersByTimeAsync(0)
      expect(backgroundWindow.destroy).toHaveBeenCalledOnce()
      expect(electron.showMessageBox).not.toHaveBeenCalled()
    } finally {
      log.mockRestore()
    }
  })

  it('retains unsaved changes and warns after a bounded number of failed attempts', async () => {
    vi.useFakeTimers()
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
    const lifetime = new AbortController()
    await inspectBackground(lifetime)
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 503 }))
    await expect(invokeBackground(cameraChannels.saveScene, {
      projectId: address.projectId, state: { sheetsById: {}, definitionVersion: '1', revisionHistory: [] },
    })).rejects.toThrow('[503]')
    lifetime.abort()
    await vi.advanceTimersByTimeAsync(30_000)
    for (let attempt = 0; attempt < 3; attempt++) {
      const disposeId = backgroundDisposalId()
      await expect(invokeBackground(cameraChannels.confirmBackgroundSave, disposeId)).rejects.toThrow()
      ipcMain.emit(cameraChannels.commandResult, backgroundSender, disposeId, 'Scene save failed')
      await vi.advanceTimersByTimeAsync(5_000)
    }
    await vi.advanceTimersByTimeAsync(60_000)
    expect(backgroundContents.send.mock.calls.filter(([channel]) => channel === cameraChannels.command)).toHaveLength(3)
    expect(backgroundWindow.destroy).not.toHaveBeenCalled()
    expect(electron.showMessageBox).toHaveBeenCalledOnce()
  })

  it('resumes idle reclamation when a failed background save keeps the app open', async () => {
    vi.useFakeTimers()
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
    const lifetime = new AbortController()
    await inspectBackground(lifetime)
    lifetime.abort()
    const quit = expect(disposeCameraWindow(win)).rejects.toThrow('Scene save failed')
    await vi.advanceTimersByTimeAsync(0)
    ipcMain.emit(cameraChannels.commandResult, backgroundSender, backgroundDisposalId(), 'Scene save failed')
    await quit
    expect(backgroundWindow.destroy).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(30_000)
    ipcMain.emit(cameraChannels.commandResult, backgroundSender, backgroundDisposalId())
    await vi.advanceTimersByTimeAsync(0)
    expect(backgroundWindow.destroy).toHaveBeenCalledOnce()
  })

  it('keeps the scene mounted when the window close was already canceled', async () => {
    const sends = webContents.send.mock.calls.length
    windowEvents.emit('close', { defaultPrevented: true, preventDefault: vi.fn() })
    await new Promise((resolve) => setImmediate(resolve))
    expect(webContents.send).toHaveBeenCalledTimes(sends)
  })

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

  it('keeps only valid Pipe diagnostics across renderer IPC', async () => {
    const pipe = { code: 'CAPABILITY_UNAVAILABLE', message: 'READ_ONLY', line: 1, column: 5, command: 'solid' }
    for (const diagnostic of [pipe, { ...pipe, stack: '/private' }]) {
      const response = bindCameraAgentSession(win, scope)({ type: 'validatePipe', sceneId: 'stage_1', script: 'p = solid("result = box(1,1,1)")' })
      const [, request] = webContents.send.mock.lastCall!
      ipcMain.emit(cameraChannels.agentResult, sender, request.id, { ok: false, code: 'COMMAND_FAILED', pipe: diagnostic })
      const failure = await response.catch(error => error)
      expect(failure.code).toBe('COMMAND_FAILED')
      expect(failure.pipe).toEqual(diagnostic === pipe ? pipe : undefined)
    }
  })

  it('rejects a renderer receipt that changes a different collection', async () => {
    const sceneId = 'stage_1'
    const operation = { type: 'deleteGroup', groupId: 'audience' } as const
    const response = bindCameraAgentSession(win, scope)({ type: 'editStage', sceneId, expectedRevision: 1, operation })
    const [, request] = webContents.send.mock.lastCall!
    expect(request).toMatchObject({ command: { operation } })
    ipcMain.emit(cameraChannels.agentResult, sender, request.id, {
      ok: true,
      result: { type: 'editStage', sceneId, revision: 2, operation: { ...operation, groupId: 'orchestra' } },
    })

    await expect(response).rejects.toMatchObject({ code: 'COMMAND_FAILED' })
  })

  it.each([
    { type: 'applyPose', objectId: 'model:Guard', assetId: 'seed-pose-arms-akimbo' },
    { type: 'applyCustomPose', objectId: 'model:Guard', timeSeconds: 0,
      bones: [{ name: 'mixamorigRightForeArm', rotation: [0, 0, 0.6, 0.8] }] },
  ] satisfies Extract<CameraAgentCommand, { type: 'editStage' }>['operation'][])('round-trips $type through the desktop editor', async (operation) => {
    const sceneId = 'stage_1'
    const command = { type: 'editStage', sceneId, expectedRevision: 1, operation } as const
    const response = bindCameraAgentSession(win, scope)(command)
    const [, request] = webContents.send.mock.lastCall!
    expect(request).toMatchObject({ command })
    const result = { type: 'editStage', sceneId, revision: 2, operation }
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

  it('edits and saves two scenes independently after switching the visible editor', async () => {
    const firstLifetime = new AbortController()
    const secondLifetime = new AbortController()
    const firstTurn = bindCameraAgentSession(win, scope, firstLifetime.signal)
    const secondAddress = { ...address, projectId: 'stage:stage_2' }
    const operation = { type: 'placePrimitive', kind: 'box', position: { x: 0, y: 0, z: 0 } } as const
    const visibleInspection = firstTurn({ type: 'inspect' })
    const [, firstRequest] = webContents.send.mock.lastCall!
    ipcMain.emit(cameraChannels.agentResult, sender, firstRequest.id, {
      ok: true, result: { type: 'inspect', sceneId: 'stage_1', name: 'Studio', revision: 4, activeCameraId: null, cameras: [] },
    })
    await visibleInspection

    let finishFirstSave!: (response: Response) => void
    const firstSaved = new Promise<Response>((resolve) => { finishFirstSave = resolve })
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (init?.method === 'PATCH') {
        return String(url).endsWith('/stage_1') ? firstSaved : new Response(null, { headers: { ETag: '"8"' } })
      }
      return Response.json({
        scene: { id: 'stage_2', dramaId: scope.dramaId, name: 'Second studio', state: null, revision: 7 },
      })
    })
    await invoke(cameraChannels.prepareSceneClose, { projectId: address.projectId })
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
    await invoke(cameraChannels.loadScene, secondAddress)
    await invoke(cameraChannels.editorMounted, { projectId: secondAddress.projectId, revision: 2 })
    const secondTurn = bindCameraAgentSession(win, { ...scope, sessionId: 'session_2' }, secondLifetime.signal)
    await expect(firstTurn({ type: 'editStage', sceneId: 'stage_2', expectedRevision: 4, operation }))
      .rejects.toMatchObject({ code: 'SCENE_MISMATCH' })

    const firstEdit = firstTurn({ type: 'editStage', sceneId: 'stage_1', expectedRevision: 4, operation })
    await Promise.race([firstEdit, vi.waitFor(() => expect(makeBackground).toHaveBeenCalledOnce())])
    await expect(invokeBackground(cameraChannels.loadBackgroundScene)).resolves.toMatchObject(address)
    await invokeBackground(cameraChannels.editorMounted, { projectId: address.projectId, revision: 1 })
    await vi.waitFor(() => expect(backgroundContents.send).toHaveBeenCalledOnce())
    const [, firstEditRequest] = backgroundContents.send.mock.lastCall!
    expect(firstEditRequest).toMatchObject({
      sceneId: 'stage_1', turnId: firstRequest.turnId, command: { expectedRevision: 1 },
    })
    const secondEdit = secondTurn({ type: 'editStage', sceneId: 'stage_2', expectedRevision: 2, operation })
    const [, secondEditRequest] = webContents.send.mock.lastCall!
    expect(secondEditRequest).toMatchObject({ sceneId: 'stage_2', command: { expectedRevision: 2 } })
    expect(secondEditRequest.turnId).not.toBe(firstRequest.turnId)
    const firstSnapshot = { sheetsById: { first: true }, definitionVersion: '1', revisionHistory: [] }
    const secondSnapshot = { sheetsById: { second: true }, definitionVersion: '1', revisionHistory: [] }
    await expect(invokeBackground(cameraChannels.saveScene, { projectId: secondAddress.projectId, state: firstSnapshot }))
      .rejects.toThrow('Camera Studio scene is not open')
    await expect(invoke(cameraChannels.saveScene, { projectId: address.projectId, state: secondSnapshot }))
      .rejects.toThrow('Camera Studio scene is not open')
    const firstSave = invokeBackground(cameraChannels.saveScene, { projectId: address.projectId, state: firstSnapshot })
    try {
      await invoke(cameraChannels.saveScene, { projectId: secondAddress.projectId, state: secondSnapshot })
      const [firstPatch, secondPatch] = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'PATCH')
      expect(String(firstPatch?.[0])).toBe(`${origin}/api/dramas/drama_1/scenes3d/stage_1`)
      expect(new Headers(firstPatch?.[1]?.headers).get('if-match')).toBe('"1"')
      expect(String(secondPatch?.[0])).toBe(`${origin}/api/dramas/drama_1/scenes3d/stage_2`)
      expect(new Headers(secondPatch?.[1]?.headers).get('if-match')).toBe('"7"')
    } finally {
      finishFirstSave(new Response(null, { headers: { ETag: '"2"' } }))
    }
    await firstSave
    ipcMain.emit(cameraChannels.agentResult, sender, secondEditRequest.id, {
      ok: true, result: { type: 'editStage', sceneId: 'stage_2', revision: 3, operation: { ...operation, objectId: 'model:second' } },
    })
    ipcMain.emit(cameraChannels.agentResult, backgroundSender, firstEditRequest.id, {
      ok: true, result: { type: 'editStage', sceneId: 'stage_1', revision: 2, operation: { ...operation, objectId: 'model:first' } },
    })
    await expect(secondEdit).resolves.toMatchObject({ sceneId: 'stage_2', revision: 3 })
    await expect(firstEdit).resolves.toMatchObject({ sceneId: 'stage_1', revision: 5 })

    const firstNext = firstTurn({ type: 'inspect' })
    const stopped = expect(firstNext).rejects.toMatchObject({ code: 'ABORTED' })
    const secondNext = secondTurn({ type: 'inspect' })
    const [, secondNextRequest] = webContents.send.mock.lastCall!
    firstLifetime.abort()
    await stopped
    ipcMain.emit(cameraChannels.agentResult, sender, secondNextRequest.id, {
      ok: true, result: { type: 'inspect', sceneId: 'stage_2', name: 'Second studio', revision: 3, activeCameraId: null, cameras: [] },
    })
    await expect(secondNext).resolves.toMatchObject({ sceneId: 'stage_2' })
    await vi.waitFor(() => expect(backgroundContents.send).toHaveBeenLastCalledWith(
      cameraChannels.command, expect.any(Number), { type: 'dispose' },
    ))
    const [, disposeRequest] = backgroundContents.send.mock.lastCall!
    ipcMain.emit(cameraChannels.commandResult, backgroundSender, disposeRequest)
    await vi.waitFor(() => expect(backgroundWindow.destroy).toHaveBeenCalledOnce())
    secondLifetime.abort()
  })

  it('keeps the original scene before the first tool and hands off a starting background editor on return', async () => {
    const lifetime = new AbortController()
    const execute = bindCameraAgentSession(win, scope, lifetime.signal)
    const secondAddress = { ...address, projectId: 'stage:stage_2' }
    vi.mocked(fetch).mockImplementation(async (url) => Response.json({
      scene: { id: String(url).split('/').at(-1), dramaId: scope.dramaId, name: 'Studio', state: null, revision: 1 },
    }))
    await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
    await invoke(cameraChannels.loadScene, secondAddress)
    await invoke(cameraChannels.editorMounted, { projectId: secondAddress.projectId, revision: 1 })

    const inspection = execute({ type: 'inspect' })
    void inspection.catch(() => {})
    expect(makeBackground).toHaveBeenCalledOnce()
    await expect(invokeBackground(cameraChannels.loadBackgroundScene)).resolves.toMatchObject(address)
    await invoke(cameraChannels.sceneClosed, { projectId: secondAddress.projectId })
    await invoke(cameraChannels.loadScene, address)
    expect(backgroundWindow.destroy).toHaveBeenCalledOnce()
    expect(webContents.send).not.toHaveBeenCalled()
    await invoke(cameraChannels.editorMounted, { projectId: address.projectId, revision: 1 })
    await vi.waitFor(() => expect(webContents.send).toHaveBeenCalledOnce())
    const [, request] = webContents.send.mock.lastCall!
    expect(request).toMatchObject({ sceneId: 'stage_1' })
    ipcMain.emit(cameraChannels.agentResult, sender, request.id, {
      ok: true, result: { type: 'inspect', sceneId: 'stage_1', name: 'Studio', revision: 1, activeCameraId: null, cameras: [] },
    })
    await expect(inspection).resolves.toMatchObject({ sceneId: 'stage_1' })
    lifetime.abort()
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

    const deletion = { type: 'deleteObject', objectId: cameraId } as const
    const deleting = execute({ type: 'editStage', sceneId, expectedRevision: 13, operation: deletion })
    await vi.waitFor(() => expect(backgroundContents.send).toHaveBeenCalledTimes(2))
    const [, deleteRequest] = backgroundContents.send.mock.lastCall!
    expect(deleteRequest.command).toMatchObject({ expectedRevision: 3, operation: deletion })
    ipcMain.emit(cameraChannels.agentResult, backgroundSender, deleteRequest.id, {
      ok: true, result: { type: 'editStage', sceneId, revision: 4, operation: deletion },
    })
    await expect(deleting).resolves.toMatchObject({ revision: 14, operation: deletion })

    const inspecting = execute({ type: 'inspect' })
    await vi.waitFor(() => expect(backgroundContents.send).toHaveBeenCalledTimes(3))
    const [, inspectRequest] = backgroundContents.send.mock.lastCall!
    expect(inspectRequest.view.cameraId).toBeUndefined()
    ipcMain.emit(cameraChannels.agentResult, backgroundSender, inspectRequest.id, {
      ok: true, result: { ...inspected, revision: 4 },
    })
    await expect(inspecting).resolves.toMatchObject({ revision: 14, activeCameraId: null })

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

  it('waits for the standalone copy to mount and points the same Agent turn at that scene', async () => {
    const lifetime = new AbortController()
    const execute = bindCameraAgentSession(win, scope, lifetime.signal)
    const copyAddress = { ...address, projectId: 'stage:stage_copy' }
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({
      scene: { id: 'stage_copy', dramaId: scope.dramaId, name: 'Studio at night', state: null, revision: 1 },
    }))
    let opened = false
    const open = execute({ type: 'openStage', sceneId: 'stage_copy' }).then((result) => {
      opened = true
      return result
    })
    void open.catch(() => {})
    try {
      const [closeChannel, closeId, closeCommand] = webContents.send.mock.lastCall!
      expect(closeChannel).toBe(cameraChannels.command)
      expect(closeCommand).toEqual({ type: 'close' })
      await invoke(cameraChannels.sceneClosed, { projectId: address.projectId })
      ipcMain.emit(cameraChannels.commandResult, sender, closeId)
      await vi.waitFor(() => expect(webContents.send).toHaveBeenLastCalledWith(
        cameraChannels.openStage, { dramaId: scope.dramaId, sceneId: 'stage_copy' },
      ))
      await invoke(cameraChannels.loadScene, copyAddress)
      expect(opened).toBe(false)
      await invoke(cameraChannels.editorMounted, { projectId: copyAddress.projectId, revision: 1 })
      await expect(open).resolves.toEqual({ type: 'openStage', sceneId: 'stage_copy', name: 'Studio at night' })

      await expect(execute({ type: 'inspect', sceneId: 'stage_1' })).rejects.toMatchObject({ code: 'SCENE_MISMATCH' })
      const inspecting = execute({ type: 'inspect', sceneId: 'stage_copy' })
      const [channel, request] = webContents.send.mock.lastCall!
      expect(channel).toBe(cameraChannels.agentCommand)
      const result = { type: 'inspect', sceneId: 'stage_copy', name: 'Studio at night', revision: 1, activeCameraId: null, cameras: [] }
      ipcMain.emit(cameraChannels.agentResult, sender, request.id, { ok: true, result })
      await expect(inspecting).resolves.toEqual(result)
    } finally {
      lifetime.abort()
    }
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
