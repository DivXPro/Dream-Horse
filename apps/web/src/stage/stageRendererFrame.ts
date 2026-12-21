import type { WorkbenchApi, WorkbenchHandle } from '@dreamerbird/workbench'
import { CameraAgentError, type CameraAgentCommand } from '@dreamloom/script-core'
import type { openBrowserStageEditor } from './browserStageEditorFrame.js'
import { adjustCharacterPose } from './cameraStagePose.js'
import { listCameraStageResources } from './cameraStageAgent.js'
import { waitForCameraModels } from './cameraAgent.js'
import { renderCameraPreviewFrames, type StagePreviewCamera } from './cameraPreviewRenderer.js'
import { CAMERA_CATALOG_URL, renderCameraExport, type CameraExportCommand } from './desktopCamera.js'
import { createHttpLibrarySource } from './httpLibrarySource.js'
import { mountStageStudio } from './mountStageStudio.js'

export const stageRendererReady = 'dreamloom-stage-renderer-ready'

export type StageRendererConfig = {
  projectId: string
  dramaId: string
  libraryBaseUrl: string
  captureOnly: boolean
}

type PoseRequest = Extract<CameraAgentCommand, { type: 'listResources' }> |
  Extract<Extract<CameraAgentCommand, { type: 'editStage' }>['operation'], { type: 'adjustPose' }>

export type StageRenderer = {
  openBackgroundStage: typeof openBrowserStageEditor
  pose(command: PoseRequest, signal: AbortSignal): Promise<Awaited<ReturnType<typeof listCameraStageResources>> | { value: string }>
  initialize(config: StageRendererConfig, snapshot: unknown): Promise<void>
  applySceneState(snapshot: unknown): Promise<void>
  preview(camera: StagePreviewCamera, timesMs: number[], signal: AbortSignal): ReturnType<typeof renderCameraPreviewFrames>
  sampleObjects(timeSeconds: number, signal: AbortSignal): Promise<Awaited<ReturnType<WorkbenchApi['scene']['getSnapshot']>>['objects']>
  export(command: CameraExportCommand, signal: AbortSignal): ReturnType<typeof renderCameraExport>
}

declare global {
  interface Window {
    dreamloomStageRenderer?: StageRenderer
  }
}

export function installStageRenderer() {
  const container = document.getElementById('root')!
  container.style.height = '100vh'
  let editor: WorkbenchHandle | undefined

  function getEditor() {
    if (!editor) throw new CameraAgentError('EDITOR_UNAVAILABLE')
    return editor
  }

  window.dreamloomStageRenderer = {
    async openBackgroundStage(dramaId, sceneId, signal) {
      const { openBrowserStageEditor } = await import('./browserStageEditorFrame.js')
      return openBrowserStageEditor(dramaId, sceneId, signal)
    },
    async initialize({ projectId, dramaId, libraryBaseUrl, captureOnly }, snapshot) {
      editor = await mountStageStudio(container, {
        project: projectId,
        modeling: { enabled: true },
        state: { initialState: structuredClone(snapshot), throttleMs: 0, onStateChange() {} },
        sync: false,
        storage: createHttpLibrarySource({ dramaId, baseUrl: libraryBaseUrl }),
        assets: { baseUrl: CAMERA_CATALOG_URL, includeBuiltinPoses: false },
        scene: { includeDemoModel: false, captureOnly },
      }).open()
    },
    async applySceneState(snapshot) {
      const editor = getEditor()
      await editor.flushState()
      editor.applySceneState(structuredClone(snapshot))
    },
    async pose(command, signal) {
      const editor = getEditor()
      const { api } = editor
      await waitForCameraModels(api, signal)
      if (command.type === 'listResources') {
        if (command.kind !== 'poseControls') throw new CameraAgentError('INVALID_STAGE_EDIT')
        return listCameraStageResources(api, command, editor.getCommittedSceneState, signal)
      }
      const { revision } = await api.scene.getSnapshot()
      await adjustCharacterPose(api, command, revision, signal)
      const frames = await api.keyframes.list({ objectId: command.objectId, propPath: ['pose'] })
      const value = frames.find(frame => frame.position === command.timeSeconds)?.value
      if (typeof value !== 'string') throw new CameraAgentError('INVALID_STAGE_EDIT')
      return { value }
    },
    async preview(camera, timesMs, signal) {
      const editor = getEditor()
      const { api } = editor
      await waitForCameraModels(api, signal, 'key' in camera ? `camera:${camera.key}` : undefined)
      return renderCameraPreviewFrames(editor, camera, timesMs, signal)
    },
    async sampleObjects(timeSeconds, signal) {
      const { api } = getEditor()
      await waitForCameraModels(api, signal)
      await api.sequence.seek({ position: timeSeconds })
      return (await api.scene.getSnapshot()).objects
    },
    async export(command, signal) {
      const editor = getEditor()
      await waitForCameraModels(editor.api, signal, command.args?.cameraId)
      return renderCameraExport(editor, command, signal)
    },
  }
  window.parent.postMessage(stageRendererReady, location.origin)
}
