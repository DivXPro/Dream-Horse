import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react'
import { ArrowLeft, FilmSlate, DownloadSimple as Download, Package, UploadSimple, MagnifyingGlass, Plugs, Globe, Folder, ArrowClockwise } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type { StageSceneSummary } from '@dreamloom/script-core'
import type { DramaSummary } from '../dramas/api.js'
import { buildHash } from '../router.js'
import { mannequinRig } from '../stage/builtinMannequins.js'
import { appConfig } from '../config.js'
import {
  importStageLibraryEntry,
  importStageScene,
  listStageScenes,
  publishStageLibraryEntry,
} from '../stage/api.js'
import type { StageApiOptions } from '../stage/api.js'
import { assetSource, formats, type AssetKind, type StudioAsset } from '../stage/studioAssets.js'
import { assetIcons, originOf, StudioAssetGrid } from '../stage/StudioAssetGrid.js'
import { StagePacksDialog } from '../stage/components/StagePacksDialog.js'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { StageSceneCard, sceneGridClass } from '../stage/StageSceneCard.js'
import { StageCatalogLoading } from '../stage/StageCatalogLoading.js'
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
  fromDramaId?: string | undefined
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
    <div className="catalog-card-grid min-w-0 grid-cols-1">
      <div className="rounded-2xl border border-dashed bg-muted/25 px-5 py-10 text-center">
        <Package className="mx-auto size-7 text-muted-foreground" />
        <p className="mt-3 text-sm font-medium">{title}</p>
        <p className="mt-1 text-xs text-muted-foreground">{description}</p>
      </div>
    </div>
  )
}

const StudioAssetPreview = lazy(() => import('../stage/StudioAssetPreview.js'))
const tabs = { scenes: FilmSlate, ...assetIcons }
const tabLabels = { scenes: 'scenesTab', model: 'modelsTab', pose: 'posesTab', animation: 'animationsTab' } as const

