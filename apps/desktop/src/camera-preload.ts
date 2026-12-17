import { contextBridge, ipcRenderer } from 'electron'
import { parseCameraAgentResult } from '@dreamloom/script-core/camera-agent'
import { cameraAgentFailureCode, cameraChannels, parseCameraAgentRequest, parseCameraCommand, parseProductionStageNavigation, parseStageNavigation, type CameraIpc } from './camera-protocol.js'
import { appNavigationChannels, type AppNavigation } from './app-navigation-protocol.js'
import { windowChromeChannels, type WindowChrome } from './window-chrome-protocol.js'
import {
  windowControlsChannels,
  type WindowControls,
  type WindowControlState,
} from './window-controls-protocol.js'
import { updateChannels, type DesktopUpdate, type DesktopUpdateState } from './update-protocol.js'
import { agentPluginChannels, type AgentPlugins } from './agent-plugins-protocol.js'

const api: CameraIpc = {
  loadScene: (address) => ipcRenderer.invoke(cameraChannels.loadScene, address),
  loadBackgroundScene: () => ipcRenderer.invoke(cameraChannels.loadBackgroundScene),
  confirmBackgroundSave: (requestId) => ipcRenderer.invoke(cameraChannels.confirmBackgroundSave, requestId),
  editorMounted: (input) => ipcRenderer.invoke(cameraChannels.editorMounted, input),
  prepareSceneClose: (input) => ipcRenderer.invoke(cameraChannels.prepareSceneClose, input),
  cancelSceneClose: (input) => ipcRenderer.invoke(cameraChannels.cancelSceneClose, input),
  saveScene: (scene) => ipcRenderer.invoke(cameraChannels.saveScene, scene),
  saveExport: (output) => ipcRenderer.invoke(cameraChannels.saveExport, output),
  saveAgentExport: (id, output) => ipcRenderer.invoke(cameraChannels.saveAgentExport, { id, output }),
  onAgentCommand(handler) {
    const receive = async (_event: Electron.IpcRendererEvent, input: unknown) => {
      if (!input || typeof input !== 'object' || !('id' in input) || !Number.isSafeInteger(input.id)) return
      try {
        const request = parseCameraAgentRequest(input)
        const outcome = await handler(request)
        if ('error' in outcome) {
          ipcRenderer.send(cameraChannels.agentResult, request.id, { ok: false, code: cameraAgentFailureCode(outcome.error), pipe: outcome.pipe })
          return
        }
        const result = parseCameraAgentResult(outcome, request.command)
        ipcRenderer.send(cameraChannels.agentResult, request.id, { ok: true, result })
      } catch (error) {
        ipcRenderer.send(cameraChannels.agentResult, input.id, { ok: false, code: cameraAgentFailureCode(error) })
      }
    }
    ipcRenderer.on(cameraChannels.agentCommand, receive)
    return () => ipcRenderer.removeListener(cameraChannels.agentCommand, receive)
  },
  onAgentCancel(handler) {
    const receive = (_event: Electron.IpcRendererEvent, id: number) => {
      if (Number.isSafeInteger(id)) handler(id)
    }
    ipcRenderer.on(cameraChannels.agentCancel, receive)
    return () => ipcRenderer.removeListener(cameraChannels.agentCancel, receive)
  },
  onAgentTurnEnded(handler) {
    const receive = (_event: Electron.IpcRendererEvent, turnId: unknown) => {
      if (typeof turnId === 'string') handler(turnId)
    }
    ipcRenderer.on(cameraChannels.agentTurnEnded, receive)
    return () => ipcRenderer.removeListener(cameraChannels.agentTurnEnded, receive)
  },
  onOpenProductionStage(handler) {
    const receive = (_event: Electron.IpcRendererEvent, input: unknown) => handler(parseProductionStageNavigation(input))
    ipcRenderer.on(cameraChannels.openProductionStage, receive)
    return () => ipcRenderer.removeListener(cameraChannels.openProductionStage, receive)
  },
  onOpenStage(handler) {
    const receive = (_event: Electron.IpcRendererEvent, input: unknown) => handler(parseStageNavigation(input))
    ipcRenderer.on(cameraChannels.openStage, receive)
    return () => ipcRenderer.removeListener(cameraChannels.openStage, receive)
  },
  sceneReady: (input) => ipcRenderer.invoke(cameraChannels.sceneReady, input),
  sceneClosed: (scene) => ipcRenderer.invoke(cameraChannels.sceneClosed, scene),
  onCommand(handler) {
    const receive = async (_event: Electron.IpcRendererEvent, requestId: number, input: unknown) => {
      if (!Number.isSafeInteger(requestId)) return
      try {
        await handler(parseCameraCommand(input), requestId)
        ipcRenderer.send(cameraChannels.commandResult, requestId)
      } catch (error) {
        ipcRenderer.send(cameraChannels.commandResult, requestId, error instanceof Error ? error.message : String(error))
      }
    }
    ipcRenderer.on(cameraChannels.command, receive)
    return () => ipcRenderer.removeListener(cameraChannels.command, receive)
  },
}

