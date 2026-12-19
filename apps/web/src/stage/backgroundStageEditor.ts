import { bindSharedCover } from './sharedCover.js'
import { stageSceneUrl } from './api.js'
import { joinStageProtocol } from './stageProtocol.js'
import { stageModeling } from './modelingAccess.js'
import { CameraAgentError } from '@dreamloom/script-core'
import type { CameraIpc } from '../../../desktop/src/camera-protocol.js'
import { appConfig } from '../config.js'
import { runCameraAgentCommand, waitForCameraModels } from './cameraAgent.js'
import { createCameraAgentTakeover } from './cameraAgentTakeover.js'
import { waitForMountedStageObject } from './cameraStageAgent.js'
import { CAMERA_CATALOG_URL, renderCameraExport } from './desktopCamera.js'
import { listenForDesktopCameraAgent } from './desktopCameraAgent.js'
import { createHttpLibrarySource } from './httpLibrarySource.js'
import { createIsolatedStageRenderer } from './isolatedStageRenderer.js'
import { mountStageStudio } from './mountStageStudio.js'
import { createSceneCover } from './sceneCover.js'

export async function installBackgroundStageEditor(ipc: CameraIpc) {
  const snapshot = await ipc.loadBackgroundScene()
  const { projectId, dramaId, initialState, name } = snapshot
  const sceneId = projectId.slice('stage:'.length)
  const libraryBaseUrl = appConfig.apiBase.replace(/\/api\/?$/, '')
  const library = createHttpLibrarySource({ dramaId, baseUrl: libraryBaseUrl })
  const container = document.getElementById('root')!
  container.style.height = '100vh'
  const cover = createSceneCover({ sceneId, dramaId, libraryBaseUrl, container, editor: () => null }, snapshot)
  const sceneUrl = stageSceneUrl({ dramaId, baseUrl: libraryBaseUrl }, sceneId)
  const client = snapshot.protocol === 4 ? await joinStageProtocol(sceneUrl).catch(async error => {
    await ipc.sceneClosed({ projectId }).catch(() => {})
    throw error
  }) : undefined
  const mounted = mountStageStudio(container, {
    project: projectId,
    modeling: stageModeling,
    state: client ? { initialState } : {
      initialState, throttleMs: 0,
      async onStateChange(state) {
        const revision = await ipc.saveScene({ projectId, state })
        cover.saved(state, revision)
      },
    },
    sync: false,
    storage: library,
    assets: { baseUrl: CAMERA_CATALOG_URL, includeBuiltinPoses: false },
    scene: { includeDemoModel: false },
  }, undefined, undefined, client)

  let stopCover: (() => void) | undefined
  try {
    const editor = await mounted.open()
    const connection = mounted.connection()
    if (connection) stopCover = bindSharedCover(connection, cover)
    const { api } = editor
    const renderer = createIsolatedStageRenderer({ projectId, dramaId, libraryBaseUrl })
    // Keep the SDK locked for the whole turn. If a Pipe step starts after
    // cancellation, it must not fall back to unrestricted interactive editing.
    const takeover = createCameraAgentTakeover(locked => client ? Promise.resolve() : editor.setReadOnly(locked), () => {}, renderer.dispose, {
      async sampleObjects(timeSeconds, signal) {
        await waitForCameraModels(api, signal)
        await api.sequence.seek({ position: timeSeconds })
        return (await api.scene.getSnapshot()).objects
      },
      async preview(camera, timesMs, signal) {
        if (!client) await editor.flushState()
        return renderer.preview(editor.getCommittedSceneState(), camera, timesMs, signal)
      },
      async export(command, signal) {
        await waitForCameraModels(api, signal, command.args?.cameraId)
        return renderCameraExport(editor, command, signal)
      },
    })
    let inspectingRestoredScene = true
    const agent = listenForDesktopCameraAgent(ipc, (request, signal) =>
      takeover.run(request.turnId, signal, async (view) => {
        if (request.command.type === 'inspect' && inspectingRestoredScene) {
          // Scene metadata is restored before its meshes are ready. Give the
          // first inspection time to read their transforms after a cold start.
          await waitForCameraModels(api, signal).catch((error: unknown) => {
            if (!(error instanceof CameraAgentError) || error.code !== 'EDITOR_UNAVAILABLE') throw error
          })
          inspectingRestoredScene = false
        } else if (request.command.type === 'updateCamera') {
          await waitForMountedStageObject(api, request.command.objectId, signal)
        }
        const result = await runCameraAgentCommand(editor, { dramaId, sceneId, name, ...(client && { shared: { client, sceneUrl } }) }, request, ipc.saveAgentExport, signal, view)
        if (!client && 'revision' in result && result.type !== 'inspect') await editor.flushState()
        return result
      }, request.view), (id) => { void takeover.release(id).catch(() => {}) })
    let savingForClose: Promise<void> | undefined
    const stopCommands = ipc.onCommand(async (command, requestId) => {
      if (command.type !== 'dispose') throw new CameraAgentError('COMMAND_FAILED')
      // A retried close can arrive while the previous flush is still running.
      savingForClose ??= agent.drain().then(() => takeover.release()).then(() => client ? undefined : editor.flushState())
        .finally(() => { savingForClose = undefined })
      await savingForClose
      await ipc.confirmBackgroundSave(requestId)
      stopCover?.()
      await editor.closeScene()
      agent.dispose()
      renderer.dispose()
      stopCommands()
      mounted.unmount()
    })
    const { revision } = await api.scene.getSnapshot()
    await ipc.editorMounted({ projectId, revision: client?.view().snapshot?.revision ?? revision })
  } catch (error) {
    stopCover?.()
    mounted.unmount()
    await ipc.sceneClosed({ projectId }).catch(() => {})
    throw error
  }
}
