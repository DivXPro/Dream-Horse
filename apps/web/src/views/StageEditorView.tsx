import { bindSharedCover } from '../stage/sharedCover.js'
import { stageModeling } from '../stage/modelingAccess.js'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTheme } from 'next-themes'
import { toast } from 'sonner'
import {
  WorkbenchViewport,
  disposeWorkbench,
  registerModelPicker,
  resetWorkbench,
  setWorkbenchLocale,
  unregisterModelPicker,
  useWorkbench,
} from '@dreamerbird/workbench'
import type { WorkbenchExport, WorkbenchHandle, WorkbenchSaveExport } from '@dreamerbird/workbench'
import type { ProductionRollId } from '@dreamloom/script-core'
import { SceneRevisionConflictError } from '@dreamerbird/workbench/scene-sync'
import { Button } from '@/components/ui/button'
import { getI18n, useTranslation } from '@/i18n'
import { errorText, UiError } from '@/i18n/ui-error'
import { buildHash, type StageProductionOrigin } from '../router.js'
import { addProductionMedia } from '../production/production-media.js'
import { addStageExport } from '../canvas/cards.js'
import { collectMedia } from '../media-library/api.js'
import { CollectMediaDialog } from '../media-library/CollectMediaDialog.js'
import { CAMERA_CATALOG_URL, studioLocale } from '../stage/desktopCamera.js'
import { importModels } from '../stage/importModels.js'
import { DesktopStageEditor } from './DesktopStageEditor.js'
import { appConfig } from '../config.js'
import { useAppRuntime } from '../runtime.js'
import { stageSceneUrl } from '../stage/api.js'
import { createHttpLibrarySource } from '../stage/httpLibrarySource.js'
import { beginStageSceneExit, waitForStageSceneExit } from '../stage/sceneExit.js'
import { loadStageSceneSession, watchStageScene } from '../stage/sceneSync.js'
import type { StageSceneSession } from '../stage/sceneSync.js'
import { observeStageTimelineTheme, stageTheme } from '../stage/theme.js'
import { attachStageViewPersistence } from '../stage/viewPersistence.js'
import { useStageObjectNames } from '../stage/stageObjectNames.js'
import { stageObjectMenuItems } from '../stage/stageChatReference.js'
import { DreamLoomModelPicker } from '../stage/components/ModelPicker.js'
import { openAgentPanel } from '../agent/prompt-request.js'
import { StageMediaExportDialog } from '../stage/components/StageMediaExportDialog.js'
import { RetargetAnimationDialog } from '../stage/components/RetargetAnimationDialog.js'
import { attachBrowserCameraEditor } from '../stage/browserCameraAgent.js'
import { guardDesktopStageNavigation } from '../stage/desktopNavigation.js'
import { createIsolatedStageRenderer } from '../stage/isolatedStageRenderer.js'
import { createSceneCover } from '../stage/sceneCover.js'
import { StageCoverActions } from '../stage/StageCoverActions.js'
import { useStageConnection, useStageProtocol } from '../stage/stageProtocol.js'
import type { SharedClient } from '@dreamerbird/workbench/collaboration'
import { useStageCollaboration } from '../stage/StageCollaboration.js'
import { useSharedAgentCollaborationActivity } from '../stage/agentCollaborationActivity.js'

const libraryBaseUrl = appConfig.apiBase.replace(/\/api\/?$/, '')

type LoadedSceneProps = {
  sceneUrl: string
  session: StageSceneSession
  onReload(session: StageSceneSession): void
} & EditorOutputProps

type EditorOutputProps = {
  returnHash?: string
  canvasOrigin?: boolean
  onSaveExport: WorkbenchSaveExport
  exportStatus?: ReactNode
  onLoadingChange?: ((loading: boolean) => void) | undefined
}

type PendingMediaExport = {
  output: WorkbenchExport
  resolve: () => void
  canvasAdded?: boolean
  assetId?: string
  saving?: Promise<void>
}

