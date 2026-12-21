import { useEffect, useMemo, useState } from 'react'
import { DotsThree as MoreHorizontal, Pencil, Plus, Trash as Trash2 } from '@phosphor-icons/react'
import { createEpisode, deleteEpisode, renameEpisode } from '@dreamloom/script-core'
import type { EpisodeId, DramaSession } from '@dreamloom/script-core'
import { HoverScrollText, HookSidebar } from '@dreamloom/script-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'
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
import { useTranslation } from '../i18n/index.js'

/**
 * Episode navigation that keeps the current sub-view: switching or creating an
 * episode preserves the storyboard tab when on a storyboard route; the scene
 * segment never carries over — a new episode's canvas starts on its first
 * scene. Shared by the sidebar episode list and the header's 新建集 button.
 */
export function useGoEpisode(target: 'script' | 'outline' = 'script') {
  const { route, navigate } = useHashRoute()
  return (id: EpisodeId) => {
    if (target === 'outline') {
      navigate({ name: 'outline', episodeId: id })
      return
    }
    if (route.name === 'storyboard') {
      navigate({ name: 'storyboard', episodeId: id, ...(route.tab ? { tab: route.tab } : {}) })
    } else {
      navigate({ name: 'script', episodeId: id })
    }
  }
}

/** 新建一集并跳过去，标题按当前集数顺延。 */
export function createEpisodeAndGo(
  session: DramaSession,
  title: string,
  goEpisode: (id: EpisodeId) => void,
) {
  const id = createEpisode(session, { title })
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
export function EpisodeSwitcher({
  episodeId,
  target = 'script',
  onEpisodeDeleted,
}: {
  episodeId: EpisodeId
  target?: 'script' | 'outline'
  onEpisodeDeleted?: (episodeId: EpisodeId) => void
}) {
  const { session } = useAppRuntime()
  const { t } = useTranslation()
  const goEpisode = useGoEpisode(target)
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
    onEpisodeDeleted?.(deletingId)
    setDeletingId(null)
    if (fallback) goEpisode(fallback)
  }

  return (
    <div
      className="flex max-h-[45%] min-h-0 shrink-0 flex-col border-b border-border px-2 pt-2 pb-2"
      data-testid="episode-switcher"
    >
      <div className="flex h-8 shrink-0 items-start justify-between pl-0.5">
        <h1 className="text-sm font-medium text-muted-foreground">{t('script.episode.heading')}</h1>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="text-muted-foreground"
          aria-label={t('script.episode.create')}
          data-testid="episode-create"
          onClick={() =>
            createEpisodeAndGo(
              session,
              t('script.episode.newTitle', {
                n: session.getEpisodeIds().length + 1,
                lng: session.primaryLanguage,
              }),
              goEpisode,
            )
          }
        >
          <Plus />
        </Button>
      </div>
      {/* 集数多时只滚动集列表本身,给下方场次列表留出空间;滚动条隐藏。 */}
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        data-testid="episode-list-scroll"
      >
        <HookSidebar
          activeIndex={episodeIds.indexOf(episodeId)}
          data-testid="episode-hook-sidebar"
        >
          <ul className="flex flex-col gap-0.5" aria-label={t('script.episode.list')}>
        {episodeIds.map((id) => {
          const current = id === episodeId
          return (
            <li key={id} className="group flex items-center gap-1" data-hook-sidebar-item="">
              {renamingId === id ? (
                /* 行内重命名:输入框顶替当前行,其他行不动;回车/失焦提交,
                   Esc 取消。 */
                <Input
                  aria-label={t('script.episode.title')}
                  data-testid="episode-rename-input"
                  value={renameValue}
                  autoFocus
                  {...NO_SUGGESTIONS}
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
                      aria-label={t('script.episode.actions')}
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
                    {t('script.episode.rename')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    data-testid="episode-delete-item"
                    variant="destructive"
                    disabled={lastOne}
                    onClick={() => setDeletingId(id)}
                  >
                    <Trash2 />
                    {t('script.episode.deleteThis')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          )
        })}
          </ul>
        </HookSidebar>
      </div>
      <AlertDialog open={deletingId !== null} onOpenChange={(open) => { if (!open) setDeletingId(null) }}>
        <AlertDialogContent data-testid="episode-delete-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('script.episode.deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('script.episode.deleteDetail')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-testid="episode-delete-confirm"
              onClick={remove}
            >
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
