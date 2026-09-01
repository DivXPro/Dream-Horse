import { useEffect, useMemo, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { createEpisode, deleteEpisode, renameEpisode } from '@dreamloom/script-core'
import type { EpisodeId, WorkspaceSession } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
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
import { cn } from '@/lib/utils'
import { useAppRuntime } from '../runtime.js'
import { useHashRoute } from '../router.js'

/**
 * Episode navigation that keeps the current sub-view: switching or creating an
 * episode preserves the storyboard tab when on a storyboard route; the scene
 * segment never carries over — a new episode's canvas starts on its first
 * scene. Shared by the sidebar episode list and the header's 新建集 button.
 */
export function useGoEpisode() {
  const { route, navigate } = useHashRoute()
  return (id: EpisodeId) => {
    if (route.name === 'storyboard') {
      navigate({ name: 'storyboard', episodeId: id, ...(route.tab ? { tab: route.tab } : {}) })
    } else {
      navigate({ name: 'script', episodeId: id })
    }
  }
}

/** 新建一集并跳过去;标题按当前集数顺延(第 N 集)。 */
export function createEpisodeAndGo(session: WorkspaceSession, goEpisode: (id: EpisodeId) => void) {
  const id = createEpisode(session, { title: `第 ${session.getEpisodeIds().length + 1} 集` })
  goEpisode(id)
}

/**
 * The episode list: one row per episode, the current one in the darkest ink
 * (the scene outline uses the same color-depth cue). Row-level operations
 * (rename, delete via AlertDialog — disabled on the last episode, the command
 * layer rejects it too) live in a menu on the selected row; creating an
 * episode lives in the sidebar header. Renaming is inline: the row's name
 * becomes an input (the other rows stay put), Enter or blur commits, Escape
 * cancels. Selection lives in the hash route, so a reload lands on the same
 * episode.
 */
export function EpisodeSwitcher({ episodeId }: { episodeId: EpisodeId }) {
  const { session } = useAppRuntime()
  const goEpisode = useGoEpisode()
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [version, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((v) => v + 1)), [session])

  // version is the invalidation signal for session-derived data.
  const episodeIds = useMemo(() => session.getEpisodeIds(), [session, version])
  const title = session.getEpisodeTitle(episodeId) ?? ''
  const lastOne = episodeIds.length <= 1

  const submitRename = () => {
    const value = renameValue.trim()
    if (value) renameEpisode(session, { episodeId, title: value })
    setRenaming(false)
  }
  const remove = () => {
    const fallback = episodeIds.find((id) => id !== episodeId)
    deleteEpisode(session, { episodeId })
    setConfirmDelete(false)
    if (fallback) goEpisode(fallback)
  }

  return (
    <div className="border-b border-border px-2 py-2" data-testid="episode-switcher">
      <ul className="flex flex-col gap-0.5" aria-label="集列表">
        {episodeIds.map((id) => {
          const current = id === episodeId
          return (
            <li key={id} className="flex items-center gap-1">
              {renaming && current ? (
                /* 行内重命名:输入框顶替当前行,其他行不动;回车/失焦提交,
                   Esc 取消。 */
                <Input
                  aria-label="集标题"
                  data-testid="episode-rename-input"
                  value={renameValue}
                  autoFocus
                  className="h-8 min-w-0 flex-1 px-2 text-sm"
                  onChange={(event) => setRenameValue(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') submitRename()
                    if (event.key === 'Escape') setRenaming(false)
                  }}
                  onBlur={submitRename}
                />
              ) : (
                <button
                  type="button"
                  aria-current={current ? 'page' : undefined}
                  data-testid={`episode-item-${id}`}
                  onClick={() => goEpisode(id)}
                  className={cn(
                    'min-w-0 flex-1 rounded-md px-2 py-1.5 text-left text-sm',
                    // 选中态只用颜色深浅区分:当前集最深,其余淡色。
                    current
                      ? 'text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span className="block truncate">{session.getEpisodeTitle(id) ?? id}</span>
                </button>
              )}
              {/* The menu stays mounted on every row: remounting a fresh
                  Base UI menu on the newly selected row swallows its first
                  item click, and a reserved trigger slot keeps row widths
                  stable. Only the current row's trigger is visible — and it
                  too hides while the row is being renamed inline. */}
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label="集操作"
                      aria-hidden={current && !renaming ? undefined : true}
                      tabIndex={current && !renaming ? undefined : -1}
                      data-testid="episode-menu"
                      className={current && !renaming ? undefined : 'invisible'}
                    />
                  }
                >
                  <MoreHorizontal />
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem
                    data-testid="episode-rename-item"
                    onClick={() => {
                      setRenameValue(title)
                      setRenaming(true)
                    }}
                  >
                    重命名
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="episode-delete-item"
                    variant="destructive"
                    disabled={lastOne}
                    onClick={() => setConfirmDelete(true)}
                  >
                    删除本集
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          )
        })}
      </ul>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent data-testid="episode-delete-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>删除「{title}」?</AlertDialogTitle>
            <AlertDialogDescription>
              该集的全部场次与内容将被删除,且不可恢复。人物与场地不受影响。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="episode-delete-confirm"
              onClick={remove}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
