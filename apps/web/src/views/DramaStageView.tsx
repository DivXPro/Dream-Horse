import { useCallback, useEffect, useId, useState } from 'react'
import { Box, MoreHorizontal, Pencil, Plus, SquareArrowOutUpRight, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import type { StageSceneDocument, StageSceneSummary } from '@dreamloom/script-core'
import { appConfig } from '../config.js'
import { useHashRoute } from '../router.js'
import {
  createStageScene,
  deleteStageScene,
  getStageScene,
  listStageScenes,
  publishStageScene,
  updateStageScene,
} from '../stage/api.js'
import type { StageApiOptions } from '../stage/api.js'
import { waitForStageSceneExit } from '../stage/sceneExit.js'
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'

type DramaStageViewProps = {
  dramaId: string
  fetchFn?: typeof fetch
}

type NameDialogProps = {
  title: string
  description: string
  initialName?: string
  submitLabel: string
  onClose: () => void
  onSubmit: (name: string) => Promise<void>
}

function apiOptions(dramaId: string, fetchFn?: typeof fetch): StageApiOptions {
  return {
    baseUrl: appConfig.apiBase.replace(/\/api\/?$/, ''),
    dramaId,
    ...(fetchFn ? { fetchFn } : {}),
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败，请重试'
}

function SceneNameDialog({
  title,
  description,
  initialName = '',
  submitLabel,
  onClose,
  onSubmit,
}: NameDialogProps) {
  const inputId = useId()
  const [name, setName] = useState(initialName)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const trimmed = name.trim()

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!trimmed || pending) return
    setPending(true)
    setError(null)
    try {
      await onSubmit(trimmed)
      onClose()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose() }}>
      <DialogContent>
        <form onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-5">
            <label htmlFor={inputId} className="text-sm font-medium">场景名称</label>
            <Input
              id={inputId}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              autoFocus
              placeholder="输入场景名称"
            />
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>取消</Button>
            <Button type="submit" disabled={!trimmed || pending}>
              {pending ? '提交中…' : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function DramaStageView({ dramaId, fetchFn }: DramaStageViewProps) {
  const { navigate } = useHashRoute()
  const [scenes, setScenes] = useState<StageSceneSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [renameTarget, setRenameTarget] = useState<StageSceneSummary | null>(null)
  const [confirmation, setConfirmation] = useState<{
    action: 'delete' | 'publish'
    scene: StageSceneSummary
  } | null>(null)
  const [confirmationPending, setConfirmationPending] = useState(false)
  const [confirmationError, setConfirmationError] = useState<string | null>(null)

  const loadScenes = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      setScenes(await listStageScenes(apiOptions(dramaId, fetchFn)))
    } catch (error) {
      setLoadError(errorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [fetchFn, dramaId])

  useEffect(() => {
    void loadScenes()
  }, [loadScenes])

  const create = async (name: string) => {
    const created = await createStageScene(apiOptions(dramaId, fetchFn), name)
    setScenes((current) => [...current, created])
    toast.success(`已创建场景「${created.name}」`)
  }

  const rename = async (name: string) => {
    if (!renameTarget) return
    const options = apiOptions(dramaId, fetchFn)
    const current: StageSceneDocument = await getStageScene(options, renameTarget.id)
    const updated = await updateStageScene(options, renameTarget.id, {
      name,
      state: current.state,
      expectedRevision: current.revision,
    })
    setScenes((items) => items.map((item) => item.id === updated.id ? updated : item))
    toast.success('场景已重命名')
  }

  const confirm = async () => {
    if (!confirmation || confirmationPending) return
    setConfirmationPending(true)
    setConfirmationError(null)
    try {
      const options = apiOptions(dramaId, fetchFn)
      if (confirmation.action === 'delete') {
        await deleteStageScene(options, confirmation.scene.id)
        setScenes((items) => items.filter((item) => item.id !== confirmation.scene.id))
        toast.success(`已删除场景「${confirmation.scene.name}」`)
      } else {
        const exit = await waitForStageSceneExit()
        if (!exit.ok) {
          throw exit.error instanceof Error ? exit.error : new Error('场景退出前保存失败，请重试')
        }
        await publishStageScene(options, confirmation.scene.id)
        toast.success(`已将「${confirmation.scene.name}」发布到全局场景库`)
      }
      setConfirmation(null)
    } catch (error) {
      setConfirmationError(errorMessage(error))
    } finally {
      setConfirmationPending(false)
    }
  }

  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto w-full max-w-6xl px-6 py-8 sm:px-10">
        <div className="mb-8 flex items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium tracking-widest text-muted-foreground uppercase">DREAMLOOM STAGE</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight">3D 场景</h1>
            <p className="mt-1 text-sm text-muted-foreground">管理剧目场景，或将可复用场景发布到全局库。</p>
          </div>
          <Button onClick={() => setCreateOpen(true)}><Plus data-icon="inline-start" />新建场景</Button>
        </div>

        {loadError ? (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-5">
            <p role="alert" className="text-sm text-destructive">{loadError}</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => void loadScenes()}>重试</Button>
          </div>
        ) : loading ? (
          <div className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">正在加载 3D 场景…</div>
        ) : scenes.length === 0 ? (
          <div className="rounded-xl border border-dashed bg-card/50 px-5 py-16 text-center">
            <Box className="mx-auto size-7 text-muted-foreground" />
            <p className="mt-3 text-sm font-medium">还没有 3D 场景</p>
            <p className="mt-1 text-xs text-muted-foreground">新建场景，开始搭建你的三维空间。</p>
            <Button className="mt-4" onClick={() => setCreateOpen(true)}><Plus data-icon="inline-start" />新建场景</Button>
          </div>
        ) : (
          <div role="list" aria-label="3D 场景列表" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {scenes.map((scene) => (
              <article key={scene.id} role="listitem" className="group relative overflow-hidden rounded-xl border bg-card shadow-sm transition-shadow hover:shadow-md">
                <button
                  type="button"
                  aria-label={`打开场景 ${scene.name}`}
                  onClick={() => navigate({ name: 'stageEditor', sceneId: scene.id })}
                  className="flex w-full flex-col p-5 text-left"
                >
                  <span className="flex aspect-video items-center justify-center rounded-lg border bg-gradient-to-br from-muted to-background">
                    <Box className="size-9 text-muted-foreground transition-transform group-hover:scale-105" />
                  </span>
                  <span className="mt-4 truncate font-medium">{scene.name}</span>
                  <span className="mt-1 text-xs text-muted-foreground">修订 {scene.revision}</span>
                </button>
                <div className="absolute top-2 right-2">
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button variant="secondary" size="icon-sm" aria-label={`场景 ${scene.name} 操作`}><MoreHorizontal /></Button>} />
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => navigate({ name: 'stageEditor', sceneId: scene.id })}>
                        <SquareArrowOutUpRight />
                        打开
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setRenameTarget(scene)}>
                        <Pencil />
                        重命名
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => {
                        setConfirmationError(null)
                        setConfirmation({ action: 'publish', scene })
                      }}><Upload />发布到全局</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => {
                        setConfirmationError(null)
                        setConfirmation({ action: 'delete', scene })
                      }}>
                        <Trash2 />
                        删除
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {createOpen && (
        <SceneNameDialog
          title="新建 3D 场景"
          description="场景只属于当前剧目，之后可以发布为全局快照。"
          submitLabel="创建"
          onClose={() => setCreateOpen(false)}
          onSubmit={create}
        />
      )}
      {renameTarget && (
        <SceneNameDialog
          key={renameTarget.id}
          title="重命名场景"
          description="修改名称不会改变场景内容。"
          initialName={renameTarget.name}
          submitLabel="保存"
          onClose={() => setRenameTarget(null)}
          onSubmit={rename}
        />
      )}
      <AlertDialog
        open={confirmation !== null}
        onOpenChange={(open) => { if (!open && !confirmationPending) setConfirmation(null) }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmation?.action === 'delete' ? '删除场景' : '发布场景到全局'}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmation?.action === 'delete'
                ? '确定删除该场景吗？此操作无法撤销。'
                : '将该场景的当前内容发布为不可变全局快照。'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirmationError && <p role="alert" className="text-sm text-destructive">{confirmationError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={confirmationPending}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant={confirmation?.action === 'delete' ? 'destructive' : 'default'}
              disabled={confirmationPending}
              onClick={() => void confirm()}
            >
              {confirmationPending ? '处理中…' : confirmation?.action === 'delete' ? '删除' : '发布'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