function LoadedStageEditor(props: LoadedSceneProps) {
  const { client, initialState, error } = useStageProtocol(props.sceneUrl, props.session)
  const { resolvedTheme } = useTheme()
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null)

  useEffect(() => {
    if (portalContainer) return observeStageTimelineTheme(portalContainer)
  }, [portalContainer])

  if (error) throw error
  return (
    <main
      ref={setPortalContainer}
      className="stage-editor relative isolate flex min-h-0 flex-1 flex-col overflow-hidden"
      data-theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
      data-stage-editor={props.session.scene.id}
      data-stage-protocol={props.session.protocol ?? 3}
      data-testid="stage-editor"
    >
      {portalContainer && (props.session.protocol !== 4 || client) && (
        <StageEditorContent {...props} portalContainer={portalContainer} client={client} initialState={initialState} />
      )}
    </main>
  )
}

function StageEditorContent({
  client,
  initialState,
  sceneUrl,
  session,
  onReload,
  portalContainer,
  returnHash,
  canvasOrigin,
  onSaveExport,
  exportStatus,
  onLoadingChange,
}: LoadedSceneProps & { portalContainer: HTMLElement; client: SharedClient | undefined; initialState: unknown }) {
  const { t, i18n } = useTranslation()
  const { scene, state } = session
  const readOnly = (!client && !!session.collaboration) || session.canEdit === false
  const sceneHash = location.hash
  const [status, setStatus] = useState<'saved' | 'saving' | 'error' | 'conflict'>('saved')
  const [agentEditing, setAgentEditing] = useState(false)
  const hasSaveIssue = status === 'error' || status === 'conflict'
  const agentStatusKey = session.protocol === 4 ? 'stage.editor.share.agentCollaborating' : 'stage.editor.agentEditing'
  const [remoteRevision, setRemoteRevision] = useState(0)
  const remoteChanged = remoteRevision > session.revision()
  const studioRef = useRef<WorkbenchHandle | null>(null)
  const cover = useMemo(() => createSceneCover({
    sceneId: scene.id, dramaId: scene.dramaId, libraryBaseUrl, container: portalContainer,
    editor: () => studioRef.current,
  }, scene), [scene, portalContainer])
  const agentLock = useRef(false)
  const exiting = useRef(false)
  const lifecycle = useRef(0)
  const storage = useMemo(() => createHttpLibrarySource({
    baseUrl: libraryBaseUrl,
    dramaId: scene.dramaId,
  }), [scene.dramaId])

  useEffect(() => {
    const generation = ++lifecycle.current
    const flush = (): Promise<void> => studioRef.current?.flushState() ?? Promise.resolve()
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') void flush().catch(() => {})
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      void beginStageSceneExit(flush, async () => {
        if (generation !== lifecycle.current) return
        exiting.current = true
        session.dispose?.()
        await disposeWorkbench().catch(() => {})
        await resetWorkbench()
      })
    }
  }, [session])

  const studio = useWorkbench({
    project: `stage:${scene.id}`,
    modeling: stageModeling,
    state: client ? { initialState } : readOnly ? { initialState: scene.state } : {
      ...state,
      onStateChange: async (content) => {
        if (exiting.current) return
        setStatus('saving')
        try {
          await state.onStateChange(content)
          if (studioRef.current?.api) cover.saved(content, session.revision())
          setStatus('saved')
        } catch (error) {
          setStatus(error instanceof SceneRevisionConflictError ? 'conflict' : 'error')
          throw error
        }
      },
    },
    storage,
    assets: { baseUrl: CAMERA_CATALOG_URL, includeBuiltinPoses: false },
    onSaveExport,
    objectContextMenu: (object) => readOnly || canvasOrigin ? [] : stageObjectMenuItems(scene.dramaId, scene.id, i18n.t('stage.editor.referenceInChat'), object),
    onSceneClosed: () => {
      if (location.hash === sceneHash) {
        location.hash = returnHash ?? buildHash({ name: 'stageDrama', dramaId: scene.dramaId })
      }
    },
    onError: (error) => toast.error(error.message),
    sync: false,
    scene: { includeDemoModel: false },
    ui: {
      hideLeftStrip: true,
      panels: { outline: true, details: true },
      portalContainer,
      projectName: scene.name,
      locale: studioLocale(i18n.resolvedLanguage ?? i18n.language),
      theme: stageTheme,
    },
  })

  const connection = useStageConnection(studio, client, storage)
  useEffect(() => connection ? bindSharedCover(connection, cover) : undefined, [connection, cover])
  const ready = studio.ready && (!client || !!connection)
  const agentActivity = useSharedAgentCollaborationActivity(connection)
  studioRef.current = studio
  const { bar, toggleButton, blocked, switching } = useStageCollaboration({
    sceneUrl, session, studio: studioRef, ready, onReload, ...(connection && { connection }),
    disabled: status !== 'saved' || remoteChanged || agentEditing,
  })
  const locked = readOnly || switching || (!!client && !connection)
  useStageObjectNames(studio.ready && !client && !locked ? studio.sceneProps.project : undefined)

  useEffect(() => {
    if (!studio.ready || session.collaboration || switching) return
    let active = true
    let refreshing = false
    const hasEdits = () => studioRef.current?.hasTemporaryChanges() || state.hasUnsavedChanges()
    const stop = watchStageScene(sceneUrl, (revision, commitId) => {
      if (revision <= session.revision() || (commitId && session.ownsCommit(commitId))) return
      if (hasEdits() || agentLock.current) {
        setRemoteRevision((current) => Math.max(current, revision))
        return
      }
      if (refreshing) return
      refreshing = true
      void loadStageSceneSession(sceneUrl).then((latest) => {
        if (!active || latest.revision() <= session.revision()) return
        if (hasEdits() || agentLock.current) setRemoteRevision((current) => Math.max(current, latest.revision()))
        else onReload(latest)
      }).catch(() => {
        if (active) setRemoteRevision((current) => Math.max(current, revision))
      }).finally(() => { refreshing = false })
    })
    return () => {
      active = false
      stop()
    }
  }, [studio.ready, sceneUrl, session, state, onReload, switching])

  useEffect(() => {
    if (locked) return
    registerModelPicker((props) => (
      <DreamLoomModelPicker
        {...props}
        onImportFiles={(files) => importModels(files, () => {
          if (agentLock.current) throw new UiError(agentStatusKey)
          if (!studioRef.current?.ready || exiting.current) throw new UiError('stage.operationFailed')
        }, connection)}
      />
    ))
    return unregisterModelPicker
  }, [studio.api, locked, connection])

  const locale = studioLocale(i18n.resolvedLanguage ?? i18n.language)
  useEffect(() => {
    if (studio.ready) setWorkbenchLocale(locale)
  }, [studio.ready, locale])

  useEffect(() => {
    if (!studio.ready) return
    return attachStageViewPersistence({ projectId: `stage:${scene.id}`, container: portalContainer })
  }, [portalContainer, scene.id, studio.ready])

  useEffect(() => {
    if (client || locked || !studio.ready || !studio.api || !scene.state || scene.coverVersion) return
    let active = true
    void studio.api.ready.then(() => {
      if (active && session.revision() === scene.revision) cover.saved(scene.state, scene.revision)
    }).catch(() => {})
    return () => { active = false }
  }, [cover, scene, session, studio.ready, studio.api, locked, client])

  useEffect(() => {
    if (locked || window.dreamloomCamera || !studio.ready) return
    let mounted = true
    let stopGuard: (() => void) | undefined
    let detach: (() => void) | undefined
    const renderer = createIsolatedStageRenderer({ projectId: `stage:${scene.id}`, dramaId: scene.dramaId, libraryBaseUrl })
    void studio.api?.ready.then(() => {
      if (!mounted) return
      detach = attachBrowserCameraEditor(
        { dramaId: scene.dramaId, sceneId: scene.id, name: scene.name, ...(client && { shared: { client, sceneUrl } }) }, () => studioRef.current!,
        (locked) => {
          if (!mounted) return
          agentLock.current = locked
          setAgentEditing(locked)
          stopGuard?.()
          if (locked) {
            stopGuard = guardDesktopStageNavigation(async () => {
              toast.info(i18n.t(agentStatusKey))
              throw new Error('Camera Studio is in use')
            })
          }
        },
        {
          async sampleObjects(timeSeconds, signal) {
            const editor = studioRef.current!
            await editor.flushState()
            return renderer.sampleObjects(editor.getCommittedSceneState(), timeSeconds, signal)
          },
          async preview(camera, timesMs, signal) {
            const editor = studioRef.current!
            await editor.flushState()
            return renderer.preview(editor.getCommittedSceneState(), camera, timesMs, signal)
          },
        },
        renderer.dispose,
      )
    }).catch(() => {})
    return () => {
      mounted = false
      stopGuard?.()
      detach?.()
      renderer.dispose()
    }
  }, [studio.ready, studio.api, scene.dramaId, scene.id, scene.name, i18n, locked, client, sceneUrl])

  useLayoutEffect(() => onLoadingChange?.(!ready), [onLoadingChange, ready])

  const showAgentEditingNotice = agentEditing && session.protocol !== 4
  if (studio.error) throw studio.error
  return (
    <>
      {(exportStatus || hasSaveIssue || remoteChanged || showAgentEditingNotice) && (
        <div className="stage-editor-status">
          {exportStatus}
          {showAgentEditingNotice && <span role="status">{t(agentStatusKey)}</span>}
          {hasSaveIssue && (
            <span role="status" data-testid="stage-save-status" data-save-status={status}>{t(`stage.editor.saveStatus.${status}`)}</span>
          )}
          {remoteChanged && status !== 'conflict' && <span role="status">{t('stage.editor.remoteChanged')}</span>}
          {status === 'error' && (
            <Button size="sm" variant="outline" onClick={() => void studio.flushState().catch(() => {})}>{t('common.retry')}</Button>
          )}
          {(status === 'conflict' || remoteChanged) && (
            <Button size="sm" variant="outline" disabled={agentEditing} onClick={() => location.reload()}>{t('stage.editor.reload')}</Button>
          )}
        </div>
      )}
      {bar}
      <section className="stage-editor-canvas flex-1" aria-label={t('stage.editor.canvasAria')}>
        {ready && studio.ready && <WorkbenchViewport {...studio.sceneProps}
          {...(connection && { collaboration: connection, agentActivity })}
          headerActions={<>
            {toggleButton}
            {!locked && !agentEditing && <StageCoverActions cover={cover} />}
            {!locked && <RetargetAnimationDialog disabled={agentEditing} />}
          </>}
          {...(studio.sceneProps.onCloseScene && {
          onCloseScene: () => {
            if (agentLock.current) toast.info(t(agentStatusKey))
            else if (blocked) toast.info(t('stage.editor.share.finish'))
            else studio.sceneProps.onCloseScene?.()
          },
        })} />}
      </section>
    </>
  )
}

