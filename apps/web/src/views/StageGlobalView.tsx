import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Cube as Box, DownloadSimple as Download, Package, UploadSimple as Upload } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type { StageLibraryEntry, StageSceneSummary } from '@dreamloom/script-core'
import type { DramaSummary } from '../dramas/api.js'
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
import { useTranslation } from '@/i18n'
import type { TFunction } from 'i18next'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

type StageGlobalViewProps = {
  dramas: DramaSummary[]
  fetchFn?: typeof fetch
}

function apiOptions(dramaId: string, fetchFn?: typeof fetch): StageApiOptions {
  return {
    baseUrl: appConfig.apiBase.replace(/\/api\/?$/, ''),
    dramaId,
    ...(fetchFn ? { fetchFn } : {}),
  }
}

function errorMessage(error: unknown, t: TFunction): string {
  return error instanceof Error ? error.message : t('stage.operationFailed')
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

export function StageGlobalView({ dramas, fetchFn }: StageGlobalViewProps) {
  const { t } = useTranslation()
  const targetSelectId = useId()
  const modelSelectId = useId()
  const [tab, setTab] = useState<'scenes' | 'models'>('scenes')
  const [scenes, setScenes] = useState<StageSceneSummary[]>([])
  const [globalModels, setGlobalModels] = useState<StageLibraryEntry[]>([])
  const [globalModelsLoaded, setGlobalModelsLoaded] = useState(false)
  const [dramaModels, setDramaModels] = useState<{
    dramaId: string
    entries: StageLibraryEntry[]
  } | null>(null)
  const dramaModelsRequest = useRef(0)
  const [selectedDramaId, setSelectedDramaId] = useState(dramas[0]?.id ?? '')
  const [importTarget, setImportTarget] = useState<StageSceneSummary | null>(null)
  const [importDramaId, setImportDramaId] = useState(dramas[0]?.id ?? '')
  const [publishTarget, setPublishTarget] = useState<{
    entry: StageLibraryEntry
    dramaId: string
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [modelsLoading, setModelsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [modelsError, setModelsError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [operationError, setOperationError] = useState<string | null>(null)

  useEffect(() => {
    if (!dramas.some((drama) => drama.id === selectedDramaId)) {
      setSelectedDramaId(dramas[0]?.id ?? '')
    }
    if (!dramas.some((drama) => drama.id === importDramaId)) {
      setImportDramaId(dramas[0]?.id ?? '')
    }
  }, [importDramaId, selectedDramaId, dramas])

  const loadScenes = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      setScenes(await listStageScenes(apiOptions('global', fetchFn)))
    } catch (error) {
      setLoadError(errorMessage(error, t))
    } finally {
      setLoading(false)
    }
  }, [fetchFn, t])

  const loadGlobalModels = useCallback(async () => {
    setModelsLoading(true)
    setGlobalModelsLoaded(false)
    setModelsError(null)
    try {
      const source = createHttpLibrarySource(apiOptions('global', fetchFn))
      setGlobalModels(await source.listEntries('model'))
      setGlobalModelsLoaded(true)
    } catch (error) {
      setModelsError(errorMessage(error, t))
    } finally {
      setModelsLoading(false)
    }
  }, [fetchFn, t])

  const loadDramaModels = useCallback(async () => {
    const dramaId = selectedDramaId
    const requestId = ++dramaModelsRequest.current
    setDramaModels(null)
    if (!dramaId) return
    try {
      const source = createHttpLibrarySource(apiOptions(dramaId, fetchFn))
      const entries = await source.listEntries('model')
      if (requestId !== dramaModelsRequest.current) return
      setDramaModels({ dramaId, entries })
    } catch (error) {
      if (requestId === dramaModelsRequest.current) setModelsError(errorMessage(error, t))
    }
  }, [fetchFn, selectedDramaId, t])

  useEffect(() => {
    void loadScenes()
    void loadGlobalModels()
  }, [loadGlobalModels, loadScenes])

  useEffect(() => {
    void loadDramaModels()
    return () => {
      dramaModelsRequest.current += 1
    }
  }, [loadDramaModels])

  const importScene = async () => {
    if (!importTarget || !importDramaId || pending) return
    setPending(true)
    setOperationError(null)
    try {
      await importStageScene(apiOptions(importDramaId, fetchFn), importTarget.id)
      toast.success(t('stage.views.global.importSceneSuccess', { name: importTarget.name }))
      setImportTarget(null)
    } catch (error) {
      setOperationError(errorMessage(error, t))
    } finally {
      setPending(false)
    }
  }

  const importModel = async (entry: StageLibraryEntry) => {
    if (!selectedDramaId || pending) return
    const dramaId = selectedDramaId
    const requestId = dramaModelsRequest.current
    setPending(true)
    setModelsError(null)
    try {
      await importStageLibraryEntry(apiOptions(dramaId, fetchFn), entry.id)
      if (requestId === dramaModelsRequest.current) await loadDramaModels()
      toast.success(t('stage.views.global.importModelSuccess', { name: entry.name }))
    } catch (error) {
      setModelsError(errorMessage(error, t))
    } finally {
      setPending(false)
    }
  }

  const publishModel = async () => {
    if (!publishTarget || pending) return
    const { entry, dramaId } = publishTarget
    setPending(true)
    setOperationError(null)
    try {
      await publishStageLibraryEntry(apiOptions(dramaId, fetchFn), entry.id)
      await loadGlobalModels()
      toast.success(t('stage.views.global.publishModelSuccess', { name: entry.name }))
      setPublishTarget(null)
    } catch (error) {
      setOperationError(errorMessage(error, t))
    } finally {
      setPending(false)
    }
  }

  const changeModelDrama = (dramaId: string) => {
    if (dramaId === selectedDramaId) return
    dramaModelsRequest.current += 1
    setSelectedDramaId(dramaId)
    setDramaModels(null)
    setPublishTarget(null)
    setModelsError(null)
  }

  const dramaSelect = (value: string, onChange: (dramaId: string) => void, id: string, label: string) => (
    <div className="grid gap-2">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <Select value={value} onValueChange={(next) => onChange(next as string)}>
        <SelectTrigger id={id} aria-label={label} className="w-full">
          <SelectValue placeholder={t('stage.views.global.selectDramaPlaceholder')}>
            {dramas.find((drama) => drama.id === value)?.name ?? value}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {dramas.map((drama) => (
            <SelectItem key={drama.id} value={drama.id}>{drama.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )

  const dramaModelsCurrent = globalModelsLoaded && dramaModels?.dramaId === selectedDramaId
  const globalModelIds = new Set(globalModels.map((entry) => entry.id))
  const ownedDramaModels = dramaModelsCurrent && dramaModels
    ? dramaModels.entries.filter((entry) => !globalModelIds.has(entry.id))
    : []

  return (
    <div className="h-full overflow-auto">
      <div className="w-full px-6 py-8 sm:px-8 xl:px-12">
        <div className="mb-7">
          <p className="text-xs font-medium tracking-widest text-muted-foreground uppercase">DREAMLOOM STAGE</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">{t('stage.views.global.title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('stage.views.global.subtitle')}</p>
        </div>

        <Tabs value={tab} onValueChange={(value) => setTab(value as 'scenes' | 'models')}>
          <TabsList aria-label={t('stage.views.global.resourceTabs')}>
            <TabsTrigger value="scenes"><Box />{t('stage.views.global.scenesTab')}</TabsTrigger>
            <TabsTrigger value="models"><Package />{t('stage.views.global.modelsTab')}</TabsTrigger>
          </TabsList>

          <TabsContent value="scenes" className="pt-5">
            {loadError ? (
              <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-5">
                <p role="alert" className="text-sm text-destructive">{loadError}</p>
                <Button variant="outline" size="sm" className="mt-3" onClick={() => void loadScenes()}>{t('stage.views.global.retry')}</Button>
              </div>
            ) : loading ? (
              <div className="rounded-xl border bg-card p-5 text-sm text-muted-foreground" role="status">{t('stage.views.global.loadingScenes')}</div>
            ) : scenes.length === 0 ? (
              <EmptyCatalog title={t('stage.views.global.noGlobalScenesTitle')} description={t('stage.views.global.noGlobalScenesDesc')} />
            ) : (
              <div
                role="list"
                aria-label={t('stage.views.global.sceneListAria')}
                className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr))]"
              >
                {scenes.map((scene) => (
                  <article key={scene.id} role="listitem" className="min-w-0 rounded-xl border bg-card p-5 shadow-sm">
                    <div className="flex aspect-video items-center justify-center rounded-lg border bg-gradient-to-br from-muted to-background">
                      <Box className="size-9 text-muted-foreground" />
                    </div>
                    <h2 className="mt-4 truncate font-medium">{scene.name}</h2>
                    <p className="mt-1 text-xs text-muted-foreground">{t('stage.views.global.globalSnapshot', { revision: scene.revision })}</p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-4 w-full"
                      disabled={dramas.length === 0}
                      aria-label={t('stage.views.global.importSceneAria', { name: scene.name })}
                      onClick={() => {
                        setOperationError(null)
                        setImportDramaId(selectedDramaId)
                        setImportTarget(scene)
                      }}
                    ><Download data-icon="inline-start" />{t('stage.views.global.importToDrama')}</Button>
                  </article>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="models" className="grid gap-6 pt-5">
            <div className="max-w-xs">
              {dramaSelect(selectedDramaId, changeModelDrama, modelSelectId, t('stage.views.global.modelDramaLabel'))}
            </div>
            {modelsError && (
              <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4">
                <p role="alert" className="text-sm text-destructive">{modelsError}</p>
              </div>
            )}
            {modelsLoading ? (
              <div className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">{t('stage.views.global.loadingModels')}</div>
            ) : (
              <>
                <section aria-labelledby="global-models-heading">
                  <h2 id="global-models-heading" className="mb-3 text-sm font-semibold">{t('stage.views.global.globalModelsHeading')}</h2>
                  {globalModels.length === 0 ? (
                    <EmptyCatalog title={t('stage.views.global.noGlobalModelsTitle')} description={t('stage.views.global.noGlobalModelsDesc')} />
                  ) : (
                    <div
                      role="list"
                      aria-label={t('stage.views.global.modelListAria')}
                      className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr))]"
                    >
                      {globalModels.map((entry) => (
                        <article key={entry.id} role="listitem" className="min-w-0 rounded-xl border bg-card p-4">
                          <Package className="size-5 text-muted-foreground" />
                          <h3 className="mt-3 truncate font-medium">{entry.name}</h3>
                          <Button
                            variant="outline"
                            size="sm"
                            className="mt-4 w-full"
                            disabled={!selectedDramaId || pending}
                            aria-label={t('stage.views.global.importModelAria', { name: entry.name })}
                            onClick={() => void importModel(entry)}
                          ><Download data-icon="inline-start" />{t('stage.views.global.importAction')}</Button>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
                <section aria-labelledby="drama-models-heading">
                  <h2 id="drama-models-heading" className="mb-3 text-sm font-semibold">{t('stage.views.global.dramaModelsHeading')}</h2>
                  {!dramaModelsCurrent ? (
                    modelsError ? null : (
                      <div className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">{t('stage.views.global.loadingDramaModels')}</div>
                    )
                  ) : ownedDramaModels.length === 0 ? (
                    <EmptyCatalog title={t('stage.views.global.noDramaModelsTitle')} description={t('stage.views.global.noDramaModelsDesc')} />
                  ) : (
                    <div
                      role="list"
                      aria-label={t('stage.views.global.dramaModelListAria')}
                      className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr))]"
                    >
                      {ownedDramaModels.map((entry) => (
                        <article key={entry.id} role="listitem" className="min-w-0 rounded-xl border bg-card p-4">
                          <Package className="size-5 text-muted-foreground" />
                          <h3 className="mt-3 truncate font-medium">{entry.name}</h3>
                          <Button
                            variant="outline"
                            size="sm"
                            className="mt-4 w-full"
                            disabled={!selectedDramaId || pending}
                            aria-label={t('stage.views.global.publishModelAria', { name: entry.name })}
                            onClick={() => {
                              setOperationError(null)
                              setPublishTarget({ entry, dramaId: selectedDramaId })
                            }}
                          ><Upload data-icon="inline-start" />{t('stage.views.global.publishToGlobal')}</Button>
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
            <DialogTitle>{t('stage.views.global.importSceneTitle')}</DialogTitle>
            <DialogDescription>{t('stage.views.global.importSceneDesc', { name: importTarget?.name ?? '' })}</DialogDescription>
          </DialogHeader>
          <div className="py-2">
            {dramaSelect(importDramaId, setImportDramaId, targetSelectId, t('stage.views.global.targetDramaLabel'))}
          </div>
          {operationError && <p role="alert" className="text-sm text-destructive">{operationError}</p>}
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setImportTarget(null)}>{t('common.cancel')}</Button>
            <Button disabled={!importDramaId || pending} onClick={() => void importScene()}>
              {pending ? t('stage.views.global.importing') : t('stage.views.global.importConfirm')}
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
            <AlertDialogTitle>{t('stage.views.global.publishModelTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('stage.views.global.publishModelDesc')}</AlertDialogDescription>
          </AlertDialogHeader>
          {operationError && <p role="alert" className="text-sm text-destructive">{operationError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction disabled={pending} onClick={() => void publishModel()}>
              {pending ? t('stage.views.global.publishing') : t('stage.views.global.publishConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
