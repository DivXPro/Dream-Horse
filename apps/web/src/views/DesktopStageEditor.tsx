import { bindSharedCover } from '../stage/sharedCover.js'
import { DesktopCollaboration } from '../stage/StageCollaboration.js'
import { joinStageProtocol } from '../stage/stageProtocol.js'
import { stageSceneUrl } from '../stage/api.js'
import type { SharedClient } from '@dreamerbird/workbench/collaboration'
import { stageModeling } from '../stage/modelingAccess.js'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTheme } from 'next-themes'
import { toast } from 'sonner'
import {
  registerModelPicker,
  setWorkbenchLocale,
  unregisterModelPicker,
  type WorkbenchHandle,
  type WorkbenchSaveExport,
} from '@dreamerbird/workbench'
import { CameraAgentError } from '@dreamloom/script-core'
import type { CameraProductionDestination } from '@dreamloom/script-core'
import type { CameraCommand, CameraIpc, CameraSave } from '../../../desktop/src/camera-protocol.js'
import { Button } from '@/components/ui/button'
import { getI18n, useTranslation } from '@/i18n'
import { errorText, UiError } from '@/i18n/ui-error'
import { runCameraAgentCommand } from '../stage/cameraAgent.js'
import { CAMERA_CATALOG_URL, renderCameraExport, studioLocale } from '../stage/desktopCamera.js'
import { createCameraAgentTakeover } from '../stage/cameraAgentTakeover.js'
import { listenForDesktopCameraAgent } from '../stage/desktopCameraAgent.js'
import { createIsolatedStageRenderer } from '../stage/isolatedStageRenderer.js'
import { mountStageStudio } from '../stage/mountStageStudio.js'
import { guardDesktopStageNavigation } from '../stage/desktopNavigation.js'
import { createHttpLibrarySource } from '../stage/httpLibrarySource.js'
import { DreamLoomModelPicker } from '../stage/components/ModelPicker.js'
import { importModels } from '../stage/importModels.js'
import { observeStageTimelineTheme, stageTheme } from '../stage/theme.js'
import { attachStageViewPersistence } from '../stage/viewPersistence.js'
import { stageObjectMenuItems } from '../stage/stageChatReference.js'
import { createSceneCover } from '../stage/sceneCover.js'
import { StageCoverActions } from '../stage/StageCoverActions.js'

type Props = {
  sceneId: string
  dramaId: string
  libraryBaseUrl: string
  ipc: CameraIpc
  returnHash?: string
  canvasOrigin?: boolean
  destination?: CameraProductionDestination
  exportStatus?: ReactNode
  onSaveExport: WorkbenchSaveExport
  finishExport: () => Promise<void>
  onLoadingChange?: ((loading: boolean) => void) | undefined
}
type SaveStatus = 'saved' | 'saving' | 'error' | 'conflict'

