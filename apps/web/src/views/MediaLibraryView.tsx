import { useEffect, useRef, useState } from 'react'
import { FolderSimple, Images, Plus, Trash, X } from '@phosphor-icons/react'
import { ImagePreview, type ImagePreviewOrigin } from '@/components/ImagePreview.js'
import { Button, destructiveActionClassName } from '@/components/ui/button'
import { CatalogLoading } from '@/components/CatalogLoading'
import { VideoThumbnail } from '@/components/VideoThumbnail'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { cn } from '@/lib/utils'
import { directoryName, loadMediaLibrary, mediaImageUrl } from '../media-library/api.js'
import type { MediaDeletionResult, MediaDirectory, MediaEntry } from '../media-library/api.js'
import { MediaDirectoryDialog } from '../media-library/MediaDirectoryDialog.js'
import { MediaEntriesDeleteDialog } from '../media-library/MediaEntriesDeleteDialog.js'

const gridClass = 'grid gap-x-4 gap-y-6'
const assetGridClass = cn(gridClass, '[grid-template-columns:repeat(auto-fill,minmax(min(100%,15rem),1fr))]')
const directoryGridClass = cn(gridClass, '[grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr))]')
const cardClass = 'group min-w-0 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring'
const assetCoverClass = 'relative block aspect-[4/3] w-full overflow-hidden rounded-xl bg-muted'
const directoryCoverClass = 'grid aspect-[4/3] w-full overflow-hidden rounded-xl bg-muted'

type DeleteTarget = {
  entryIds: readonly string[]
  title?: string
  trigger: HTMLButtonElement
}

function MediaCatalogLoading({ directories }: { directories: boolean }) {
  const { t } = useTranslation()

  return (
    <CatalogLoading
      label={t('media.library.loading')}
      listLabel={t(directories ? 'media.library.directories' : 'media.library.allAssets')}
      className={directories ? directoryGridClass : assetGridClass}
    >
      {['w-2/3', 'w-1/2', 'w-3/5', 'w-3/4'].map((titleWidth) => (
        <div key={titleWidth} aria-hidden="true" className="min-w-0 motion-safe:animate-pulse">
          <div className={cn(assetCoverClass, 'bg-gradient-to-br from-muted to-muted/50')} />
          <div className="mt-2 flex h-5 items-center">
            <span className={cn('h-3 rounded-full bg-foreground/10', titleWidth)} />
          </div>
          {directories && (
            <div className="flex h-4 items-center">
              <span className="h-2.5 w-16 rounded-full bg-foreground/6" />
            </div>
          )}
        </div>
      ))}
    </CatalogLoading>
  )
}

function MediaCover({ entry, className }: { entry: MediaEntry; className: string }) {
  const member = entry.members[0]
  if (!member) return null
  const src = mediaImageUrl(entry.dramaId, member.assetId)
  return entry.kind === 'video'
    ? <VideoThumbnail src={src} lazy className={cn('aspect-auto', className)} />
    : <img src={src} alt="" loading="lazy" className={cn('object-cover', className)} />
}

function MediaVideoPreview({ entry, trigger, onClose }: {
  entry: MediaEntry
  trigger: HTMLElement | null
  onClose(): void
}) {
  const { t } = useTranslation()
  const member = entry.members[0]
  if (!member) return null

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        className="w-[calc(100%-2rem)] max-w-4xl"
        overlayClassName="bg-black/85 supports-backdrop-filter:backdrop-blur-none"
        finalFocus={() => trigger ?? false}
      >
        <DialogHeader className="flex-row items-start justify-between gap-3">
          <div className="min-w-0 break-words">
            <DialogTitle>{entry.title}</DialogTitle>
            <DialogDescription>{entry.dramaName}</DialogDescription>
          </div>
          <DialogClose variant="ghost" size="icon-sm" aria-label={t('media.imageArea.close')}><X /></DialogClose>
        </DialogHeader>
        <video
          src={mediaImageUrl(entry.dramaId, member.assetId)}
          controls
          playsInline
          preload="metadata"
          className="max-h-[75dvh] w-full rounded-lg bg-black object-contain"
        />
      </DialogContent>
    </Dialog>
  )
}

