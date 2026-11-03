import { useEffect, useMemo, useState } from 'react'
import { MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react'
import { createEpisode, deleteEpisode, renameEpisode } from '@dreamloom/script-core'
import type { EpisodeId, DramaSession } from '@dreamloom/script-core'
import { HoverScrollText, HookSidebar } from '@dreamloom/script-react'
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
export function createEpisodeAndGo(session: DramaSession, goEpisode: (id: EpisodeId) => void) {
  const id = createEpisode(session, { title: `第 ${session.getEpisodeIds().length + 1} 集` })
  goEpisode(id)
}

/**
 * The episode list: one row per episode, with HookSidebar's springing corner
 * rail marking the current episode (the scene outline uses the same cue).
 * (rename, delete via AlertDialog — disabled on the last episode, the command
 * layer rejects it too) live in a menu on each row: hover any row to reveal
 * its trigger, no selection needed; the actions apply to that row. Creating
 * an episode lives in the sidebar header. Renaming is inline: the row's name
 * becomes an input (the other rows stay put), Enter or blur commits, Escape
 * cancels. Selection lives in the hash route, so a reload lands on the same
 * episode.
 */
export function EpisodeSwitcher({ episodeId }: { episodeId: EpisodeId }) {
  const { session } = useAppRuntime()
  const goEpisode = useGoEpisode()
  // 行级操作按行作用:hover 任意行即可唤出该行菜单(不必先选中),因此
  // 重命名/删除的目标集记录在状态里,而不是隐含的「当前选中集」。
  const [renamingId, setRenamingId] = useState<EpisodeId | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [deletingId, setDeletingId] = useState<EpisodeId | null>(null)
  const [version, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((v) => v + 1)), [session])

  // version is the invalidation signal for session-derived data.
  const episodeIds = useMemo(() => session.getEpisodeIds(), [session, version])
  const lastOne = episodeIds.length <= 1

  const submitRename = () => {
    const value = renameValue.trim()
    if (value && renamingId !== null) renameEpisode(session, { episodeId: renamingId, title: value })
    setRenamingId(null)
  }
  const remove = () => {
    if (deletingId === null) return
    const fallback = episodeIds.find((id) => id !== deletingId)
    deleteEpisode(session, { episodeId: deletingId })
    setDeletingId(null)
    if (fallback) goEpisode(fallback)
  }

  return (
    <div className="border-b border-border px-2 pt-2 pb-2" data-testid="episode-switcher">
      <div className="flex h-8 items-start justify-between pl-0.5">
        <h1 className="text-sm font-medium text-muted-foreground">剧集</h1>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="text-muted-foreground"
          aria-label="新建集"
          data-testid="episode-create"
          onClick={() => createEpisodeAndGo(session, goEpisode)}
        >
          <Plus />
        </Button>
      </div>
      <HookSidebar
        activeIndex={episodeIds.indexOf(episodeId)}
        data-testid="episode-hook-sidebar"
      >
        <ul className="flex flex-col gap-0.5" aria-label="集列表">
        {episodeIds.map((id) => {
          const current = id === episodeId
          return (
            <li key={id} className="group flex items-center gap-1" data-hook-sidebar-item="">
              {renamingId === id ? (
                /* 行内重命名:输入框顶替当前行,其他行不动;回车/失焦提交,
                   Esc 取消。 */
                <Input
                  aria-label="集标题"
                  data-testid="episode-rename-input"
                  value={renameValue}
                  autoFocus
                  className="h-8 min-w-0 flex-1 px-2 text-sm w-full"
                  onChange={(event) => setRenameValue(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') submitRename()
                    if (event.key === 'Escape') setRenamingId(null)
                  }}
                  onBlur={submitRename}
                />
              ) : (
                <button
                  type="button"
                  aria-current={current ? 'page' : undefined}
                  data-testid={`episode-item-${id}`}
                  onClick={() => goEpisode(id)}
                  onDoubleClick={() => {
                    setRenameValue(session.getEpisodeTitle(id) ?? '')
                    setRenamingId(id)
                  }}
                  className={`min-w-0 flex-1 rounded-lg py-1.5 pl-5 pr-2 text-left text-sm font-normal transition-colors duration-150 motion-reduce:transition-none ${
                    current ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <HoverScrollText>{session.getEpisodeTitle(id) ?? id}</HoverScrollText>
                </button>
              )}
              {/* The menu stays mounted on every row: remounting a fresh
                  Base UI menu on the newly selected row swallows its first
                  item click, and a reserved trigger slot keeps row widths
                  stable. 选中行常显;其余行 hover 该行即显示(opacity 过渡),
                  行内重命名期间该行菜单隐藏。菜单操作按行作用。 */}
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label="集操作"
                      data-testid="episode-menu"
                      className={
                        renamingId === id
                          ? // 行内重命名:按钮位完全让位(display:none),输入框通栏占满整行。
                            'hidden'
                          : current
                            ? undefined
                            : 'opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100'
                      }
                      {...(renamingId === id ? { 'aria-hidden': true, tabIndex: -1 } : {})}
                    />
                  }
                >
                  <MoreHorizontal />
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem
                    data-testid="episode-rename-item"
                    onClick={() => {
                      setRenameValue(session.getEpisodeTitle(id) ?? '')
                      setRenamingId(id)
                    }}
                  >
                    <Pencil />
                    重命名
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="episode-delete-item"
                    disabled={lastOne}
                    onClick={() => setDeletingId(id)}
                  >
                    <Trash2 />
                    删除本集
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          )
        })}
        </ul>
      </HookSidebar>
      <AlertDialog open={deletingId !== null} onOpenChange={(open) => { if (!open) setDeletingId(null) }}>
        <AlertDialogContent data-testid="episode-delete-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>删除剧集</AlertDialogTitle>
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
