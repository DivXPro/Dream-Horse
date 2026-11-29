import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTheme } from 'next-themes'
import { toast } from 'sonner'
import {
  registerModelPicker,
  setCameraStudioLocale,
  unregisterModelPicker,
  type CameraStudioHandle,
} from '@dreamerbird/camera-studio'
import { CameraAgentError } from '@dreamloom/script-core'
import type { CameraProductionDestination } from '@dreamloom/script-core'
import type { CameraCommand, CameraIpc, CameraSave } from '../../../desktop/src/camera-protocol.js'
import { Button } from '@/components/ui/button'
import { getI18n, useTranslation } from '@/i18n'
import { errorText, UiError } from '@/i18n/ui-error'
import { runCameraAgentCommand, sequenceCameraAgentCommands } from '../stage/cameraAgent.js'
import { CAMERA_CATALOG_URL, renderCameraExport, studioLocale } from '../stage/desktopCamera.js'
import { createCameraAgentTakeover } from '../stage/cameraAgentTakeover.js'
import { createIsolatedStageRenderer } from '../stage/isolatedStageRenderer.js'
import { mountStageStudio } from '../stage/mountStageStudio.js'
import { guardDesktopStageNavigation } from '../stage/desktopNavigation.js'
import { createHttpLibrarySource } from '../stage/httpLibrarySource.js'
import { DreamLoomModelPicker } from '../stage/components/ModelPicker.js'
import { importModels } from '../stage/importModels.js'
import { stageTheme } from '../stage/theme.js'
import type { ProductionMediaInput } from '../production/production-media.js'

type Props = {
  sceneId: string
  dramaId: string
  libraryBaseUrl: string
  ipc: CameraIpc
  returnHash?: string
  destination?: CameraProductionDestination
  productionExportStatus?: ReactNode
  saveProductionExport?: (output: ProductionMediaInput) => Promise<void>
  onLoadingChange?: ((loading: boolean) => void) | undefined
}
type SaveStatus = 'saved' | 'saving' | 'error' | 'conflict'