function MediaImagePreview({ entry, origin, onClose }: { entry: MediaEntry; origin: ImagePreviewOrigin; onClose(): void }) {
  const { t } = useTranslation()
  const images = entry.members.map((member, index) => ({
    url: mediaImageUrl(entry.dramaId, member.assetId),
    alt: member.role ? t(`media.library.roles.${member.role}`) : entry.title,
    label: member.role ? t(`media.library.roles.${member.role}`) : t('media.library.imageNumber', { number: index + 1 }),
  }))
  const cover = images[0]
  if (!cover) return null

  return (
    <ImagePreview
      imageUrl={cover.url}
      alt={cover.alt}
      origin={origin}
      onClose={onClose}
      label={entry.title}
      previewImages={images}
      footer={(active, select) => (
        <div className="grid min-w-0 gap-1 text-center">
          <p className="truncate text-sm font-medium" title={entry.title}>{entry.title}</p>
          <p className="truncate text-xs text-white/75" title={entry.dramaName}>{entry.dramaName}</p>
          {images.length > 1 && (
            <div role="group" aria-label={t('media.library.setImages')}
              className="flex min-w-0 gap-2 overflow-x-auto p-1">
              {images.map(({ url, label }, index) => (
                <button key={url} type="button" aria-pressed={active === index}
                  onClick={() => select(index)}
                  className="grid w-20 shrink-0 gap-1 rounded-lg border border-transparent bg-white/20 p-1 text-xs first:ms-auto last:me-auto hover:bg-white/35 aria-pressed:border-white">
                  <img src={url} alt="" className="aspect-[4/3] w-full rounded-sm object-contain" />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    />
  )
}

function DirectoryCard({ directory, entries, onOpen }: {
  directory: MediaDirectory
  entries: readonly MediaEntry[]
  onOpen(): void
}) {
  const { t } = useTranslation()
  const [first, ...additional] = entries.slice(0, 4)
  return (
    <button type="button" className={cardClass} onClick={onOpen}>
      <span className={cn(directoryCoverClass, additional.length ? 'grid-rows-[minmax(0,1fr)_26%] gap-1' : 'grid-rows-1')}>
        {first?.members.length ? (
          <MediaCover entry={first} className="size-full min-h-0 rounded-md" />
        ) : (
          <span className="grid place-items-center text-muted-foreground"><FolderSimple className="size-7" /></span>
        )}
        {additional.length > 0 && (
          <span className="grid min-h-0 auto-cols-fr grid-flow-col gap-1">
            {additional.map((entry) => (
              <MediaCover key={entry.id} entry={entry} className="size-full min-h-0 rounded-md" />
            ))}
          </span>
        )}
      </span>
      <span className="mt-2 block break-words text-sm font-medium">{directoryName(directory, t)}</span>
      <span className="block text-xs text-muted-foreground">{t('media.library.assetCount', { count: entries.length })}</span>
    </button>
  )
}

function MediaEntryCard({ entry, selected, onSelect, onPreview, onDelete }: {
  entry: MediaEntry
  selected: boolean | undefined
  onSelect(): void
  onPreview(origin: ImagePreviewOrigin): void
  onDelete(trigger: HTMLButtonElement): void
}) {
  const { t } = useTranslation()
  const content = (
    <>
      <span className={cn(assetCoverClass, selected && 'ring-2 ring-primary',
        selected !== undefined && 'group-has-focus-visible:ring-2 group-has-focus-visible:ring-ring')}>
        <MediaCover entry={entry} className="size-full rounded-none" />
        {entry.members.length > 1 && (
          <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md bg-background px-2 py-1 text-xs">
            <Images className="size-3.5" />{t('media.library.imageCount', { count: entry.members.length })}
          </span>
        )}
      </span>
      <span className="mt-2 block break-words text-sm font-medium">{entry.title}</span>
    </>
  )

  if (selected !== undefined) {
    return (
      <label className={cn(cardClass, 'relative cursor-pointer')}>
        <input type="checkbox" checked={selected} onChange={onSelect}
          aria-label={t('media.library.selectEntry', { title: entry.title })}
          className="absolute top-2 right-2 z-10 size-5 cursor-pointer accent-primary" />
        {content}
      </label>
    )
  }

  const deleteLabel = t('media.library.deleteEntry', { title: entry.title })
  return (
    <div className="group/card relative min-w-0">
      <button type="button" className={cn(cardClass, 'w-full')} aria-haspopup="dialog"
        onClick={(event) => onPreview({ image: event.currentTarget.querySelector('img'), trigger: event.currentTarget })}>
        {content}
      </button>
      <Button variant="ghost" size="icon" aria-haspopup="dialog" aria-label={deleteLabel} title={deleteLabel}
        className={cn('absolute top-2 right-2 bg-background shadow-sm dark:bg-background',
          'pointer-fine:opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100', destructiveActionClassName)}
        onClick={(event) => onDelete(event.currentTarget)}>
        <Trash />
      </Button>
    </div>
  )
}

export function MediaLibraryView() {
  const { t } = useTranslation()
  const [data, setData] = useState<{ directories: MediaDirectory[]; entries: MediaEntry[] } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [revision, setRevision] = useState(0)
  const [view, setView] = useState<'assets' | 'directories'>('assets')
  const [directoryId, setDirectoryId] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | 'single' | 'set'>('all')
  const [search, setSearch] = useState('')
  const [preview, setPreview] = useState<{ entry: MediaEntry; origin: ImagePreviewOrigin } | null>(null)
  const [editor, setEditor] = useState<'create' | 'manage' | null>(null)
  const [selection, setSelection] = useState<Set<string> | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)
  const [deleteResult, setDeleteResult] = useState<MediaDeletionResult | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    void loadMediaLibrary(controller.signal, 'all').then((result) => {
      if (!controller.signal.aborted) setData(result)
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause)
    })
    return () => controller.abort()
  }, [revision])

  const reload = () => { setError(null); setRevision((current) => current + 1) }
  const loading = !data && !error
  const directory = data?.directories.find(({ id }) => id === directoryId)
  const directoryList = view === 'directories' && directoryId === null
  const entries = data?.entries ?? []
  const inDirectory = directoryId ? entries.filter((entry) => entry.directoryIds.includes(directoryId)) : entries
  const query = search.trim().toLowerCase()
  const visible = inDirectory.filter((entry) =>
    (filter === 'all' || (filter === 'set' ? entry.members.length > 1 : entry.members.length === 1))
     && `${entry.title} ${entry.dramaName}`.toLowerCase().includes(query))
  const selectedEntries = selection ? visible.filter(({ id }) => selection.has(id)) : []

  const switchView = (next: 'assets' | 'directories', nextDirectoryId: string | null = null) => {
    setDeleteResult(null)
    setView(next)
    setDirectoryId(nextDirectoryId)
    setFilter('all')
    setSearch('')
    setSelection(null)
  }
  const closeEditor = () => {
    if (editor === 'manage') reload()
    setEditor(null)
  }
  const clearSelectedEntries = () => {
    setDeleteResult(null)
    setSelection((current) => current?.size ? new Set<string>() : current)
  }
  const toggleSelection = (entryId: string) => {
    setSelection((current) => {
      const next = new Set(current)
      if (!next.delete(entryId)) next.add(entryId)
      return next
    })
  }
  const finishDeletion = (entryIds: readonly string[], result: MediaDeletionResult) => {
    const removed = new Set(entryIds)
    setData((current) => current && { ...current, entries: current.entries.filter(({ id }) => !removed.has(id)) })
    setDeleteResult(result)
    setDeleteTarget(null)
    setSelection(null)
    reload()
  }

  return (
    <div className="min-h-full overflow-auto">
      <section className="w-full px-6 py-9 sm:px-8 xl:px-12">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">{directory ? directoryName(directory, t) : t('media.library.title')}</h1>
            {data ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {directoryList ? t('media.library.directoryCount', { count: data.directories.length })
                  : t('media.library.assetCount', { count: visible.length })}
              </p>
            ) : loading ? (
              <div aria-hidden="true" className="mt-1 flex h-4 items-center motion-safe:animate-pulse">
                <span className="h-2.5 w-16 rounded-full bg-foreground/8" />
              </div>
            ) : null}
          </div>
          {directoryList && <Button variant="outline" onClick={() => setEditor('create')}><Plus />{t('media.library.newDirectory')}</Button>}
          {directory && <Button variant="outline" onClick={() => setEditor('manage')}>{t('media.library.manageDirectory')}</Button>}
        </div>
        <nav aria-label={t('media.library.title')} className="mb-4 flex gap-1.5 border-b pb-2">
          <Button variant={view === 'assets' ? 'secondary' : 'ghost'} aria-current={view === 'assets' ? 'page' : undefined}
            onClick={() => switchView('assets')}>{t('media.library.allAssets')}</Button>
          <Button variant={view === 'directories' ? 'secondary' : 'ghost'} aria-current={view === 'directories' ? 'location' : undefined}
            onClick={() => switchView('directories')}>{t('media.library.directories')}</Button>
        </nav>
        {!!error && (
          <div role="alert" className="mb-4 flex items-center gap-3 text-sm text-destructive">
            <span>{errorText(error, t)}</span>
            <Button variant="outline" size="sm" onClick={reload}>{t('common.retry')}</Button>
          </div>
        )}
        <div role="status">
          {deleteResult && (
            <p className={cn('mb-4 text-sm', deleteResult.failed ? 'text-destructive' : 'text-muted-foreground')}>
              {t('media.library.deleteEntriesResult', deleteResult)}
            </p>
          )}
        </div>
        {!directoryList && (data || loading) && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1.5" role="group" aria-label={t('media.library.format')}>
              {(['all', 'single', 'set'] as const).map((item) => (
                <Button key={item} size="sm" variant={filter === item ? 'secondary' : 'ghost'}
                  disabled={loading} aria-pressed={filter === item} onClick={() => {
                    if (filter === item) return
                    setFilter(item)
                    clearSelectedEntries()
                  }}>
                  {t(`media.library.filters.${item}`)}
                </Button>
              ))}
            </div>
            <div className="flex max-w-full flex-wrap items-center gap-2">
              <Input ref={searchInput} type="search" className="w-56 max-w-full"
                aria-label={t('media.library.search')} placeholder={t('media.library.search')}
                disabled={loading} value={search} onChange={(event) => {
                  setSearch(event.target.value)
                  clearSelectedEntries()
                }} />
              {!selection && visible.length > 0 && (
                <Button size="sm" variant="outline" onClick={() => setSelection(new Set())}>
                  {t('media.library.selectEntries')}
                </Button>
              )}
            </div>
          </div>
        )}
        {!directoryList && selection && (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span aria-live="polite" className="me-auto text-sm text-muted-foreground">
              {t('media.library.selectedEntries', { count: selectedEntries.length })}
            </span>
            <Button size="sm" variant="outline" disabled={selectedEntries.length === visible.length}
              onClick={() => setSelection(new Set(visible.map(({ id }) => id)))}>
              {t('media.library.selectFilteredEntries')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelection(null)}>
              {t('media.library.cancelSelection')}
            </Button>
            <Button size="sm" variant="destructive" aria-haspopup="dialog" disabled={selectedEntries.length === 0}
              onClick={(event) => setDeleteTarget({
                entryIds: selectedEntries.map(({ id }) => id),
                trigger: event.currentTarget,
              })}>
              <Trash />{t('media.library.deleteSelectedEntries')}
            </Button>
          </div>
        )}
        {loading && <MediaCatalogLoading directories={directoryList} />}
        {data && directoryList && (
          <div className={directoryGridClass}>
            {data.directories.map((item) => (
              <DirectoryCard key={item.id} directory={item} entries={entries.filter((entry) => entry.directoryIds.includes(item.id))}
                onOpen={() => switchView('directories', item.id)} />
            ))}
          </div>
        )}
        {data && !directoryList && (visible.length ? (
          <div className={assetGridClass}>
            {visible.map((entry) => (
              <MediaEntryCard key={entry.id} entry={entry} selected={selection?.has(entry.id)}
                onSelect={() => toggleSelection(entry.id)}
                onPreview={(origin) => setPreview({ entry, origin })}
                onDelete={(trigger) => setDeleteTarget({ entryIds: [entry.id], title: entry.title, trigger })} />
            ))}
          </div>
        ) : <p className="py-6 text-sm text-muted-foreground">{t('media.library.empty')}</p>)}
      </section>
      {preview && (preview.entry.kind === 'video'
        ? <MediaVideoPreview entry={preview.entry} trigger={preview.origin.trigger} onClose={() => setPreview(null)} />
        : <MediaImagePreview {...preview} onClose={() => setPreview(null)} />
      )}
      {deleteTarget && (
        <MediaEntriesDeleteDialog
          entryIds={deleteTarget.entryIds}
          title={deleteTarget.title}
          finalFocus={() => deleteTarget.trigger.isConnected ? deleteTarget.trigger : searchInput.current ?? false}
          onClose={() => setDeleteTarget(null)}
          onDeleted={(result) => finishDeletion(deleteTarget.entryIds, result)}
        />
      )}
      {editor && (
        <MediaDirectoryDialog
          {...(editor === 'manage' && directory ? { directory } : {})}
          entries={inDirectory}
          onClose={closeEditor}
          onSaved={(saved) => {
            switchView('directories', saved?.id ?? null)
            setEditor(null)
            reload()
          }}
        />
      )}
    </div>
  )
}
