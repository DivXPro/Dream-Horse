import { useEffect, useMemo, useState } from 'react'
import { MoreHorizontal, Plus } from 'lucide-react'
import { createEpisode, deleteEpisode, renameEpisode } from '@dreamloom/script-core'
import type { EpisodeId } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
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
 * Episode management for the writing view: switch (Select), create, rename
 * (inline Input), delete (AlertDialog; disabled on the last episode — the
 * command layer rejects it too). Selection lives in the hash route, so a
 * reload lands on the same episode.
 */
export function EpisodeSwitcher({ episodeId }: { episodeId: EpisodeId }) {
  const { session } = useAppRuntime()
  const { route, navigate } = useHashRoute()
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [version, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((v) => v + 1)), [session])

  // version is the invalidation signal for session-derived data.
  const episodeIds = useMemo(() => session.getEpisodeIds(), [session, version])
  const title = session.getEpisodeTitle(episodeId) ?? ''
  const lastOne = episodeIds.length <= 1

  // Switching episodes keeps the current view (script vs storyboard tab);
  // the scene segment never carries over — a new episode's canvas starts on
  // its first scene.
  const goEpisode = (id: EpisodeId) => {
    if (route.name === 'storyboard') {
      navigate({ name: 'storyboard', episodeId: id, ...(route.tab ? { tab: route.tab } : {}) })
    } else {
      navigate({ name: 'script', episodeId: id })
    }
  }

  const create = () => {
    const id = createEpisode(session, { title: `第 ${episodeIds.length + 1} 集` })
    goEpisode(id)
  }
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

  if (renaming) {
    return (
      <div className="flex items-center gap-1 px-2 py-1.5" data-testid="episode-switcher">
        <Input
          aria-label="集标题"
          data-testid="episode-rename-input"
          value={renameValue}
          autoFocus
          onChange={(event) => setRenameValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submitRename()
            if (event.key === 'Escape') setRenaming(false)
          }}
        />
        <Button type="button" size="sm" onClick={submitRename}>
          确定
        </Button>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-1 px-2 py-1.5" data-testid="episode-switcher">
      <Select
        value={episodeId}
        onValueChange={(value) => {
          // Base UI types the value as nullable; episodes are never cleared.
          if (value) goEpisode(value)
        }}
      >
        <SelectTrigger aria-label="当前集" data-testid="episode-select" className="flex-1">
          <SelectValue>{title}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {episodeIds.map((id) => (
            <SelectItem key={id} value={id}>
              {session.getEpisodeTitle(id) ?? id}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label="新建集"
        data-testid="episode-create"
        onClick={create}
      >
        <Plus />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="集操作"
              data-testid="episode-menu"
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