export function StageGlobalView({ dramas, fromDramaId, fetchFn }: StageGlobalViewProps) {
  const sourceDrama = dramas.find((drama) => drama.id === fromDramaId)
  const { t } = useTranslation()
  const targetSelectId = useId()
  const modelSelectId = useId()
  const [tab, setTab] = useState<keyof typeof tabs>('scenes')
  const [search, setSearch] = useState('')
  const [scenes, setScenes] = useState<StageSceneSummary[]>([])
  const [selectedDramaId, setSelectedDramaId] = useState(dramas[0]?.id ?? '')
  const [importTarget, setImportTarget] = useState<StageSceneSummary | null>(null)
  const [importDramaId, setImportDramaId] = useState(dramas[0]?.id ?? '')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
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

  useEffect(() => { void loadScenes() }, [loadScenes])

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

  const dramaSelect = (value: string, onChange: (dramaId: string) => void, id: string, label: string) => (
    <div className="grid gap-2">
      <label htmlFor={id} className={id === modelSelectId ? 'sr-only' : 'text-sm font-medium'}>{label}</label>
      <Select value={value} onValueChange={(next) => onChange(next as string)}>
        <SelectTrigger id={id} aria-label={label} className="w-full min-w-0">
          <SelectValue className="min-w-0 truncate" placeholder={t('stage.views.global.selectDramaPlaceholder')}>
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

  const query = search.trim().toLowerCase()
  const matches = scenes.filter(scene => scene.name.toLowerCase().includes(query))
  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-[108rem] px-5 py-7 sm:px-8 xl:px-12">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            {sourceDrama && (
              <a
                href={buildHash({ name: 'stageDrama', dramaId: sourceDrama.id })}
                className="mb-2 inline-flex max-w-full items-center gap-1.5 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ArrowLeft className="size-4 shrink-0" aria-hidden />
                <span className="truncate">{t('stage.views.global.backToProject', { name: sourceDrama.name })}</span>
              </a>
            )}
            <h1 className="text-2xl font-semibold tracking-tight">{t('stage.views.global.title')}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t('stage.views.global.subtitle')}</p>
          </div>
          <div className="relative w-full sm:w-64">
            <MagnifyingGlass aria-hidden className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
            <Input type="search" className="h-9 rounded-xl pl-9" placeholder={t('stage.views.global.search')}
              aria-label={t('stage.views.global.search')} value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        </header>
        <Tabs value={tab} onValueChange={value => { setTab(value as keyof typeof tabs); setSearch('') }}>
          <div className="overflow-x-auto border-b">
            <TabsList variant="line" className="group-data-horizontal/tabs:h-11 px-0" aria-label={t('stage.views.global.resourceTabs')}>
              {Object.entries(tabs).map(([key, Icon]) => (
                <TabsTrigger className="gap-2 px-3 sm:px-5" key={key} value={key}>
                  <Icon weight={tab === key ? 'fill' : 'regular'} />{t(`stage.views.global.${tabLabels[key as keyof typeof tabs]}`)}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <TabsContent value="scenes" className="pt-4">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 font-semibold">
                <Globe className="size-4 text-muted-foreground" />{t('stage.views.global.scenesTab')}
                {!loading && !loadError && <span className="text-xs font-normal text-muted-foreground">{matches.length}</span>}
              </h2>
              {selectedDramaId && <div className="flex max-w-full flex-wrap items-center gap-2">
                <div className="w-40 max-w-full">{dramaSelect(selectedDramaId, setSelectedDramaId, modelSelectId, t('stage.views.global.project'))}</div>
                <Button variant="outline" onClick={() => {
                  location.hash = buildHash({ name: 'stageDrama', dramaId: selectedDramaId })
                }}><FilmSlate />{t('stage.views.global.openStudio')}</Button>
              </div>}
            </div>
            {loadError ? (
              <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-5">
                <p role="alert" className="text-sm text-destructive">{loadError}</p>
                <Button variant="outline" size="sm" className="mt-3" onClick={() => void loadScenes()}>{t('stage.views.global.retry')}</Button>
              </div>
            ) : loading ? (
              <StageCatalogLoading
                variant="global-scene"
                label={t('stage.views.global.loadingScenes')}
                listLabel={t('stage.views.global.sceneListAria')}
              />
            ) : scenes.length === 0 ? (
              <EmptyCatalog title={t('stage.views.global.noGlobalScenesTitle')} description={t('stage.views.global.noGlobalScenesDesc')} />
            ) : !matches.length ? (
              <p role="status" className="py-14 text-center text-muted-foreground">{t('stage.views.global.noResults')}</p>
            ) : (
              <div
                role="list"
                aria-label={t('stage.views.global.sceneListAria')}
                className={sceneGridClass}
              >
                {matches.map((scene) => (
                  <StageSceneCard key={scene.id} scene={scene}>
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full"
                      disabled={dramas.length === 0}
                      aria-label={t('stage.views.global.importSceneAria', { name: scene.name })}
                      onClick={() => {
                        setOperationError(null)
                        setImportDramaId(selectedDramaId)
                        setImportTarget(scene)
                      }}
                    ><Download data-icon="inline-start" />{t('stage.views.global.importToDrama')}</Button>
                  </StageSceneCard>
                ))}
              </div>
            )}
          </TabsContent>

          {tab !== 'scenes' && <TabsContent key={tab} value={tab} className="min-w-0 pt-3">
            <AssetCatalog kind={tab} query={query} dramaId={selectedDramaId} fetchFn={fetchFn}
              dramaName={dramas.find(d => d.id === selectedDramaId)?.name ?? ''}
              selectProject={selectedDramaId && dramaSelect(selectedDramaId, setSelectedDramaId, modelSelectId,
                t(tab === 'model' ? 'stage.views.global.modelDramaLabel' : 'stage.views.global.targetDramaLabel'))}
              clearSearch={() => setSearch('')} />
          </TabsContent>}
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

    </div>
  )
}

function useAssets(kind: AssetKind, dramaId: string, fetchFn: typeof fetch | undefined) {
  const [epoch, setEpoch] = useState(0)
  const [result, setResult] = useState<{ id: string; entries?: StudioAsset[]; error?: unknown }>()
  useEffect(() => {
    if (!dramaId) return
    let current = true
    const source = assetSource(apiOptions(dramaId, fetchFn), dramaId !== 'global')
    void source.listEntries(kind).then(entries => {
      if (current) setResult({ id: dramaId, entries })
    }, error => {
      if (current) setResult({ id: dramaId, error })
    })
    return () => { current = false }
  }, [kind, dramaId, fetchFn, epoch])
  return {
    ...(result?.id === dramaId ? result : {}),
    reload: () => setEpoch(value => value + 1),
  }
}

const origins = ['all', 'plugin', 'file', 'created'] as const
function AssetCatalog({ kind, query, dramaId, dramaName, fetchFn, selectProject, clearSearch }: {
  kind: AssetKind
  query: string
  dramaId: string
  dramaName: string
  fetchFn: typeof fetch | undefined
  selectProject: React.ReactNode
  clearSearch: () => void
}) {
  const { t } = useTranslation()
  const global = useAssets(kind, 'global', fetchFn)
  const project = useAssets(kind, dramaId, fetchFn)
  const [origin, setOrigin] = useState<typeof origins[number]>('all')
  const [publish, setPublish] = useState<{ asset: StudioAsset; id: string }>()
  const [preview, setPreview] = useState<{ asset: StudioAsset; id: string }>()
  const [packs, setPacks] = useState(false)
  const [pending, setPending] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const model = kind === 'model'
  const globalIds = new Set(global.entries?.map(entry => entry.id))
  const filter = (entry: StudioAsset) => (origin === 'all' || originOf(entry) === origin)
    && [entry.name, entry.pack?.name, entry.pack?.category?.name].some(name => name?.toLowerCase().includes(query))
  const shared = global.entries?.filter(filter) ?? []
  const owned = project.entries?.filter(entry => !globalIds.has(entry.id) && filter(entry)) ?? []
  const options = apiOptions(dramaId, fetchFn)
  const reset = () => { setOrigin('all'); clearSearch() }
  const run = async (work: () => Promise<void>) => {
    if (pending) return
    setPending(true)
    try {
      await work()
    } catch (error) {
      toast.error(errorMessage(error, t))
    } finally {
      setPending(false)
    }
  }

  const upload = async (files: File[]) => {
    if (!files.length || !dramaId) return
    await run(async () => {
      const { importStudioAssets } = await import('../stage/importStudioAssets.js')
      try {
        const result = await importStudioAssets(files, kind, assetSource(options))
        if (result.count) {
          reset()
          toast.success(t('stage.views.global.imported', { count: result.count, name: dramaName }))
        }
        if (result.skipped.length || !result.count) toast.warning(t('stage.views.global.skipped'), {
          description: result.skipped.join(', '),
        })
      } finally {
        project.reload()
      }
    })
  }
  const section = (isGlobal: boolean) => {
    const entries = isGlobal ? shared : owned
    const data = isGlobal ? global : project
    const id = isGlobal ? 'global' : dramaId
    const Icon = isGlobal ? Globe : Folder
    const heading = model
      ? t(isGlobal ? 'stage.views.global.globalModelsHeading' : 'stage.views.global.dramaModelsHeading')
      : t(isGlobal ? 'stage.views.global.shared' : 'stage.views.global.project')
    const label = model
      ? t(isGlobal ? 'stage.views.global.modelListAria' : 'stage.views.global.dramaModelListAria') : heading
    if (!id || (!data.error && data.entries && !entries.length && (query || origin !== 'all'))) return null
    return <section aria-label={heading} className="min-w-0">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <Icon className="size-4 text-muted-foreground" />{heading}
        {data.entries && <span className="text-xs font-normal text-muted-foreground tabular-nums">{entries.length}</span>}
      </h2>
      {data.error ? <div role="alert" className="flex items-center gap-3 text-destructive">
        {errorMessage(data.error, t)}<Button variant="outline" onClick={data.reload}>{t('stage.views.global.retry')}</Button>
      </div> : !data.entries ? <StageCatalogLoading variant="model" listLabel={label}
        label={model ? t(isGlobal ? 'stage.views.global.loadingModels' : 'stage.views.global.loadingDramaModels') : t('common.loading')} />
        : !entries.length ? <EmptyCatalog
          title={model ? t(isGlobal ? 'stage.views.global.noGlobalModelsTitle' : 'stage.views.global.noDramaModelsTitle') : t('stage.views.global.empty')}
          description={t(isGlobal ? 'stage.views.global.sharedHint' : 'stage.views.global.projectHint')} />
        : <StudioAssetGrid key={id + origin + query} entries={entries} label={label} options={apiOptions(id, fetchFn)}
            disabled={pending || !dramaId} preview={asset => setPreview({ asset, id })}
            transfer={asset => {
              if (!isGlobal) return setPublish({ asset, id })
              void run(async () => {
                await importStageLibraryEntry(options, asset.id)
                project.reload()
                reset()
                toast.success(t('stage.views.global.importSceneSuccess', { name: asset.name }))
              })
            }} />}
    </section>
  }

  return <div className="grid min-w-0 gap-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap gap-1">
        {origins.map(key => <Button key={key} size="sm" variant={origin === key ? 'secondary' : 'ghost'}
          className="rounded-full px-3 text-muted-foreground aria-pressed:text-foreground" aria-pressed={origin === key}
          onClick={() => setOrigin(key)}>{t(`stage.views.global.${key}`)}</Button>)}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full">
        {selectProject && <div className="min-w-24 flex-1 sm:w-40 sm:flex-none">{selectProject}</div>}
        <Button variant="ghost" size="icon" aria-label={t('stage.stagePacks.refresh')} disabled={pending}
          onClick={() => { global.reload(); project.reload() }}><ArrowClockwise /></Button>
        <Button variant="outline" onClick={() => setPacks(true)}><Plugs />{t('stage.views.global.packs')}</Button>
        <input type="file" multiple hidden ref={file} accept={formats[kind]} onChange={e => {
          void upload(Array.from(e.target.files ?? []))
          e.target.value = ''
        }} />
        <Button variant="accent" disabled={!dramaId || pending} title={formats[kind]} onClick={() => file.current?.click()}>
          <UploadSimple />{t(pending ? 'common.loading' : 'stage.views.global.localImport')}
        </Button>
      </div>
    </div>
    {!dramaId && <p className="text-muted-foreground">{t('stage.views.global.needProject')}</p>}
    {section(false)}
    {section(true)}
    {(query || origin !== 'all') && global.entries && (!dramaId || project.entries) && !shared.length && !owned.length &&
      <p role="status" className="py-14 text-center text-muted-foreground">{t('stage.views.global.noResults')}</p>}

    <StagePacksDialog kind={kind} open={packs} {...(fetchFn && { fetchFn })} onOpenChange={open => {
      setPacks(open)
      if (!open) { global.reload(); reset() }
    }} />
    <Dialog open={!!preview} onOpenChange={open => { if (!open && !pending) setPreview(undefined) }}>
      {preview && <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="break-words pr-6">{preview.asset.name}</DialogTitle>
          <DialogDescription>{[preview.asset.pack?.name, preview.asset.pack?.category?.name,
            preview.asset.rig === mannequinRig && preview.asset.pack?.name !== 'Mixamo' && 'Mixamo', kind === 'animation' && dramaName && t('stage.views.global.saveTarget', { name: dramaName })].filter(Boolean).join(' · ')}</DialogDescription>
        </DialogHeader>
        <Suspense fallback={<p role="status">{t('common.loading')}</p>}>
          <StudioAssetPreview asset={preview.asset} options={apiOptions(preview.id, fetchFn)}
            onSave={!dramaId || pending ? undefined : (bytes, speed) => void run(async () => {
              const { saveMotionCopy } = await import('../stage/importStudioAssets.js')
              await saveMotionCopy(assetSource(options), preview.asset, bytes, speed)
              project.reload()
              reset()
              setPreview(undefined)
              toast.success(t('stage.views.global.imported', { count: 1, name: dramaName }))
            })} />
        </Suspense>
      </DialogContent>}
    </Dialog>
    <AlertDialog open={!!publish} onOpenChange={open => { if (!open && !pending) setPublish(undefined) }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(model ? 'stage.views.global.publishModelTitle' : 'stage.views.global.publishToGlobal')}</AlertDialogTitle>
          <AlertDialogDescription>{t('stage.views.global.publishDesc', { name: publish?.asset.name ?? '' })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction disabled={pending} onClick={() => publish && void run(async () => {
            await publishStageLibraryEntry(apiOptions(publish.id, fetchFn), publish.asset.id)
            setPublish(undefined)
            global.reload()
            reset()
            toast.success(t('stage.views.global.published', { name: publish.asset.name }))
          })}>{t('stage.views.global.publishConfirm')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
}
