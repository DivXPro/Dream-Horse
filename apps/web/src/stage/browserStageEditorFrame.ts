import { CameraAgentError } from '@dreamloom/script-core'
import type { SharedClient } from '@dreamloom/stage-runtime'
import { appConfig } from '../config.js'
import { stageSceneUrl } from './api.js'
import { createBrowserCameraEditor, dispatchEditor } from './browserCameraAgent.js'
import { waitForCameraModels } from './cameraAgent.js'
import { waitForMountedStageObject } from './cameraStageAgent.js'
import { CAMERA_CATALOG_URL } from './desktopCamera.js'
import { createHttpLibrarySource } from './httpLibrarySource.js'
import { abortable, createIsolatedStageRenderer } from './isolatedStageRenderer.js'
import { stageModeling } from './modelingAccess.js'
import { mountStageStudio } from './mountStageStudio.js'
import { loadStageSceneSession } from './sceneSync.js'
import { joinStageProtocol } from './stageProtocol.js'

export type BrowserStageEditor = Awaited<ReturnType<typeof openBrowserStageEditor>>

export async function openBrowserStageEditor(dramaId: string, sceneId: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const libraryBaseUrl = appConfig.apiBase.replace(/\/api\/?$/, '')
  const sceneUrl = stageSceneUrl({ baseUrl: libraryBaseUrl, dramaId }, sceneId)
  const session = await abortable(loadStageSceneSession(sceneUrl), signal)
  let client: SharedClient | undefined
  let mounted: ReturnType<typeof mountStageStudio> | undefined
  try {
    if (session.canEdit === false || (session.collaboration && session.protocol !== 4)) {
      throw new CameraAgentError('EDITOR_UNAVAILABLE')
    }
    if (session.protocol === 4) {
      client = await abortable(joinStageProtocol(sceneUrl).then(async (joined) => {
        if (signal.aborted) await joined.close()
        return joined
      }), signal)
    }
    signal.throwIfAborted()
    const projectId = `stage:${sceneId}`
    mounted = mountStageStudio(document.getElementById('root')!, {
      project: projectId,
      modeling: stageModeling,
      state: session.state,
      sync: false,
      storage: createHttpLibrarySource({ dramaId, baseUrl: libraryBaseUrl }),
      assets: { baseUrl: CAMERA_CATALOG_URL, includeBuiltinPoses: false },
      scene: { includeDemoModel: false },
    }, undefined, undefined, client)
    const handle = await abortable(mounted.open(), signal)
    const renderer = createIsolatedStageRenderer({ projectId, dramaId, libraryBaseUrl })
    const { editor, detach } = createBrowserCameraEditor({
      dramaId, sceneId, name: session.scene.name, ...(client && { shared: { client, sceneUrl } }),
    }, () => handle, () => {}, {
      async sampleObjects(timeSeconds, signal) {
        await handle.flushState()
        return renderer.sampleObjects(handle.getCommittedSceneState(), timeSeconds, signal)
      },
      async preview(camera, timesMs, signal) {
        await handle.flushState()
        return renderer.preview(handle.getCommittedSceneState(), camera, timesMs, signal)
      },
    }, renderer.dispose)
    let restoring = true
    return {
      name: session.scene.name,
      shared: !!client,
      async run(request: Parameters<typeof dispatchEditor>[1], signal: AbortSignal) {
        try {
          const command = request.command
          if (command.type === 'inspect' && restoring) {
            await waitForCameraModels(handle.api, signal).catch((error: unknown) => {
              if (!(error instanceof CameraAgentError) || error.code !== 'EDITOR_UNAVAILABLE') throw error
            })
            restoring = false
          } else if (command.type === 'updateCamera') {
            await waitForMountedStageObject(handle.api, command.objectId, signal)
          }
          const result = await dispatchEditor(editor, request, signal)
          return { result }
        } catch (error) {
          if (error instanceof CameraAgentError) return { error: error.code, pipe: error.pipe }
          return { error: 'COMMAND_FAILED' as const }
        }
      },
      dispose() {
        void detach().catch(() => {})
        session.dispose?.()
        renderer.dispose()
        mounted?.unmount()
      },
    }
  } catch (error) {
    mounted?.unmount()
    if (!mounted) void client?.close()
    session.dispose?.()
    throw error
  }
}