export function DesktopStageEditor({ sceneId, dramaId, libraryBaseUrl, ipc, returnHash, destination, productionExportStatus, saveProductionExport, onLoadingChange }: Props) {
  const { t } = useTranslation()
  const { resolvedTheme } = useTheme()
  const i18n = getI18n()
  const frame = useRef<HTMLElement>(null)
  const canvas = useRef<HTMLElement>(null)
  const retry = useRef<() => Promise<void>>(async () => {})
  const [ready, setReady] = useState(false)
  const [agentEditing, setAgentEditing] = useState(false)
  const [status, setStatus] = useState<SaveStatus>('saved')
  const hasSaveIssue = status === 'error' || status === 'conflict'
  const [error, setError] = useState<string>()
  const [openAttempt, setOpenAttempt] = useState(0)

  useLayoutEffect(() => onLoadingChange?.(!ready && !error), [error, onLoadingChange, ready])

  useEffect(() => {
    const container = canvas.current!
    const projectId = `stage:${sceneId}`
    const sceneHash = location.hash
    const listHash = returnHash ?? `#/dramas/${encodeURIComponent(dramaId)}/stage`
    let editor: CameraStudioHandle | undefined
    let mounted: ReturnType<typeof mountStageStudio> | undefined
    let sceneName: string | undefined
    let active = true
    let closeFailed = false
    let opened = false
    let loaded = false
    let closeInFlight: Promise<void> | undefined
    let stopGuard = () => {}
    let saveQueue = Promise.resolve()
    const agentRequests = new Map<number, AbortController>()
    const renderer = createIsolatedStageRenderer({ projectId, dramaId, libraryBaseUrl })
    const takeover = createCameraAgentTakeover(
      async (locked) => {
        if (locked && (!active || !editor || closeInFlight)) throw new CameraAgentError('EDITOR_UNAVAILABLE')
        if (active) await editor?.setReadOnly(locked)
      },
      (locked) => { if (active) setAgentEditing(locked) },
      renderer.dispose,
      {
        sampleObjects: async (timeSeconds, signal) => {
          await editor!.flushState()
          return renderer.sampleObjects(editor!.getCommittedSceneState(), timeSeconds, signal)
        },
        preview: async (camera, timesMs, signal) => {
          await editor!.flushState()
          return renderer.preview(editor!.getCommittedSceneState(), camera, timesMs, signal)
        },
        export: async (command, signal) => {
          await editor!.flushState()
          return renderer.export(editor!.getCommittedSceneState(), command, signal)
        },
      },
    )

    const cancelAgentRequests = () => {
      for (const controller of agentRequests.values()) controller.abort()
      agentRequests.clear()
    }

    const report = (cause: unknown) => {
      if (active) toast.error(errorText(cause, i18n.t.bind(i18n)))
    }

    const saveScene = (scene: CameraSave) => {
      const saved = saveQueue.then(async () => {
        if (active) setStatus('saving')
        try {
          await ipc.saveScene(scene)
          if (active) setStatus('saved')
        } catch (cause) {
          if (active) setStatus(cause instanceof Error && (/\[(409|412)\]/.test(cause.message)) ? 'conflict' : 'error')
          throw cause
        }
      })
      saveQueue = saved.catch(() => {})
      return saved
    }

    setReady(false)
    setAgentEditing(false)
    setError(undefined)
    setStatus('saved')

    const opening = (async () => {
      const { initialState, name } = await ipc.loadScene({ projectId, dramaId })
      loaded = true
      if (!active) {
        await ipc.sceneClosed({ projectId })
        loaded = false
        return
      }
      mounted = mountStageStudio(container, {
        project: projectId,
        state: { initialState, throttleMs: 0, onStateChange: (state) => saveScene({ projectId, state }) },
        sync: false,
        onSaveExport: (output) => saveProductionExport
          ? saveProductionExport({
              kind: output.kind,
              fileName: output.fileName,
              blob: output.blob,
            })
          : output.blob.arrayBuffer().then((data) => ipc.saveExport({
            projectId, kind: output.kind, fileName: output.fileName, mimeType: output.mimeType, data,
          })),
        async onSceneClosed(scene) {
          opened = false
          cancelAgentRequests()
          try {
            await ipc.sceneClosed(scene)
          } catch (cause) {
            report(cause)
          } finally {
            loaded = false
            if (active) {
              setReady(false)
              stopGuard()
              if (location.hash === sceneHash) location.hash = listHash
            }
          }
        },
        assets: { baseUrl: CAMERA_CATALOG_URL },
        storage: createHttpLibrarySource({ baseUrl: libraryBaseUrl, dramaId }),
        scene: { includeDemoModel: false },
        ui: {
          hideLeftStrip: true,
          panels: { outline: true, details: true },
          portalContainer: frame.current!,
          projectName: name,
          locale: studioLocale(i18n.resolvedLanguage ?? i18n.language),
          theme: stageTheme,
        },
        onError: ({ message }) => toast.error(message),
      }, () => { void close().catch(() => {}) })
      registerModelPicker((props) => (
        <DreamLoomModelPicker {...props} onImportFiles={(files) => importModels(files, () => {
          if (!active || !opened || closeInFlight) throw new CameraAgentError('EDITOR_UNAVAILABLE')
          if (takeover.locked()) throw new UiError('stage.editor.agentEditing')
        })} />
      ))
      editor = await mounted.open()
      sceneName = name
      opened = true
      if (active && destination) await ipc.sceneReady({ projectId, destination })
      if (active) setReady(true)
    })().catch(async (cause: unknown) => {
      if (loaded) {
        await ipc.sceneClosed({ projectId }).catch(report)
        loaded = false
      }
      if (active) {
        stopGuard()
        setError(errorText(cause, i18n.t.bind(i18n)))
      }
    })

    function close(dispose = false): Promise<void> {
      if (!dispose && active && takeover.locked()) {
        const cause = new UiError('stage.editor.agentEditing')
        report(cause)
        return Promise.reject(cause)
      }
      closeInFlight ??= (async () => {
        cancelAgentRequests()
        await opening
        try {
          if (dispose) await takeover.release()
          if (opened) await editor?.closeScene()
          if (dispose || !opened) mounted?.unmount()
          closeFailed = false
        } catch (cause) {
          closeFailed = true
          report(cause)
          throw cause
        }
      })().finally(() => { closeInFlight = undefined })
      return closeInFlight
    }

    retry.current = async () => {
      if (closeFailed) return close()
      await editor?.flushState()
    }
    stopGuard = guardDesktopStageNavigation(() => close())

    const onLocale = (locale: string) => { if (editor) setCameraStudioLocale(studioLocale(locale)) }
    i18n.on('languageChanged', onLocale)
    const onCommand = async (command: CameraCommand) => {
      switch (command.type) {
        case 'close':
          await close()
          break
        case 'dispose':
          await close(true)
          break
        case 'setLocale':
          await i18n.changeLanguage(command.locale)
          break
        case 'captureStill':
        case 'startVideo':
          await opening
          if (!editor) throw new Error('Camera Studio scene is not ready')
          await renderCameraExport(editor, command).then(async ({ blob, kind, fileName, mimeType }) => {
            if (saveProductionExport) await saveProductionExport({ kind, fileName, blob })
            else await ipc.saveExport({ projectId, kind, fileName, mimeType, data: await blob.arrayBuffer() })
          }).catch((cause) => { report(cause); throw cause })
          break
      }
    }
    const unsubscribe = ipc.onCommand(onCommand)
    const dispatchAgentCommand = sequenceCameraAgentCommands(async (request, signal) => {
      if (!active || !editor || !opened || sceneName === undefined || closeInFlight) {
        throw new CameraAgentError('EDITOR_UNAVAILABLE')
      }
      const sceneEditor = editor
      const name = sceneName
      return takeover.run(request.turnId, signal, async (view) => {
        const result = await runCameraAgentCommand(sceneEditor, { dramaId, sceneId, name }, request, ipc.saveAgentExport, signal, view)
        if (result.type === 'editStage' || result.type === 'createCamera' || result.type === 'updateCamera') await sceneEditor.flushState()
        return result
      })
    })
    const stopAgentCommands = ipc.onAgentCommand(async (request) => {
      if (agentRequests.has(request.id)) throw new CameraAgentError('COMMAND_FAILED')
      const controller = new AbortController()
      agentRequests.set(request.id, controller)
      try {
        return await dispatchAgentCommand(request, controller.signal)
      } finally {
        agentRequests.delete(request.id)
      }
    })
    const stopAgentCancellation = ipc.onAgentCancel((id) => agentRequests.get(id)?.abort())
    const stopAgentTurn = ipc.onAgentTurnEnded((turnId) => { void takeover.release(turnId).catch(report) })

    return () => {
      active = false
      stopGuard()
      unsubscribe()
      stopAgentCommands()
      stopAgentCancellation()
      stopAgentTurn()
      cancelAgentRequests()
      void takeover.release().catch(() => {})
      renderer.dispose()
      i18n.off('languageChanged', onLocale)
      unregisterModelPicker()
      void close(true).catch(() => {})
    }
  }, [sceneId, dramaId, libraryBaseUrl, ipc, i18n, openAttempt, returnHash, destination, saveProductionExport])

  return (
    <main
      ref={frame}
      className="stage-editor relative isolate min-h-0 flex-1 overflow-hidden"
      data-theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
      data-stage-editor={sceneId}
      data-testid="stage-editor"
    >
      {(productionExportStatus || hasSaveIssue || agentEditing) && (
        <div className="stage-editor-status">
          {productionExportStatus}
          {agentEditing && <span role="status">{t('stage.editor.agentEditing')}</span>}
          {hasSaveIssue && (
            <>
              <span role="status" data-testid="stage-save-status" data-save-status={status}>{t(`stage.editor.saveStatus.${status}`)}</span>
              <Button size="sm" variant="outline" onClick={() => void retry.current().catch(() => {})}>{t('common.retry')}</Button>
            </>
          )}
        </div>
      )}
      {error ? (
        <div role="alert" className="p-6">
          <h1>{t('stage.editor.loadFailed')}</h1>
          <p>{error}</p>
          <Button size="sm" variant="outline" onClick={() => setOpenAttempt((attempt) => attempt + 1)}>{t('common.retry')}</Button>
          {returnHash && (
            <Button size="sm" variant="outline" onClick={() => { location.hash = returnHash }}>
              {t('production.media.backToProduction')}
            </Button>
          )}
        </div>
      ) : null}
      <section ref={canvas} className="stage-editor-canvas h-full" aria-label={t('stage.editor.canvasAria')} />
    </main>
  )
}
