import { useEffect, useMemo, useRef, useState } from 'react'
import { CameraScene, resetCameraStudio, useCameraStudio } from '@dreamerbird/camera-studio'
import type { CameraStudioHandle } from '@dreamerbird/camera-studio'
import type { StageSceneDocument } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { appConfig } from '../config.js'
import { useAppRuntime } from '../runtime.js'
import { getStageScene } from '../stage/api.js'
import { createHttpLibrarySource } from '../stage/httpLibrarySource.js'
import { useCameraStudioSnapshot } from '../stage/useCameraStudioSnapshot.js'
import { useStageAutosave } from '../stage/useStageAutosave.js'
import type { StageSaveStatus } from '../stage/useStageAutosave.js'
import { ModelLibraryDialog } from '../stage/components/ModelLibraryDialog.js'
import { PrimitiveToolbar } from '../stage/components/PrimitiveToolbar.js'
import { SceneTreePanel } from '../stage/components/SceneTreePanel.js'
import { StageInspector } from '../stage/components/StageInspector.js'

const saveLabels: Record<StageSaveStatus, string> = {
  saved: '已保存',
  dirty: '有未保存的修改',
  saving: '保存中…',
  error: '保存失败',
  conflict: '场景已在其他位置修改',
}

const libraryBaseUrl = appConfig.apiBase.replace(/\/api\/?$/, '')
let sceneExit: Promise<void> = Promise.resolve()

function LoadedStageEditor({ scene }: { scene: StageSceneDocument }) {
  const autosave = useStageAutosave(scene)
  const studioRef = useRef<CameraStudioHandle | null>(null)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const storage = useMemo(() => createHttpLibrarySource({
    baseUrl: libraryBaseUrl,
    workspaceId: scene.workspaceId,
  }), [scene.workspaceId])
  const globalStorage = useMemo(() => createHttpLibrarySource({
    baseUrl: libraryBaseUrl,
    workspaceId: 'global',
  }), [])

  useEffect(() => {
    const flush = (): Promise<void> => {
      const studio = studioRef.current
      return studio ? studio.flushState().then(autosave.flush) : Promise.resolve()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') void flush().catch(() => {})
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      sceneExit = flush()
        .catch((error: unknown) => { console.error('3D 场景切换前保存失败', error) })
        .finally(() => resetCameraStudio())
      void sceneExit.catch(() => {})
    }
  }, [autosave.flush])

  const studio = useCameraStudio({
    project: `stage:${scene.id}`,
    state: {
      initialState: scene.state,
      onStateChange: autosave.onStateChange,
    },
    storage,
    sync: false,
    ui: {
      hideLeftStrip: true,
      panels: { outline: false, details: false },
    },
  })
  const snapshot = useCameraStudioSnapshot(studio.ready ? studio.api : undefined)
  studioRef.current = studio

  if (studio.error) throw studio.error
  return (
    <main
      className="stage-editor relative min-h-0 flex-1 overflow-hidden"
      data-stage-editor={scene.id}
      data-testid="stage-editor"
    >
      <div className="absolute top-2 right-2 z-30 flex items-center gap-2 rounded-md bg-background/90 px-3 py-1.5 text-xs shadow-sm">
        <span role="status" data-testid="stage-save-status" data-save-status={autosave.status}>{saveLabels[autosave.status]}</span>
        {autosave.status === 'error' && (
          <Button size="sm" variant="outline" onClick={() => void autosave.retry().catch(() => {})}>重试</Button>
        )}
        {autosave.status === 'conflict' && (
          <Button size="sm" variant="outline" onClick={() => location.reload()}>重新加载</Button>
        )}
        {(autosave.status === 'dirty' || autosave.status === 'saving') && (
          <Button size="sm" variant="outline" onClick={() => void autosave.flush().catch(() => {})}>立即保存</Button>
        )}
      </div>
      {studio.api ? (
        <>
          <div className="stage-editor-grid">
            <aside className="min-h-0 overflow-hidden border-r bg-background">
              <SceneTreePanel
                api={studio.api}
                objects={snapshot.objects}
                selectedObjectIds={snapshot.selectedObjectIds}
              />
            </aside>
            <section className="stage-editor-canvas" aria-label="3D 场景画布">
              <div className="absolute top-2 left-2 z-20">
                <PrimitiveToolbar api={studio.api} onOpenModelLibrary={() => setLibraryOpen(true)} />
              </div>
              {studio.ready ? <CameraScene {...studio.sceneProps} /> : <div className="p-6 text-muted-foreground">编辑器加载中…</div>}
            </section>
            <StageInspector api={studio.api} snapshot={snapshot} storage={storage} />
          </div>
          <ModelLibraryDialog
            open={libraryOpen}
            onOpenChange={setLibraryOpen}
            api={studio.api}
            assets={snapshot.assets}
            storage={storage}
            globalStorage={globalStorage}
            baseUrl={libraryBaseUrl}
            workspaceId={scene.workspaceId}
            onRefresh={snapshot.refresh}
          />
        </>
      ) : (
        <section className="stage-editor-canvas h-full" aria-label="3D 场景画布">
          {studio.ready ? <CameraScene {...studio.sceneProps} /> : <div className="p-6 text-muted-foreground">编辑器加载中…</div>}
        </section>
      )}
    </main>
  )
}

function SceneBootGate({ scene }: { scene: StageSceneDocument }) {
  const [ready, setReady] = useState(false)
  const [exitError, setExitError] = useState<unknown>(null)

  useEffect(() => {
    let active = true
    void sceneExit.then(
      () => { if (active) setReady(true) },
      (error: unknown) => { if (active) setExitError(error) },
    )
    return () => { active = false }
  }, [scene.id])

  if (exitError) throw exitError
  if (!ready) return <main className="p-6 text-muted-foreground">编辑器加载中…</main>
  return <LoadedStageEditor scene={scene} />
}

export function StageEditorView({ sceneId }: { sceneId: string }) {
  const { workspaceId } = useAppRuntime()
  const [scene, setScene] = useState<StageSceneDocument | null>(null)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    let disposed = false
    setScene(null)
    setError(null)
    void getStageScene({ baseUrl: appConfig.apiBase.replace(/\/api\/?$/, ''), workspaceId }, sceneId).then(
      (value) => { if (!disposed) setScene(value) },
      (cause: unknown) => { if (!disposed) setError(cause) },
    )
    return () => { disposed = true }
  }, [sceneId, workspaceId])

  if (error) {
    return (
      <main className="flex min-h-0 flex-1 items-center justify-center p-6">
        <div role="alert" className="text-center">
          <h1 className="text-xl font-semibold">3D 场景加载失败</h1>
          <p className="mt-2 text-sm text-muted-foreground">{error instanceof Error ? error.message : '请稍后重试'}</p>
          <Button className="mt-5" variant="outline" onClick={() => { location.hash = '#/stage' }}>返回全局场景库</Button>
        </div>
      </main>
    )
  }
  if (!scene) return <main className="p-6 text-muted-foreground">场景加载中…</main>
  return <SceneBootGate key={scene.id} scene={scene} />
}