export function DesktopStageEditor({ sceneId, dramaId, libraryBaseUrl, ipc, returnHash, canvasOrigin, destination, exportStatus, onSaveExport, finishExport, onLoadingChange }: Props) {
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
  const sceneUrl = stageSceneUrl({ baseUrl: libraryBaseUrl, dramaId }, sceneId)
  const [collab, setCollab] = useState<React.ComponentProps<typeof DesktopCollaboration>>()
  const [shareSlot, setShareSlot] = useState<HTMLSpanElement | null>(null)
  const [openAttempt, setOpenAttempt] = useState(0)

  useLayoutEffect(() => onLoadingChange?.(!ready && !error), [error, onLoadingChange, ready])

  useEffect(() => observeStageTimelineTheme(frame.current!), [])

  useEffect(() => {
    const container = canvas.current!
    const projectId = `stage:${sceneId}`
    const sceneHash = location.hash
    const listHash = returnHash ?? `#/dramas/${encodeURIComponent(dramaId)}/stage`
    let editor: WorkbenchHandle | undefined
    let client: SharedClient | undefined
    let revisionAtSave = 0
    let viewer = false
    let reopening = false
    let collaborationBusy = false
    let cover: ReturnType<typeof createSceneCover>
    let mounted: ReturnType<typeof mountStageStudio> | undefined
    let sceneName: string | undefined
    let active = true
    let closeFailed = false
    let opened = false
    let loaded = false
    let closeInFlight: Promise<void> | undefined
    let stopGuard = () => {}
    let stopCover: (() => void) | undefined
    let stopViewPersistence: (() => void) | undefined
    let saveQueue = Promise.resolve()
    const library = createHttpLibrarySource({ baseUrl: libraryBaseUrl, dramaId })
    const renderer = createIsolatedStageRenderer({ projectId, dramaId, libraryBaseUrl })
    const takeover = createCameraAgentTakeover(
      async (locked) => {
        if (locked && (!active || !editor)) throw new CameraAgentError('EDITOR_UNAVAILABLE')
        if (active && !client && !viewer) await editor?.setReadOnly(locked)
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

    const report = (cause: unknown) => {
      if (active) toast.error(errorText(cause, i18n.t.bind(i18n)))
    }

    const saveExport: WorkbenchSaveExport = (output) => {
      if (!active || closeInFlight) return
      return onSaveExport(output)
    }

    async function detachScene() {
      if (!loaded) return
      await ipc.sceneClosed({ projectId })
      opened = false
      loaded = false
    }

    const saveScene = (scene: CameraSave) => {
      const saved = saveQueue.then(async () => {
        if (active) setStatus('saving')
        try {
          const revision = await ipc.saveScene(scene)
          revisionAtSave = revision
          cover.saved(scene.state, revision)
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
    setCollab(undefined)
    setAgentEditing(false)
    setError(undefined)
    setStatus('saved')

    const opening = (async () => {
      const snapshot = await ipc.loadScene({ projectId, dramaId })
      const { initialState, name } = snapshot
      cover = createSceneCover({ sceneId, dramaId, libraryBaseUrl, container, editor: () => editor }, snapshot)
      loaded = true
      revisionAtSave = snapshot.revision
      viewer = snapshot.canEdit === false || (!!snapshot.collaboration && snapshot.protocol !== 4)
      if (active && snapshot.protocol === 4) client = await joinStageProtocol(sceneUrl)
      if (!active) {
        await client?.close()
        await detachScene()
        return
      }
      mounted = mountStageStudio(container, {
        project: projectId,
        modeling: stageModeling,
        state: viewer || client ? { initialState } : { initialState, throttleMs: 0, onStateChange: (state) => saveScene({ projectId, state }) },
        sync: false,
        onSaveExport: saveExport,
        objectContextMenu: (object) => canvasOrigin ? [] : stageObjectMenuItems(dramaId, sceneId, i18n.t('stage.editor.referenceInChat'), object),
        assets: { baseUrl: CAMERA_CATALOG_URL, includeBuiltinPoses: false },
        storage: library,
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
      }, () => { void close().catch(() => {}) }, viewer ? null : (
        <>
          {!client && <span className="contents" ref={setShareSlot} />}
          <StageCoverActions cover={cover} />
        </>
      ), client)
      if (!viewer) registerModelPicker((props) => (
        <DreamLoomModelPicker {...props} onImportFiles={(files) => importModels(files, () => {
          if (!active || !opened || closeInFlight) throw new CameraAgentError('EDITOR_UNAVAILABLE')
          if (takeover.locked()) throw new UiError(client ? 'stage.editor.share.agentCollaborating' : 'stage.editor.agentEditing')
        }, mounted?.connection())} />
      ))
      editor = await mounted.open()
      if (viewer && !client) await editor.setReadOnly(true)
      if (active && (!viewer || client)) {
        const connection = mounted.connection()
        if (connection) stopCover = bindSharedCover(connection, cover)
        setCollab({
          sceneUrl, studio: editor, ...(connection && { connection }), revision: () => revisionAtSave,
          disabled: false,
          onBlockedChange: (blocked) => { collaborationBusy = blocked },
          onReload: () => {
            reopening = true
            void close().then(() => {
              if (active) setOpenAttempt((value) => value + 1)
            }, () => { reopening = false })
          },
        })
      }
      stopViewPersistence = attachStageViewPersistence({ projectId, container: canvas.current! })
      if (!viewer && !client && initialState && !snapshot.coverVersion) cover.saved(initialState, snapshot.revision)
      sceneName = name
      opened = true
      const { revision } = await editor.api.scene.getSnapshot()
      await ipc.editorMounted({ projectId, revision: client?.view().snapshot?.revision ?? revision })
      if (active && destination) await ipc.sceneReady({ projectId, destination })
      if (active) setReady(true)
    })().catch(async (cause: unknown) => {
      mounted?.unmount()
      await client?.close().catch(report)
      await detachScene().catch(report)
      if (active) {
        stopGuard()
        setError(errorText(cause, i18n.t.bind(i18n)))
      }
    })

    function close(dispose = false): Promise<void> {
      closeInFlight ??= (async () => {
        if (dispose) agent.cancel()
        await opening
        let prepared = false
        try {
          if (opened) {
            const view = mounted?.connection()?.view()
            if (!dispose && !reopening && (collaborationBusy || view?.draft || view?.editing || view?.pending || view?.lease)) {
              throw new UiError('stage.editor.share.finish')
            }
            await finishExport()
            await ipc.prepareSceneClose({ projectId })
            prepared = true
            await agent.drain()
            if (dispose) await takeover.release()
            stopViewPersistence?.()
            stopViewPersistence = undefined
            await editor?.closeScene()
            stopCover?.()
            await detachScene()
            if (active) {
              setReady(false)
              stopGuard()
              if (!reopening && location.hash === sceneHash) location.hash = listHash
            }
          }
          if (dispose || !opened) mounted?.unmount()
          closeFailed = false
        } catch (cause) {
          if (!active) {
            await detachScene().catch(report)
            mounted?.unmount()
          } else if (prepared && opened) {
            await ipc.cancelSceneClose({ projectId }).catch(report)
          }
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

    const onLocale = (locale: string) => { if (editor) setWorkbenchLocale(studioLocale(locale)) }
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
          await renderCameraExport(editor, command).then(saveExport).catch((cause) => { report(cause); throw cause })
          break
      }
    }
    const unsubscribe = ipc.onCommand(onCommand)
    const agent = listenForDesktopCameraAgent(ipc, async (request, signal) => {
      if (viewer || !active || !editor || !opened || sceneName === undefined) {
        throw new CameraAgentError('EDITOR_UNAVAILABLE')
      }
      const sceneEditor = editor
      const name = sceneName
      return takeover.run(request.turnId, signal, async (view) => {
        const result = await runCameraAgentCommand(sceneEditor, { dramaId, sceneId, name, ...(client && { shared: { client, sceneUrl } }) }, request, ipc.saveAgentExport, signal, view)
        if ('revision' in result && result.type !== 'inspect') await sceneEditor.flushState()
        return result
      }, request.view)
    }, (turnId) => { void takeover.release(turnId).catch(report) })

    return () => {
      active = false
      stopGuard()
      unsubscribe()
      agent.dispose()
      stopCover?.()
      stopViewPersistence?.()
      stopViewPersistence = undefined
      void takeover.release().catch(() => {})
      renderer.dispose()
      i18n.off('languageChanged', onLocale)
      unregisterModelPicker()
      void close(true).catch(() => {})
    }
  }, [sceneId, dramaId, sceneUrl, libraryBaseUrl, ipc, i18n, openAttempt, returnHash, destination, onSaveExport, finishExport])

  const collaboration = ready && collab && <DesktopCollaboration {...collab} disabled={agentEditing || status !== 'saved'} />
  const showAgentEditingNotice = agentEditing && !collab?.connection
  return (
    <main
      ref={frame}
      className="stage-editor relative isolate flex min-h-0 flex-1 flex-col overflow-hidden"
      data-theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
      data-stage-editor={sceneId}
      data-testid="stage-editor"
    >
      {shareSlot && !collab?.connection ? createPortal(collaboration, shareSlot) : collaboration}
      {(exportStatus || hasSaveIssue || showAgentEditingNotice) && (
        <div className="stage-editor-status">
          {exportStatus}
          {showAgentEditingNotice && <span role="status">{t('stage.editor.agentEditing')}</span>}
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
              {t(canvasOrigin ? 'canvas.back' : 'production.media.backToProduction')}
            </Button>
          )}
        </div>
      ) : null}
      <section ref={canvas} className="stage-editor-canvas min-h-0 flex-1" aria-label={t('stage.editor.canvasAria')} />
    </main>
  )
}
