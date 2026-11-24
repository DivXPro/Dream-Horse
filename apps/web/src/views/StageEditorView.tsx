import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  CameraScene,
  disposeCameraStudio,
  registerModelPicker,
  resetCameraStudio,
  unregisterModelPicker,
  useCameraStudio,
} from '@dreamerbird/camera-studio'
import type { CameraStudioApi, CameraStudioHandle } from '@dreamerbird/camera-studio'
import { SceneRevisionConflictError } from '@dreamerbird/camera-studio/scene-sync'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n'
import { UiError } from '@/i18n/ui-error'
import { appConfig } from '../config.js'
import { useAppRuntime } from '../runtime.js'
import { stageSceneUrl } from '../stage/api.js'
import { createHttpLibrarySource } from '../stage/httpLibrarySource.js'
import { beginStageSceneExit, waitForStageSceneExit } from '../stage/sceneExit.js'
import { loadStageSceneSession, watchStageScene } from '../stage/sceneSync.js'
import type { StageSceneSession } from '../stage/sceneSync.js'
import { DreamLoomModelPicker } from '../stage/components/ModelPicker.js'

const libraryBaseUrl = appConfig.apiBase.replace(/\/api\/?$/, '')

async function importModels(api: CameraStudioApi, files: File[]): Promise<void> {
  const { jobId } = await api.assets.importModels({ files })
  for (;;) {
    const job = await api.jobs.get({ jobId })
    if (job.state === 'succeeded') return
    if (job.state === 'failed' || job.state === 'cancelled') {
      throw job.error ?? new UiError('stage.editor.modelImportIncomplete')
    }
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
}

type LoadedSceneProps = {
  sceneUrl: string
  session: StageSceneSession
  onReload(session: StageSceneSession): void
  onLoadingChange?: ((loading: boolean) => void) | undefined
}

function LoadedStageEditor(props: LoadedSceneProps) {
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null)

  return (
    <main
      ref={setPortalContainer}
      className="stage-editor relative min-h-0 flex-1 overflow-hidden"
      data-stage-editor={props.session.scene.id}
      data-testid="stage-editor"
    >
      {portalContainer && (
        <StageEditorContent {...props} portalContainer={portalContainer} />
      )}
    </main>
  )
}

function StageEditorContent({
  sceneUrl,
  session,
  onReload,
  portalContainer,
  onLoadingChange,
}: LoadedSceneProps & { portalContainer: HTMLElement }) {
  const { t } = useTranslation()
  const { scene, state } = session
  const [status, setStatus] = useState<'saved' | 'saving' | 'error' | 'conflict'>('saved')
  const [remoteRevision, setRemoteRevision] = useState(0)
  const remoteChanged = remoteRevision > session.revision()
  const studioRef = useRef<CameraStudioHandle | null>(null)
  const exiting = useRef(false)
  const storage = useMemo(() => createHttpLibrarySource({
    baseUrl: libraryBaseUrl,
    dramaId: scene.dramaId,
  }), [scene.dramaId])

  useEffect(() => {
    const flush = (): Promise<void> => studioRef.current?.flushState() ?? Promise.resolve()
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') void flush().catch(() => {})
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      void beginStageSceneExit(flush, async () => {
        exiting.current = true
        await disposeCameraStudio().catch(() => {})
        await resetCameraStudio()
      })
    }
  }, [])

  const studio = useCameraStudio({
    project: `stage:${scene.id}`,
    state: {
      ...state,
      onStateChange: async (content) => {
        if (exiting.current) return
        setStatus('saving')
        try {
          await state.onStateChange(content)
          setStatus('saved')
        } catch (error) {
          setStatus(error instanceof SceneRevisionConflictError ? 'conflict' : 'error')
          throw error
        }
      },
    },
    storage,
    onError: (error) => toast.error(error.message),
    sync: false,
    scene: { includeDemoModel: false },
    ui: {
      hideLeftStrip: true,
      panels: { outline: true, details: true },
      portalContainer,
      projectName: scene.name,
    },
  })

  useEffect(() => {
    if (!studio.ready) return
    let active = true
    let refreshing = false
    const hasEdits = () => studioRef.current?.hasTemporaryChanges() || state.hasUnsavedChanges()
    const stop = watchStageScene(sceneUrl, (revision, commitId) => {
      if (revision <= session.revision() || (commitId && session.ownsCommit(commitId))) return
      if (hasEdits()) {
        setRemoteRevision((current) => Math.max(current, revision))
        return
      }
      if (refreshing) return
      refreshing = true
      void loadStageSceneSession(sceneUrl).then((latest) => {
        if (!active || latest.revision() <= session.revision()) return
        if (hasEdits()) setRemoteRevision((current) => Math.max(current, latest.revision()))
        else onReload(latest)
      }).catch(() => {
        if (active) setRemoteRevision((current) => Math.max(current, revision))
      }).finally(() => { refreshing = false })
    })
    return () => {
      active = false
      stop()
    }
  }, [studio.ready, sceneUrl, session, state, onReload])

  useEffect(() => {
    registerModelPicker((props) => (
      <DreamLoomModelPicker
        {...props}
        onImportFiles={(files) => importModels(studio.api, files)}
      />
    ))
    return unregisterModelPicker
  }, [studio.api])

  studioRef.current = studio

  useLayoutEffect(() => onLoadingChange?.(!studio.ready), [onLoadingChange, studio.ready])

  if (studio.error) throw studio.error
  return (
    <>
      <div className="absolute top-2 right-2 z-30 flex items-center gap-2 rounded-md bg-background/90 px-3 py-1.5 text-xs shadow-sm">
        <span role="status" data-testid="stage-save-status" data-save-status={status}>{t(`stage.editor.saveStatus.${status}`)}</span>
        {remoteChanged && status !== 'conflict' && <span role="status">{t('stage.editor.remoteChanged')}</span>}
        {status === 'error' && (
          <Button size="sm" variant="outline" onClick={() => void studio.flushState().catch(() => {})}>{t('common.retry')}</Button>
        )}
        {(status === 'conflict' || remoteChanged) && (
          <Button size="sm" variant="outline" onClick={() => location.reload()}>{t('stage.editor.reload')}</Button>
        )}
      </div>
      <section className="stage-editor-canvas h-full" aria-label={t('stage.editor.canvasAria')}>
        {studio.ready && <CameraScene {...studio.sceneProps} />}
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

export function StageEditorView({ sceneId, onLoadingChange }: {
  sceneId: string
  onLoadingChange?: (loading: boolean) => void
}) {
  const { dramaId } = useAppRuntime()
  const sceneUrl = stageSceneUrl({ baseUrl: libraryBaseUrl, dramaId }, sceneId)
  return <StageSceneLoader key={sceneUrl} sceneUrl={sceneUrl} onLoadingChange={onLoadingChange} />
}

function StageSceneLoader({ sceneUrl, onLoadingChange }: {
  sceneUrl: string
  onLoadingChange?: ((loading: boolean) => void) | undefined
}) {
  const { t } = useTranslation()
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
          <Button className="mt-5" variant="outline" onClick={() => { location.hash = '#/stage' }}>{t('stage.editor.backToLibrary')}</Button>
        </div>
      </main>
    )
  }
  if (!session) return null
  return (
    <SceneBootGate
      key={session.scene.revision}
      sceneUrl={sceneUrl}
      session={session}
      onReload={setSession}
      onLoadingChange={onLoadingChange}
    />
  )
}
