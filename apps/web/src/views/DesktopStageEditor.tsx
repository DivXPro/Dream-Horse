import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTheme } from 'next-themes'
import { toast } from 'sonner'
import {
  mountCameraStudioDesktop,
  registerModelPicker,
  unregisterModelPicker,
  type CameraStudioDesktop,
} from '@dreamerbird/camera-studio'
import { CameraAgentError } from '@dreamloom/script-core'
import type { CameraProductionDestination } from '@dreamloom/script-core'
import type { CameraCommand, CameraIpc, CameraSave } from '../../../desktop/src/camera-protocol.js'
import { Button } from '@/components/ui/button'
import { getI18n, useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { runCameraAgentCommand, sequenceCameraAgentCommands } from '../stage/cameraAgent.js'
import { CAMERA_CATALOG_URL, runCameraExport, studioLocale } from '../stage/desktopCamera.js'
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
    let editor: CameraStudioDesktop | undefined
    let sceneName: string | undefined
    let active = true
    let closeFailed = false
    let opened = false
    let loaded = false
    let closeInFlight: Promise<void> | undefined
    let stopGuard = () => {}
    let saveQueue = Promise.resolve()
    const agentRequests = new Map<number, AbortController>()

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
      editor = mountCameraStudioDesktop(container, {
        saveScene,
        saveExport: (output) => saveProductionExport
          ? saveProductionExport({
              kind: output.kind,
              fileName: output.fileName,
              blob: new Blob([output.data], { type: output.mimeType }),
            })
          : ipc.saveExport(output),
        async sceneClosed(scene) {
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
      }, {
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
      })
      registerModelPicker((props) => (
        <DreamLoomModelPicker {...props} onImportFiles={async (files) => {
          if (!editor?.api) throw new Error('Camera Studio scene is not ready')
          await importModels(editor.api, files)
        }} />
      ))
      await editor.openScene({ projectId, initialState })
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
      closeInFlight ??= (async () => {
        cancelAgentRequests()
        await opening
        try {
          if (dispose) await editor?.dispose()
          else if (opened) await editor?.closeScene()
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
      if (editor?.api) {
        const { content } = await editor.api.project.exportState()
        await saveScene({ projectId, state: content })
      }
    }
    stopGuard = guardDesktopStageNavigation(() => close())

    const onLocale = (locale: string) => editor?.setLocale(studioLocale(locale))
    i18n.on('languageChanged', onLocale)
    const onCommand = async (command: CameraCommand) => {
      switch (command.type) {
        case 'close':
          await close()
          break
        case 'dispose':
          await close(true)
          // A concurrent route close can finish first. Release the handle too.
          await editor?.dispose()
          break
        case 'setLocale':
          await i18n.changeLanguage(command.locale)
          break
        case 'captureStill':
        case 'startVideo':
          await opening
          if (!editor) throw new Error('Camera Studio scene is not ready')
          await runCameraExport(editor, command).catch((cause) => { report(cause); throw cause })
          break
      }
    }
    const unsubscribe = ipc.onCommand(onCommand)
    const dispatchAgentCommand = sequenceCameraAgentCommands((request, signal) => {
      if (!active || !editor || !opened || sceneName === undefined || closeInFlight) {
        throw new CameraAgentError('EDITOR_UNAVAILABLE')
      }
      return runCameraAgentCommand(editor, { dramaId, sceneId, name: sceneName }, request, ipc.saveAgentExport, signal)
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

    return () => {
      active = false
      stopGuard()
      unsubscribe()
      stopAgentCommands()
      stopAgentCancellation()
      cancelAgentRequests()
      i18n.off('languageChanged', onLocale)
      unregisterModelPicker()
      void (opened ? close(true) : opening.then(() => editor?.dispose())).catch(() => {})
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
      {(productionExportStatus || hasSaveIssue) && (
        <div className="absolute top-2 right-2 z-30 flex items-center gap-2 rounded-md bg-background/90 px-3 py-1.5 text-xs shadow-sm">
          {productionExportStatus}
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
