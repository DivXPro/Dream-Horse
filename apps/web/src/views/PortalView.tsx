import { ArrowLeft, BookOpenText, Images, MoreHorizontal, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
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
import { deleteDrama, type DramaSummary } from '../dramas/api.js'
import { RenameDramaDialog } from '../components/RenameDramaDialog.js'
import { useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'

type PortalViewProps = {
  mode: 'dramas' | 'media'
  dramas: DramaSummary[]
  loading: boolean
  error: string | null
  onOpenDrama: (dramaId: string) => void
  onNewDrama: () => void
  onBackToDramas: () => void
  onRetry: () => void
  onDramaRenamed: (drama: DramaSummary) => void
  onDramaDeleted: (dramaId: string) => void
}

function formatCreatedAt(createdAt: number): string {
  return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(createdAt)
}

export function PortalView({
  mode,
  dramas,
  loading,
  error,
  onOpenDrama,
  onNewDrama,
  onBackToDramas,
  onRetry,
  onDramaRenamed,
  onDramaDeleted,
}: PortalViewProps) {
  const [renameTarget, setRenameTarget] = useState<DramaSummary | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DramaSummary | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState('')
  const [deletePending, setDeletePending] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const { t } = useTranslation()

  const deleteName = deleteTarget?.name.trim() ?? ''
  const canDelete =
    deleteTarget !== null && deleteName.length > 0 && deleteConfirm.trim() === deleteName
  const showDeleteMismatch = deleteConfirm.trim().length > 0 && !canDelete

  const openDelete = (drama: DramaSummary) => {
    setDeleteTarget(drama)
    setDeleteConfirm('')
    setDeleteError(null)
  }

  const closeDelete = () => {
    setDeleteTarget(null)
    setDeleteConfirm('')
    setDeleteError(null)
  }

  const confirmDelete = async () => {
    if (!deleteTarget || !canDelete || deletePending) return
    setDeletePending(true)
    setDeleteError(null)
    try {
      await deleteDrama(deleteTarget.id)
      onDramaDeleted(deleteTarget.id)
      closeDelete()
    } catch (cause) {
      setDeleteError(errorText(cause, t))
    } finally {
      setDeletePending(false)
    }
  }

  return (
    <div className="min-h-full overflow-auto">
      <div className="mx-auto w-full max-w-5xl px-6 py-9 sm:px-10">
        {mode === 'media' ? (
          <section className="relative flex min-h-[calc(100vh-4.5rem)] items-center justify-center overflow-hidden px-3 py-8 sm:px-8">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
              <div className="absolute top-[18%] left-1/2 size-[28rem] -translate-x-1/2 rounded-full bg-primary/[0.06] blur-3xl" />
              <div className="absolute right-[15%] bottom-[14%] size-56 rounded-full bg-primary/[0.04] blur-3xl" />
            </div>
            <div className="relative w-full max-w-3xl overflow-hidden rounded-3xl border bg-card/85 px-6 py-14 text-center shadow-sm backdrop-blur-sm sm:px-12 sm:py-20">
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent" />
              <div className="mx-auto flex size-16 items-center justify-center rounded-2xl border bg-background shadow-sm">
                <Images className="size-7 text-primary" />
              </div>
              <div className="mt-7 inline-flex items-center gap-2 rounded-full border bg-muted/60 px-3 py-1 text-[11px] font-medium tracking-[0.16em] text-muted-foreground uppercase">
                <Sparkles className="size-3.5 text-primary" /> Coming soon
              </div>
              <h1 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl">媒体集即将上线</h1>
              <p className="mx-auto mt-4 max-w-lg text-sm leading-6 text-muted-foreground sm:text-base">
                图片、视频与音频素材的统一整理空间正在准备中，之后可以在这里管理创作所需的媒体资产。
              </p>
              <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
                {['图片', '视频', '音频'].map((item) => (
                  <span key={item} className="rounded-full border bg-background/70 px-3 py-1.5 text-xs text-muted-foreground">
                    {item}
                  </span>
                ))}
              </div>
              <Button variant="outline" className="mt-9" onClick={onBackToDramas}>
                <ArrowLeft data-icon="inline-start" /> 返回所有剧目
              </Button>
            </div>
          </section>
        ) : (
          <section>
            {error ? (
              <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-5">
                <p className="text-sm text-destructive">{error}</p>
                <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>重试</Button>
              </div>
            ) : loading ? (
              <div className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">正在加载剧目…</div>
            ) : (
              <div role="list" aria-label="剧目卡片列表" className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                <article role="listitem">
                  <button
                    type="button"
                    onClick={onNewDrama}
                    className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-3 rounded-lg border border-dashed bg-card/30 text-muted-foreground transition-colors hover:border-primary/50 hover:bg-accent/50 hover:text-foreground"
                  >
                    <span className="flex size-11 items-center justify-center rounded-full border bg-background">
                      <Plus aria-hidden="true" className="size-5" />
                    </span>
                    <span className="text-sm font-medium">新建剧目</span>
                  </button>
                </article>
                {dramas.map((drama) => (
                  <article key={drama.id} role="listitem" className="relative aspect-[3/4] overflow-hidden rounded-l-sm rounded-r-lg border bg-gradient-to-br from-card to-muted shadow-md transition-transform hover:-translate-y-0.5 hover:shadow-lg">
                    <button type="button" aria-label={`打开剧目 ${drama.name}`} onClick={() => onOpenDrama(drama.id)} className="flex h-full w-full flex-col p-5 text-left">
                      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1.5 bg-primary/25" />
                      <BookOpenText aria-hidden="true" className="size-6 text-muted-foreground" />
                      <span className="my-auto line-clamp-3 text-lg font-semibold tracking-wide">{drama.name}</span>
                      <span className="text-xs text-muted-foreground">创建于 {formatCreatedAt(drama.createdAt)}</span>
                    </button>
                    <div className="absolute top-2 right-2">
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`剧目 ${drama.name} 操作`}><MoreHorizontal /></Button>} />
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => setRenameTarget(drama)}>
                            <Pencil />
                            重命名
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            data-testid="script-delete-item"
                            onClick={() => openDelete(drama)}
                          >
                            <Trash2 />
                            删除剧目
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
      <RenameDramaDialog
        drama={renameTarget}
        onOpenChange={(open) => { if (!open) setRenameTarget(null) }}
        onRenamed={onDramaRenamed}
      />
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deletePending) closeDelete()
        }}
      >
        <AlertDialogContent data-testid="script-delete-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>删除剧目</AlertDialogTitle>
            <AlertDialogDescription>
              该剧目的全部剧集、场次、人物、场地、分镜与素材将被删除，且不可恢复。请输入剧目名称以确认。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid gap-1.5">
            <Input
              id="script-delete-confirm-name"
              data-testid="script-delete-input"
              aria-label="剧目名称"
              aria-invalid={showDeleteMismatch || undefined}
              autoComplete="off"
              autoFocus
              disabled={deletePending}
              placeholder="请输入剧目名称"
              value={deleteConfirm}
              onChange={(event) => {
                setDeleteConfirm(event.target.value)
                setDeleteError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && canDelete) {
                  event.preventDefault()
                  void confirmDelete()
                }
              }}
            />
            {deleteError ? (
              <p role="alert" className="text-xs text-destructive">{deleteError}</p>
            ) : showDeleteMismatch ? (
              <p role="alert" className="text-xs text-destructive">名称不一致,请重新输入。</p>
            ) : null}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletePending}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="script-delete-confirm"
              disabled={!canDelete || deletePending}
              onClick={() => void confirmDelete()}
            >
              {deletePending ? '删除中…' : '删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
