import { contextBridge, ipcRenderer } from 'electron'
import { parseCameraAgentResult } from '@dreamloom/script-core/camera-agent'
import { cameraAgentFailureCode, cameraChannels, parseCameraAgentRequest, parseCameraCommand, parseProductionStageNavigation, type CameraIpc } from './camera-protocol.js'
import {
  macWindowControlChannels,
  windowChromeChannels,
  type MacWindowControls,
  type WindowChrome,
} from './window-chrome-protocol.js'

const api: CameraIpc = {
  loadScene: (address) => ipcRenderer.invoke(cameraChannels.loadScene, address),
  saveScene: (scene) => ipcRenderer.invoke(cameraChannels.saveScene, scene),
  saveExport: (output) => ipcRenderer.invoke(cameraChannels.saveExport, output),
  saveAgentExport: (id, output) => ipcRenderer.invoke(cameraChannels.saveAgentExport, { id, output }),
  onAgentCommand(handler) {
    const receive = async (_event: Electron.IpcRendererEvent, input: unknown) => {
      if (!input || typeof input !== 'object' || !('id' in input) || !Number.isSafeInteger(input.id)) return
      try {
        const request = parseCameraAgentRequest(input)
        const result = parseCameraAgentResult(await handler(request))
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
  onOpenProductionStage(handler) {
    const receive = (_event: Electron.IpcRendererEvent, input: unknown) => handler(parseProductionStageNavigation(input))
    ipcRenderer.on(cameraChannels.openProductionStage, receive)
    return () => ipcRenderer.removeListener(cameraChannels.openProductionStage, receive)
  },
  sceneReady: (input) => ipcRenderer.invoke(cameraChannels.sceneReady, input),
  sceneClosed: (scene) => ipcRenderer.invoke(cameraChannels.sceneClosed, scene),
  onCommand(handler) {
    const receive = async (_event: Electron.IpcRendererEvent, requestId: number, input: unknown) => {
      if (!Number.isSafeInteger(requestId)) return
      try {
        await handler(parseCameraCommand(input))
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
  if (process.platform === 'darwin') {
    const macWindowControls: MacWindowControls = {
      minimize: () => ipcRenderer.invoke(macWindowControlChannels.minimize),
      toggleFullScreen: () => ipcRenderer.invoke(macWindowControlChannels.toggleFullScreen),
      close: () => ipcRenderer.invoke(macWindowControlChannels.close),
    }
    contextBridge.exposeInMainWorld('dreamloomMacWindowControls', macWindowControls)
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
