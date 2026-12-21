import { useEffect, useId, useRef, useState } from 'react'
import { BookmarkSimple, FolderSimple, MagnifyingGlass, Plus, X } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { cn } from '@/lib/utils'
import { collectMedia, directoryName, loadMediaDirectories, mediaImageUrl, saveMediaDirectory } from './api.js'
import type { MediaDirectory, MediaMember } from './api.js'

export type MediaCollection = {
  dramaId: string
  current: MediaMember & { title: string }
  set?: { title: string; members: MediaMember[] }
}

type Props = {
  onClose(reason: 'saved' | 'dismissed'): void
} & (
  { collection: MediaCollection; mediaExport?: never }
  | { collection?: never; mediaExport: { save(directoryIds: string[]): Promise<void> } }
)

export function CollectMediaDialog({ collection, mediaExport, onClose }: Props) {
  const { t } = useTranslation()
  const id = useId()
  const searchRef = useRef<HTMLInputElement>(null)
  const [directories, setDirectories] = useState<MediaDirectory[] | null>(null)
  const [directoryIds, setDirectoryIds] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [creatingDirectory, setCreatingDirectory] = useState(false)
  const [directoryNameInput, setDirectoryNameInput] = useState('')
  const [scope, setScope] = useState<'current' | 'set'>('current')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void loadMediaDirectories(controller.signal).then(({ directories }) => {
      if (!controller.signal.aborted) setDirectories(directories)
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause)
    })
    return () => controller.abort()
  }, [attempt])

  const selected = collection && (scope === 'set' && collection.set
    ? collection.set
    : { title: collection.current.title, members: [collection.current] })
  const visibleDirectories = directories?.filter((directory) =>
    directoryName(directory, t).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))

  const toggleDirectory = (directoryId: string) => {
    setDirectoryIds((current) => current.includes(directoryId)
      ? current.filter((value) => value !== directoryId)
      : [...current, directoryId])
  }

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!directories || saving || (creatingDirectory && !directoryNameInput.trim())) return
    setSaving(true)
    setError(null)
    try {
      if (creatingDirectory) {
        const created = await saveMediaDirectory(directoryNameInput.trim())
        setDirectories((current) => [...(current ?? []), created])
        setDirectoryIds((current) => [...current, created.id])
        setQuery('')
        setDirectoryNameInput('')
        setCreatingDirectory(false)
        return
      }
      if (mediaExport) {
        await mediaExport.save(directoryIds)
      } else if (collection && selected) {
        await collectMedia(collection.dramaId, {
          title: selected.title.trim().slice(0, 160),
          members: selected.members.map(({ assetId, role }) => ({ assetId, ...(role ? { role } : {}) })),
          ...(directoryIds.length ? { directoryIds } : {}),
        })
      }
      toast.success(t('media.library.collected'))
      onClose('saved')
    } catch (cause) {
      setError(cause)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose('dismissed') }}>
      <DialogContent className="z-[60] max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg grid-rows-[auto_minmax(0,1fr)] overflow-hidden"
        initialFocus={searchRef} overlayClassName="z-[55]"
        onKeyDown={(event) => { if (mediaExport && event.key === 'Tab') event.stopPropagation() }}>
        <DialogHeader className="flex-row items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <DialogTitle className="text-lg">{t(mediaExport ? 'production.media.exportToLibrary' : 'media.library.collect')}</DialogTitle>
            {selected && <DialogDescription className="truncate">{selected.title}</DialogDescription>}
          </div>
          <DialogClose variant="ghost" size="icon-sm" aria-label={t('common.close')} disabled={saving}><X /></DialogClose>
        </DialogHeader>
        <form className="flex min-h-0 flex-col gap-3" onSubmit={(event) => void submit(event)}>
          {collection?.set && (
            <div role="group" aria-label={t('media.library.scope')} className="flex w-fit gap-1 rounded-lg bg-muted p-0.5">
              {(['current', 'set'] as const).map((value) => (
                <Button key={value} type="button" size="sm" variant={scope === value ? 'outline' : 'ghost'}
                  aria-pressed={scope === value} disabled={saving} onClick={() => setScope(value)}>
                  {t(value === 'current' ? 'media.library.currentImage' : 'media.library.wholeSet')}
                </Button>
              ))}
            </div>
          )}
          <div className="relative">
            <MagnifyingGlass aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input ref={searchRef} type="search" className="h-9 pl-9" aria-label={t('media.library.searchDirectories')}
              placeholder={t('media.library.searchDirectories')} value={query}
              onChange={(event) => setQuery(event.target.value)} />
          </div>
          {visibleDirectories ? (
            <div role="group" aria-label={t('media.library.directories')}
              className="grid min-h-0 gap-1.5 overflow-y-auto overscroll-contain p-1">
              {visibleDirectories.map((directory) => {
                const checked = directoryIds.includes(directory.id)
                return (
                  <Button key={directory.id} type="button" variant="outline" aria-pressed={checked} disabled={saving}
                    className={cn('h-auto min-h-14 w-full justify-start gap-3 rounded-xl p-2', checked && 'border-foreground/40 bg-accent')}
                    onClick={() => toggleDirectory(directory.id)}>
                    <span aria-hidden="true" className="grid h-10 w-14 shrink-0 place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground">
                      {directory.cover
                        ? <img src={mediaImageUrl(directory.cover.dramaId, directory.cover.assetId)} alt="" className="size-full object-cover" />
                        : <FolderSimple />}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-left">{directoryName(directory, t)}</span>
                    <BookmarkSimple aria-hidden="true" weight={checked ? 'fill' : 'regular'}
                      className={cn('mr-1', !checked && 'text-muted-foreground')} />
                  </Button>
                )
              })}
              {!visibleDirectories.length && <p className="py-4 text-sm text-muted-foreground">{t('media.library.noMatchingDirectories')}</p>}
            </div>
          ) : !error && <p role="status" className="text-sm text-muted-foreground">{t('common.loading')}</p>}
          {creatingDirectory && (
            <label className="grid gap-1.5 text-sm" htmlFor={id + '-name'}>
              {t('media.library.directoryName')}
              <Input id={id + '-name'} value={directoryNameInput} required maxLength={60} autoFocus
                disabled={saving} onChange={(event) => setDirectoryNameInput(event.target.value)} />
            </label>
          )}
          {!!error && <p role="alert" className="text-sm text-destructive">{errorText(error, t)}</p>}
          {!directories && !!error && (
            <Button type="button" variant="outline" onClick={() => { setError(null); setAttempt((value) => value + 1) }}>
              {t('common.retry')}
            </Button>
          )}
          <DialogFooter className="flex-row gap-2">
            {creatingDirectory ? (
              <Button type="button" variant="outline" className="flex-1" disabled={saving}
                onClick={() => { setCreatingDirectory(false); setDirectoryNameInput(''); setError(null) }}>
                {t('common.cancel')}
              </Button>
            ) : (
              <Button type="button" variant="outline" className="flex-1" disabled={!directories || saving}
                onClick={() => { setError(null); setCreatingDirectory(true) }}>
                <Plus />{t('media.library.newDirectory')}
              </Button>
            )}
            <Button type="submit" className="flex-1"
              disabled={!directories || saving || (creatingDirectory && !directoryNameInput.trim())}>
              {t(creatingDirectory ? 'common.save' : 'media.library.confirmCollection')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