if (process.isMainFrame) {
  contextBridge.exposeInMainWorld('dreamloomCamera', api)
  const navigation: AppNavigation = {
    onOpenSettings(listener) {
      const receive = () => listener()
      ipcRenderer.on(appNavigationChannels.openSettings, receive)
      return () => ipcRenderer.removeListener(appNavigationChannels.openSettings, receive)
    },
  }
  contextBridge.exposeInMainWorld('dreamloomAppNavigation', navigation)
  const updates: DesktopUpdate = {
    getState: () => ipcRenderer.invoke(updateChannels.getState),
    start: (version) => ipcRenderer.invoke(updateChannels.start, version),
    onState(listener) {
      const receive = (_event: Electron.IpcRendererEvent, state: DesktopUpdateState) => listener(state)
      ipcRenderer.on(updateChannels.state, receive)
      return () => ipcRenderer.removeListener(updateChannels.state, receive)
    },
  }
  contextBridge.exposeInMainWorld('dreamloomUpdate', updates)
  const agentPlugins: AgentPlugins = {
    list: (options) => ipcRenderer.invoke(agentPluginChannels.list, options?.cacheOnly),
    install: (id, version) => ipcRenderer.invoke(agentPluginChannels.install, id, version),
    remove: (id) => ipcRenderer.invoke(agentPluginChannels.remove, id),
  }
  contextBridge.exposeInMainWorld('dreamloomPlugins', agentPlugins)
  if (process.platform === 'darwin') {
    const windowControls: WindowControls = {
      close: () => ipcRenderer.invoke(windowControlsChannels.close),
      minimize: () => ipcRenderer.invoke(windowControlsChannels.minimize),
      toggleFullScreen: () => ipcRenderer.invoke(windowControlsChannels.toggleFullScreen),
      zoom: () => ipcRenderer.invoke(windowControlsChannels.zoom),
      tile: (mode) => ipcRenderer.invoke(windowControlsChannels.tile, mode),
      moveToDisplay: (displayId) => ipcRenderer.invoke(windowControlsChannels.moveToDisplay, displayId),
      getState: () => ipcRenderer.invoke(windowControlsChannels.getState),
      onState(listener) {
        const receive = (_event: Electron.IpcRendererEvent, state: WindowControlState) => listener(state)
        ipcRenderer.on(windowControlsChannels.stateChanged, receive)
        return () => ipcRenderer.removeListener(windowControlsChannels.stateChanged, receive)
      },
    }
    contextBridge.exposeInMainWorld('dreamloomWindowControls', windowControls)
  }
  if (process.platform === 'win32') {
    const windowChrome: WindowChrome = {
      listMenu: () => ipcRenderer.invoke(windowChromeChannels.listMenu),
      openMenu: (index, x, y) => ipcRenderer.invoke(windowChromeChannels.openMenu, index, x, y),
      setTheme: (theme) => ipcRenderer.invoke(windowChromeChannels.setTheme, theme),
    }
    contextBridge.exposeInMainWorld('dreamloomWindowChrome', windowChrome)
  }
}
