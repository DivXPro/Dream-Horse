import { useEffect, useMemo, useState } from 'react'
import { DownloadSimple as Download, Package, UploadSimple as Upload } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type {
  CameraStudioApi,
  JobSnapshot,
  LibraryEntry,
  ModelEntry,
  WritableLibrarySource,
} from '@dreamerbird/camera-studio'
import { importStageLibraryEntry, publishStageLibraryEntry } from '../api.js'
import { MODEL_IMPORT_ACCEPT } from '../importModels.js'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n'
import { UiError, errorText } from '@/i18n/ui-error'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'

const origin = { x: 0, y: 0, z: 0 }

export function ModelLibraryDialog({
  open,
  onOpenChange,
  api,
  assets,
  storage,
  globalStorage,
  baseUrl,
  dramaId,
  onRefresh,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  api: CameraStudioApi
  assets: LibraryEntry[]
  storage: WritableLibrarySource
  globalStorage: WritableLibrarySource
  baseUrl: string
  dramaId: string
  onRefresh: () => Promise<void>
}) {
  const { t } = useTranslation()
  const [tab, setTab] = useState('drama')
  const [globalEntries, setGlobalEntries] = useState<ModelEntry[]>([])
  const [files, setFiles] = useState<File[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [pending, setPending] = useState<string | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busy = pending !== null

  const loadGlobal = async () => {
    try {
      const entries = await globalStorage.listEntries('model')
      setGlobalEntries(entries.filter((entry): entry is ModelEntry => entry.kind === 'model'))
    } catch (cause) {
      setError(errorText(cause, t))
      toast.error(errorText(cause, t))
    }
  }

  useEffect(() => {
    if (open) void loadGlobal()
  }, [open, globalStorage, t])

  const globalIds = useMemo(() => new Set(globalEntries.map((entry) => entry.id)), [globalEntries])
  const dramaEntries = assets.filter(
    (entry): entry is ModelEntry => entry.kind === 'model' && !globalIds.has(entry.id),
  )

  const run = async (key: string, operation: () => Promise<void>) => {
    if (busy) return
    setPending(key)
    setError(null)
    try {
      await operation()
    } catch (cause) {
      setError(errorText(cause, t))
      toast.error(errorText(cause, t))
    } finally {
      setPending(null)
      setProgress(null)
    }
  }

  const waitForImport = async (jobId: string) => {
    for (;;) {
      const job: JobSnapshot = await api.jobs.get({ jobId })
      setProgress(job.progress)
      if (job.state === 'succeeded') return
      if (job.state === 'failed' || job.state === 'cancelled') {
        throw job.error ?? new UiError('stage.modelLibrary.importIncomplete')
      }
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
  }

  const importFiles = () => run('import', async () => {
    setProgress(0)
    const { jobId } = await api.assets.importModels({ files })
    await waitForImport(jobId)
    setFiles([])
    await onRefresh()
  })

  const place = (entry: ModelEntry, global: boolean) => run(`place:${entry.id}`, async () => {
    const assetId = global
      ? (await importStageLibraryEntry({ baseUrl, dramaId }, entry.id)).id
      : entry.id
    await api.models.create({ assetId, position: origin })
    if (global) await onRefresh()
  })

  const rename = (entry: ModelEntry) => run(`rename:${entry.id}`, async () => {
    await api.assets.rename({ assetId: entry.id, name: names[entry.id] ?? entry.name })
    await onRefresh()
  })

  const remove = (entry: ModelEntry) => run(`delete:${entry.id}`, async () => {
    await api.assets.delete({ assetId: entry.id })
    await onRefresh()
  })

  const publish = (entry: ModelEntry) => run(`publish:${entry.id}`, async () => {
    await publishStageLibraryEntry({ baseUrl, dramaId }, entry.id)
    await loadGlobal()
  })

  const importGlobal = (entry: ModelEntry) => run(`import:${entry.id}`, async () => {
    await importStageLibraryEntry({ baseUrl, dramaId }, entry.id)
    await onRefresh()
  })

  const renderEntry = (entry: ModelEntry, global: boolean) => (
    <div key={entry.id} className="rounded-xl border bg-card p-3">
      <div className="flex items-start gap-3">
        <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted">
          <Package className="size-4 text-muted-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          {global ? (
            <p className="truncate text-sm font-medium">{entry.name}</p>
          ) : (
            <Input
              aria-label={t('stage.modelLibrary.nameAria', { name: entry.name })}
              value={names[entry.id] ?? entry.name}
              disabled={busy}
              {...NO_SUGGESTIONS}
              onChange={(event) => setNames((current) => ({ ...current, [entry.id]: event.target.value }))}
            />
          )}
          <p className="mt-1 text-xs text-muted-foreground">{t('stage.modelLibrary.vertexRig', { count: entry.vertexCount.toLocaleString(), rig: entry.rig })}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void place(entry, global)}>{t('stage.modelLibrary.place', { name: entry.name })}</Button>
        {global ? (
          <Button size="xs" variant="secondary" disabled={busy} onClick={() => void importGlobal(entry)}>
            <Download />{t('stage.modelLibrary.import', { name: entry.name })}
          </Button>
        ) : (
          <>
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => void rename(entry)}>{t('stage.modelLibrary.rename', { name: entry.name })}</Button>
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => void publish(entry)}>
              <Upload />{t('stage.modelLibrary.publish', { name: entry.name })}
            </Button>
            <Button size="xs" variant="destructive" disabled={busy} onClick={() => void remove(entry)}>{t('stage.modelLibrary.remove', { name: entry.name })}</Button>
          </>
        )}
      </div>
    </div>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-3xl grid-rows-[auto_minmax(0,1fr)] overflow-hidden">
        <DialogHeader>
          <DialogTitle>{t('stage.modelLibrary.title')}</DialogTitle>
          <DialogDescription>{t('stage.modelLibrary.description')}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto pr-1">
          <div className="mb-4 rounded-xl border bg-muted/30 p-3">
            <Input
              type="file"
              multiple
              accept={MODEL_IMPORT_ACCEPT}
              disabled={busy}
              data-testid="model-file-input"
              onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
            />
            <div className="mt-2 flex items-center gap-2">
              <Button size="sm" disabled={busy || files.length === 0} onClick={() => void importFiles()}>
                {t('stage.modelLibrary.importSelected')}
              </Button>
              <span className="text-xs text-muted-foreground">{files.length > 0 ? t('stage.modelLibrary.filesSelected', { count: files.length }) : t('stage.modelLibrary.multiSelectHint')}</span>
            </div>
            {progress !== null && (
              <div role="status" className="mt-2 text-xs text-muted-foreground">
                {t('stage.modelLibrary.importingPercent', { percent: Math.round(progress * 100) })}
                <progress className="mt-1 block h-1.5 w-full" max={1} value={progress} />
              </div>
            )}
          </div>
          {error && <p role="alert" className="mb-3 text-sm text-destructive">{error}</p>}
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList aria-label={t('stage.modelLibrary.scopeTabs')}>
              <TabsTrigger value="drama">{t('stage.modelLibrary.dramaTab')}</TabsTrigger>
              <TabsTrigger value="global">{t('stage.modelLibrary.globalTab')}</TabsTrigger>
            </TabsList>
            <TabsContent value="drama" className="grid gap-2 pt-3 sm:grid-cols-2">
              {dramaEntries.length === 0 ? <p className="text-sm text-muted-foreground">{t('stage.modelLibrary.emptyDrama')}</p> : dramaEntries.map((entry) => renderEntry(entry, false))}
            </TabsContent>
            <TabsContent value="global" className="grid gap-2 pt-3 sm:grid-cols-2">
              {globalEntries.length === 0 ? <p className="text-sm text-muted-foreground">{t('stage.modelLibrary.emptyGlobal')}</p> : globalEntries.map((entry) => renderEntry(entry, true))}
            </TabsContent>
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  )
}
