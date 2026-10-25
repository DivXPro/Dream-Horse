import { useEffect, useMemo, useState } from 'react'
import { Download, Package, Upload } from 'lucide-react'
import { toast } from 'sonner'
import type {
  CameraStudioApi,
  JobSnapshot,
  LibraryEntry,
  ModelEntry,
  WritableLibrarySource,
} from '@dreamerbird/camera-studio'
import { importStageLibraryEntry, publishStageLibraryEntry } from '../api.js'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

const origin = { x: 0, y: 0, z: 0 }

function message(error: unknown) {
  return error instanceof Error ? error.message : '模型库操作失败'
}

export function ModelLibraryDialog({
  open,
  onOpenChange,
  api,
  assets,
  storage,
  globalStorage,
  baseUrl,
  workspaceId,
  onRefresh,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  api: CameraStudioApi
  assets: LibraryEntry[]
  storage: WritableLibrarySource
  globalStorage: WritableLibrarySource
  baseUrl: string
  workspaceId: string
  onRefresh: () => Promise<void>
}) {
  const [tab, setTab] = useState('workspace')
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
      setError(message(cause))
      toast.error(message(cause))
    }
  }

  useEffect(() => {
    if (open) void loadGlobal()
  }, [open, globalStorage])

  const globalIds = useMemo(() => new Set(globalEntries.map((entry) => entry.id)), [globalEntries])
  const workspaceEntries = assets.filter(
    (entry): entry is ModelEntry => entry.kind === 'model' && !globalIds.has(entry.id),
  )

  const run = async (key: string, operation: () => Promise<void>) => {
    if (busy) return
    setPending(key)
    setError(null)
    try {
      await operation()
    } catch (cause) {
      setError(message(cause))
      toast.error(message(cause))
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
        throw new Error(job.error?.message ?? '模型导入未完成')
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
      ? (await importStageLibraryEntry({ baseUrl, workspaceId }, entry.id)).id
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
    await publishStageLibraryEntry({ baseUrl, workspaceId }, entry.id)
    await loadGlobal()
  })

  const importGlobal = (entry: ModelEntry) => run(`import:${entry.id}`, async () => {
    await importStageLibraryEntry({ baseUrl, workspaceId }, entry.id)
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
              aria-label={`模型名称 ${entry.name}`}
              value={names[entry.id] ?? entry.name}
              disabled={busy}
              onChange={(event) => setNames((current) => ({ ...current, [entry.id]: event.target.value }))}
            />
          )}
          <p className="mt-1 text-xs text-muted-foreground">{entry.vertexCount.toLocaleString()} 顶点 · {entry.rig}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void place(entry, global)}>放置 {entry.name}</Button>
        {global ? (
          <Button size="xs" variant="secondary" disabled={busy} onClick={() => void importGlobal(entry)}>
            <Download />导入 {entry.name}
          </Button>
        ) : (
          <>
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => void rename(entry)}>重命名 {entry.name}</Button>
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => void publish(entry)}>
              <Upload />发布 {entry.name}
            </Button>
            <Button size="xs" variant="destructive" disabled={busy} onClick={() => void remove(entry)}>删除 {entry.name}</Button>
          </>
        )}
      </div>
    </div>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-3xl grid-rows-[auto_minmax(0,1fr)] overflow-hidden">
        <DialogHeader>
          <DialogTitle>模型库</DialogTitle>
          <DialogDescription>导入 GLB/GLTF 资源，或复用工作区与全局模型。</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto pr-1">
          <div className="mb-4 rounded-xl border bg-muted/30 p-3">
            <Input
              type="file"
              multiple
              accept=".glb,.gltf,.bin,image/*"
              disabled={busy}
              data-testid="model-file-input"
              onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
            />
            <div className="mt-2 flex items-center gap-2">
              <Button size="sm" disabled={busy || files.length === 0} onClick={() => void importFiles()}>
                导入所选文件
              </Button>
              <span className="text-xs text-muted-foreground">{files.length > 0 ? `已选择 ${files.length} 个文件` : '可多选 GLTF、BIN 与贴图'}</span>
            </div>
            {progress !== null && (
              <div role="status" className="mt-2 text-xs text-muted-foreground">
                导入中… {Math.round(progress * 100)}%
                <progress className="mt-1 block h-1.5 w-full" max={1} value={progress} />
              </div>
            )}
          </div>
          {error && <p role="alert" className="mb-3 text-sm text-destructive">{error}</p>}
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList aria-label="模型库范围">
              <TabsTrigger value="workspace">工作区</TabsTrigger>
              <TabsTrigger value="global">全局</TabsTrigger>
            </TabsList>
            <TabsContent value="workspace" className="grid gap-2 pt-3 sm:grid-cols-2">
              {workspaceEntries.length === 0 ? <p className="text-sm text-muted-foreground">工作区还没有模型。</p> : workspaceEntries.map((entry) => renderEntry(entry, false))}
            </TabsContent>
            <TabsContent value="global" className="grid gap-2 pt-3 sm:grid-cols-2">
              {globalEntries.length === 0 ? <p className="text-sm text-muted-foreground">全局库还没有模型。</p> : globalEntries.map((entry) => renderEntry(entry, true))}
            </TabsContent>
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  )
}