function SceneBootGate(props: LoadedSceneProps) {
  const { onLoadingChange } = props
  const [ready, setReady] = useState(false)

  useLayoutEffect(() => {
    if (!ready) onLoadingChange?.(true)
  }, [onLoadingChange, ready])

  useEffect(() => {
    let active = true
    void waitForStageSceneExit().then(() => {
      if (active) setReady(true)
    })
    return () => { active = false }
  }, [])

  if (!ready) return null
  return <LoadedStageEditor {...props} />
}

export function StageEditorView({ sceneId, productionOrigin, canvasOrigin, onLoadingChange }: {
  sceneId: string
  canvasOrigin?: boolean
  productionOrigin?: StageProductionOrigin
  onLoadingChange?: (loading: boolean) => void
}) {
  const { t } = useTranslation()
  const { dramaId, session, assetStore, persistence } = useAppRuntime()
  const [savingTarget, setSavingTarget] = useState<'canvas' | 'library' | null>(null)
  const [exportChoice, setExportChoice] = useState<{ media: PendingMediaExport; step: 'destination' | 'library' } | null>(null)
  const pendingExport = useRef<PendingMediaExport | null>(null)
  const active = useRef(false)
  const { episodeId, sceneId: scriptSceneId, rollId } = productionOrigin ?? {}
  const destination = useMemo(() => episodeId && scriptSceneId && rollId
    ? { sceneId, episodeId, scriptSceneId, rollId }
    : undefined, [sceneId, episodeId, scriptSceneId, rollId])

  useLayoutEffect(() => {
    active.current = true
    return () => {
      active.current = false
      pendingExport.current?.resolve()
      pendingExport.current = null
    }
  }, [])

  const uploadMedia = useCallback(async (media: PendingMediaExport) => {
    const { blob, kind } = media.output
    media.assetId ??= (await assetStore.upload(blob, kind === 'image' ? 'production_image' : 'production_video')).assetId
    return media.assetId
  }, [assetStore])

  const saveToCanvas = useCallback(async (media: PendingMediaExport) => {
    if (!media.canvasAdded && canvasOrigin) {
      addStageExport(session, sceneId, media.output.kind, media.output.fileName, await uploadMedia(media))
      media.canvasAdded = true
    } else if (!media.canvasAdded) {
      await addProductionMedia({ session, assetStore }, rollId as ProductionRollId, media.output, {
        sourceStageId: sceneId,
        uploadAsset: () => uploadMedia(media),
        acceptsRoll: (roll) => roll.episodeId === episodeId && roll.sceneId === scriptSceneId &&
          roll.stageNodes?.some((node) => node.id === sceneId) === true,
      })
      media.canvasAdded = true
    }
    await persistence.flush()
    if (persistence.getStatus().state === 'error') throw new UiError(canvasOrigin ? 'canvas.saveFailed' : 'production.media.saveFailed')
    toast.success(getI18n().t(canvasOrigin ? 'canvas.exported' : 'production.media.exportAdded'))
  }, [assetStore, canvasOrigin, episodeId, persistence, rollId, sceneId, scriptSceneId, session, uploadMedia])

  const saveToLibrary = useCallback(async (media: PendingMediaExport, directoryIds: string[]) => {
    const assetId = await uploadMedia(media)
    await collectMedia(dramaId, {
      title: media.output.fileName.trim().slice(0, 160),
      members: [{ assetId }],
      ...(directoryIds.length ? { directoryIds } : {}),
    })
  }, [dramaId, uploadMedia])

  const closeExport = useCallback((media: PendingMediaExport) => {
    if (pendingExport.current !== media) return
    pendingExport.current = null
    setExportChoice(null)
    media.resolve()
  }, [])

  const finishExport = useCallback(async () => {
    const media = pendingExport.current
    if (!media) return
    if (media.saving) await media.saving
    closeExport(media)
  }, [closeExport])

  const saveMediaExport = useCallback(async (media: PendingMediaExport, target: 'canvas' | 'library', directoryIds: string[] = []) => {
    if (pendingExport.current !== media) return
    setSavingTarget(target)
    media.saving = target === 'canvas' ? saveToCanvas(media) : saveToLibrary(media, directoryIds)
    try {
      await media.saving
    } catch (error) {
      throw new Error(errorText(error, getI18n().t))
    } finally {
      delete media.saving
      setSavingTarget(null)
    }
  }, [saveToCanvas, saveToLibrary])

  const onSaveExport = useCallback(async (output: WorkbenchExport) => {
    if (!active.current) return
    if (pendingExport.current) throw new Error(getI18n().t('production.media.exportPending'))
    await new Promise<void>((resolve) => {
      const media = { output, resolve }
      pendingExport.current = media
      setExportChoice({ media, step: 'destination' })
    })
  }, [])

  async function saveLocal({ blob, kind, fileName, mimeType }: WorkbenchExport) {
    if (window.dreamloomCamera) {
      await window.dreamloomCamera.saveExport({
        projectId: `stage:${sceneId}`, kind, fileName, mimeType, data: await blob.arrayBuffer(),
      })
      return
    }
    const link = document.createElement('a')
    link.download = fileName
    link.href = URL.createObjectURL(blob)
    try {
      link.click()
    } finally {
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
    }
  }

  const returnHash = productionOrigin
    ? buildHash({ name: 'production', dramaId, ...productionOrigin })
    : canvasOrigin ? buildHash({ name: 'canvas', canvasId: dramaId }) : undefined
  const exportStatus = savingTarget ? (
    <span role="status" className="text-muted-foreground">
      {t(savingTarget === 'canvas' && !canvasOrigin ? 'production.media.savingExport' : 'production.media.savingMedia')}
    </span>
  ) : null

  const sceneUrl = stageSceneUrl({ baseUrl: libraryBaseUrl, dramaId }, sceneId)
  const output = {
    onLoadingChange,
    onSaveExport,
    exportStatus,
    canvasOrigin: !!canvasOrigin,
    ...(returnHash ? { returnHash } : {}),
  }
  return (
    <>
      {window.dreamloomCamera ? (
        <DesktopStageEditor
          key={sceneId}
          sceneId={sceneId}
          dramaId={dramaId}
          libraryBaseUrl={libraryBaseUrl}
          ipc={window.dreamloomCamera}
          {...output}
          finishExport={finishExport}
          {...(destination ? { destination } : {})}
        />
      ) : <StageSceneLoader key={sceneUrl} sceneUrl={sceneUrl} {...output} />}
      {exportChoice?.step === 'destination' && (
        <StageMediaExportDialog
          kind={exportChoice.media.output.kind}
          canvasAdded={() => exportChoice.media.canvasAdded === true}
          canvasOrigin={!!canvasOrigin}
          onSaveToCanvas={destination || canvasOrigin ? () => saveMediaExport(exportChoice.media, 'canvas') : undefined}
          onSaveLocal={() => saveLocal(exportChoice.media.output)}
          onAddToChat={() => {
            const { blob, fileName, mimeType } = exportChoice.media.output
            openAgentPanel(new File([blob], fileName, { type: mimeType }))
          }}
          onChooseLibrary={() => setExportChoice({ media: exportChoice.media, step: 'library' })}
          onClose={() => closeExport(exportChoice.media)}
        />
      )}
      {exportChoice?.step === 'library' && (
        <CollectMediaDialog
          mediaExport={{
            save: (directoryIds) => saveMediaExport(exportChoice.media, 'library', directoryIds),
          }}
          onClose={(reason) => {
            if (reason === 'dismissed') {
              setExportChoice({ media: exportChoice.media, step: 'destination' })
            } else {
              closeExport(exportChoice.media)
            }
          }}
        />
      )}
    </>
  )
}

