import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Box, Download, Package, Upload } from 'lucide-react'
import { toast } from 'sonner'
import type { StageLibraryEntry, StageSceneSummary } from '@dreamloom/script-core'
import type { WorkspaceSummary } from '../workspaces/api.js'
import { appConfig } from '../config.js'
import {
  importStageLibraryEntry,
  importStageScene,
  listStageScenes,
  publishStageLibraryEntry,
} from '../stage/api.js'
import type { StageApiOptions } from '../stage/api.js'
import { createHttpLibrarySource } from '../stage/httpLibrarySource.js'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

type StageGlobalViewProps = {
  workspaces: WorkspaceSummary[]
  fetchFn?: typeof fetch
}

function apiOptions(workspaceId: string, fetchFn?: typeof fetch): StageApiOptions {
  return {
    baseUrl: appConfig.apiBase.replace(/\/api\/?$/, ''),
    workspaceId,
    ...(fetchFn ? { fetchFn } : {}),
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败，请重试'
}

function EmptyCatalog({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-xl border border-dashed bg-card/50 px-5 py-12 text-center">
      <Package className="mx-auto size-7 text-muted-foreground" />
      <p className="mt-3 text-sm font-medium">{title}</p>
      <p className="mt-1 text-xs text-muted-foreground">{description}</p>
    </div>
  )
}

export function StageGlobalView({ workspaces, fetchFn }: StageGlobalViewProps) {
  const targetSelectId = useId()
  const modelSelectId = useId()
  const [tab, setTab] = useState<'scenes' | 'models'>('scenes')
  const [scenes, setScenes] = useState<StageSceneSummary[]>([])
  const [globalModels, setGlobalModels] = useState<StageLibraryEntry[]>([])
  const [globalModelsLoaded, setGlobalModelsLoaded] = useState(false)
  const [workspaceModels, setWorkspaceModels] = useState<{
    workspaceId: string
    entries: StageLibraryEntry[]
  } | null>(null)
  const workspaceModelsRequest = useRef(0)
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(workspaces[0]?.id ?? '')
  const [importTarget, setImportTarget] = useState<StageSceneSummary | null>(null)
  const [importWorkspaceId, setImportWorkspaceId] = useState(workspaces[0]?.id ?? '')
  const [publishTarget, setPublishTarget] = useState<{
    entry: StageLibraryEntry
    workspaceId: string
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [modelsLoading, setModelsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [modelsError, setModelsError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [operationError, setOperationError] = useState<string | null>(null)

  useEffect(() => {
    if (!workspaces.some((workspace) => workspace.id === selectedWorkspaceId)) {
      setSelectedWorkspaceId(workspaces[0]?.id ?? '')
    }
    if (!workspaces.some((workspace) => workspace.id === importWorkspaceId)) {
      setImportWorkspaceId(workspaces[0]?.id ?? '')
    }
  }, [importWorkspaceId, selectedWorkspaceId, workspaces])

  const loadScenes = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      setScenes(await listStageScenes(apiOptions('global', fetchFn)))
    } catch (error) {
      setLoadError(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [fetchFn])

  const loadGlobalModels = useCallback(async () => {
    setModelsLoading(true)
    setGlobalModelsLoaded(false)
    setModelsError(null)
    try {
      const source = createHttpLibrarySource(apiOptions('global', fetchFn))
      setGlobalModels(await source.listEntries('model'))
      setGlobalModelsLoaded(true)
    } catch (error) {
      setModelsError(errorMessage(error))
    } finally {
      setModelsLoading(false)
    }
  }, [fetchFn])

  const loadWorkspaceModels = useCallback(async () => {
    const workspaceId = selectedWorkspaceId
    const requestId = ++workspaceModelsRequest.current
    setWorkspaceModels(null)
    if (!workspaceId) return
    try {
      const source = createHttpLibrarySource(apiOptions(workspaceId, fetchFn))
      const entries = await source.listEntries('model')
      if (requestId !== workspaceModelsRequest.current) return
      setWorkspaceModels({ workspaceId, entries })
    } catch (error) {
      if (requestId === workspaceModelsRequest.current) setModelsError(errorMessage(error))
    }
  }, [fetchFn, selectedWorkspaceId])

  useEffect(() => {
    void loadScenes()
    void loadGlobalModels()
  }, [loadGlobalModels, loadScenes])

  useEffect(() => {
    void loadWorkspaceModels()
    return () => {
      workspaceModelsRequest.current += 1
    }
  }, [loadWorkspaceModels])

  const importScene = async () => {
    if (!importTarget || !importWorkspaceId || pending) return
    setPending(true)
    setOperationError(null)
    try {
      await importStageScene(apiOptions(importWorkspaceId, fetchFn), importTarget.id)
      toast.success(`已将「${importTarget.name}」导入所选工作区`)
      setImportTarget(null)
    } catch (error) {
      setOperationError(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  const importModel = async (entry: StageLibraryEntry) => {
    if (!selectedWorkspaceId || pending) return
    const workspaceId = selectedWorkspaceId
    const requestId = workspaceModelsRequest.current
    setPending(true)
    setModelsError(null)
    try {
      await importStageLibraryEntry(apiOptions(workspaceId, fetchFn), entry.id)
      if (requestId === workspaceModelsRequest.current) await loadWorkspaceModels()
      toast.success(`已导入模型「${entry.name}」`)
    } catch (error) {
      setModelsError(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  const publishModel = async () => {
    if (!publishTarget || pending) return
    const { entry, workspaceId } = publishTarget
    setPending(true)
    setOperationError(null)
    try {
      await publishStageLibraryEntry(apiOptions(workspaceId, fetchFn), entry.id)
      await loadGlobalModels()
      toast.success(`已将模型「${entry.name}」发布到全局`)
      setPublishTarget(null)
    } catch (error) {
      setOperationError(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  const changeModelWorkspace = (workspaceId: string) => {
    if (workspaceId === selectedWorkspaceId) return
    workspaceModelsRequest.current += 1
    setSelectedWorkspaceId(workspaceId)
    setWorkspaceModels(null)
    setPublishTarget(null)
    setModelsError(null)
  }

  const workspaceSelect = (value: string, onChange: (workspaceId: string) => void, id: string, label: string) => (
    <div className="grid gap-2">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <Select value={value} onValueChange={(next) => onChange(next as string)}>
        <SelectTrigger id={id} aria-label={label} className="w-full">
          <SelectValue placeholder="选择工作区">
            {workspaces.find((workspace) => workspace.id === value)?.name ?? value}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {workspaces.map((workspace) => (
            <SelectItem key={workspace.id} value={workspace.id}>{workspace.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )

  const workspaceModelsCurrent = globalModelsLoaded && workspaceModels?.workspaceId === selectedWorkspaceId
  const globalModelIds = new Set(globalModels.map((entry) => entry.id))
  const ownedWorkspaceModels = workspaceModelsCurrent && workspaceModels
    ? workspaceModels.entries.filter((entry) => !globalModelIds.has(entry.id))
    : []

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto w-full max-w-6xl px-6 py-8 sm:px-10">
        <div className="mb-7">
          <p className="text-xs font-medium tracking-widest text-muted-foreground uppercase">DREAMLOOM STAGE</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">全局 3D 场景库</h1>
          <p className="mt-1 text-sm text-muted-foreground">在作品之间复用已发布的场景与模型快照。</p>
        </div>

        <Tabs value={tab} onValueChange={(value) => setTab(value as 'scenes' | 'models')}>
          <TabsList aria-label="全局资源类型">
            <TabsTrigger value="scenes"><Box />场景</TabsTrigger>
            <TabsTrigger value="models"><Package />模型</TabsTrigger>
          </TabsList>

          <TabsContent value="scenes" className="pt-5">
            {loadError ? (
              <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-5">
                <p role="alert" className="text-sm text-destructive">{loadError}</p>
                <Button variant="outline" size="sm" className="mt-3" onClick={() => void loadScenes()}>重试</Button>
              </div>
            ) : loading ? (
              <div className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">正在加载全局场景…</div>
            ) : scenes.length === 0 ? (
              <EmptyCatalog title="还没有全局场景" description="从工作区场景列表发布第一个可复用场景。" />
            ) : (
              <div role="list" aria-label="全局场景列表" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {scenes.map((scene) => (
                  <article key={scene.id} role="listitem" className="rounded-xl border bg-card p-5 shadow-sm">
                    <div className="flex aspect-video items-center justify-center rounded-lg border bg-gradient-to-br from-muted to-background">
                      <Box className="size-9 text-muted-foreground" />
                    </div>
                    <h2 className="mt-4 truncate font-medium">{scene.name}</h2>
                    <p className="mt-1 text-xs text-muted-foreground">全局快照 · 修订 {scene.revision}</p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-4 w-full"
                      disabled={workspaces.length === 0}
                      aria-label={`导入场景 ${scene.name}`}
                      onClick={() => {
                        setOperationError(null)
                        setImportWorkspaceId(selectedWorkspaceId)
                        setImportTarget(scene)
                      }}
                    ><Download data-icon="inline-start" />导入到工作区</Button>
                  </article>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="models" className="grid gap-6 pt-5">
            <div className="max-w-xs">
              {workspaceSelect(selectedWorkspaceId, changeModelWorkspace, modelSelectId, '模型工作区')}
            </div>
            {modelsError && (
              <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4">
                <p role="alert" className="text-sm text-destructive">{modelsError}</p>
              </div>
            )}
            {modelsLoading ? (
              <div className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">正在加载模型…</div>
            ) : (
              <>
                <section aria-labelledby="global-models-heading">
                  <h2 id="global-models-heading" className="mb-3 text-sm font-semibold">全局模型</h2>
                  {globalModels.length === 0 ? (
                    <EmptyCatalog title="还没有全局模型" description="从工作区模型发布一个可复用模型。" />
                  ) : (
                    <div role="list" aria-label="全局模型列表" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {globalModels.map((entry) => (
                        <article key={entry.id} role="listitem" className="rounded-xl border bg-card p-4">
                          <Package className="size-5 text-muted-foreground" />
                          <h3 className="mt-3 truncate font-medium">{entry.name}</h3>
                          <Button
                            variant="outline"
                            size="sm"
                            className="mt-4 w-full"
                            disabled={!selectedWorkspaceId || pending}
                            aria-label={`导入模型 ${entry.name}`}
                            onClick={() => void importModel(entry)}
                          ><Download data-icon="inline-start" />导入</Button>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
                <section aria-labelledby="workspace-models-heading">
                  <h2 id="workspace-models-heading" className="mb-3 text-sm font-semibold">工作区模型</h2>
                  {!workspaceModelsCurrent ? (
                    modelsError ? null : (
                      <div className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">正在加载工作区模型…</div>
                    )
                  ) : ownedWorkspaceModels.length === 0 ? (
                    <EmptyCatalog title="当前工作区还没有模型" description="在场景编辑器中导入模型后，可在这里发布。" />
                  ) : (
                    <div role="list" aria-label="工作区模型列表" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {ownedWorkspaceModels.map((entry) => (
                        <article key={entry.id} role="listitem" className="rounded-xl border bg-card p-4">
                          <Package className="size-5 text-muted-foreground" />
                          <h3 className="mt-3 truncate font-medium">{entry.name}</h3>
                          <Button
                            variant="outline"
                            size="sm"
                            className="mt-4 w-full"
                            disabled={!selectedWorkspaceId || pending}
                            aria-label={`发布模型 ${entry.name}`}
                            onClick={() => {
                              setOperationError(null)
                              setPublishTarget({ entry, workspaceId: selectedWorkspaceId })
                            }}
                          ><Upload data-icon="inline-start" />发布到全局</Button>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </TabsContent>
        </Tabs>
      </div>

      <Dialog
        open={importTarget !== null}
        onOpenChange={(open) => { if (!open && !pending) setImportTarget(null) }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>导入场景到工作区</DialogTitle>
            <DialogDescription>为「{importTarget?.name}」创建一个独立的工作区副本。</DialogDescription>
          </DialogHeader>
          <div className="py-2">
            {workspaceSelect(importWorkspaceId, setImportWorkspaceId, targetSelectId, '目标工作区')}
          </div>
          {operationError && <p role="alert" className="text-sm text-destructive">{operationError}</p>}
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setImportTarget(null)}>取消</Button>
            <Button disabled={!importWorkspaceId || pending} onClick={() => void importScene()}>
              {pending ? '导入中…' : '导入'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={publishTarget !== null}
        onOpenChange={(open) => { if (!open && !pending) setPublishTarget(null) }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>发布模型到全局</AlertDialogTitle>
            <AlertDialogDescription>将「{publishTarget?.entry.name}」及其依赖发布为不可变全局快照。</AlertDialogDescription>
          </AlertDialogHeader>
          {operationError && <p role="alert" className="text-sm text-destructive">{operationError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>取消</AlertDialogCancel>
            <AlertDialogAction disabled={pending} onClick={() => void publishModel()}>
              {pending ? '发布中…' : '发布'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