function StageSceneLoader({ sceneUrl, ...output }: EditorOutputProps & { sceneUrl: string }) {
  const { t } = useTranslation()
  const { onLoadingChange, returnHash } = output
  const [session, setSession] = useState<StageSceneSession | null>(null)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    let disposed = false
    void waitForStageSceneExit().then(() => disposed ? null : loadStageSceneSession(sceneUrl)).then(
      (value) => { if (!disposed) setSession(value) },
      (cause: unknown) => { if (!disposed) setError(cause) },
    )
    return () => { disposed = true }
  }, [sceneUrl])

  useLayoutEffect(() => {
    if (!session || error) onLoadingChange?.(!error)
  }, [error, onLoadingChange, session])

  if (error) {
    return (
      <main className="flex min-h-0 flex-1 items-center justify-center p-6">
        <div role="alert" className="text-center">
          <h1 className="text-xl font-semibold">{t('stage.editor.loadFailed')}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{error instanceof Error ? error.message : t('stage.editor.loadFallback')}</p>
          <Button className="mt-5" variant="outline" onClick={() => { location.hash = returnHash ?? '#/stage' }}>
            {t(output.canvasOrigin ? 'canvas.back' : returnHash ? 'production.media.backToProduction' : 'stage.editor.backToLibrary')}
          </Button>
        </div>
      </main>
    )
  }
  if (!session) return null
  return <SceneBootGate key={session.scene.revision} sceneUrl={sceneUrl} session={session} onReload={setSession} {...output} />
}
