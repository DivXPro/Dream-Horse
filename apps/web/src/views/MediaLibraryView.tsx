import { useEffect, useState } from 'react'
import { FolderSimple, Images, Plus, X } from '@phosphor-icons/react'
import { ImagePreview, type ImagePreviewOrigin } from '@/components/ImagePreview.js'
import { Button } from '@/components/ui/button'
import { VideoThumbnail } from '@/components/VideoThumbnail'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CatalogLoading } from '@/components/CatalogLoading'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { cn } from '@/lib/utils'
import { directoryName, loadMediaLibrary, mediaImageUrl } from '../media-library/api.js'
import type { MediaDirectory, MediaEntry } from '../media-library/api.js'
import { MediaDirectoryDialog } from '../media-library/MediaDirectoryDialog.js'

const gridClass = 'grid gap-x-4 gap-y-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr))]'
const cardClass = 'group min-w-0 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring'
const assetCoverClass = 'relative block aspect-[4/3] w-full overflow-hidden rounded-xl bg-muted'
const directoryCoverClass = 'grid aspect-[4/3] w-full overflow-hidden rounded-xl bg-muted'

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

function MediaCatalogLoading({ directories }: { directories: boolean }) {
  const { t } = useTranslation()

  return (
    <CatalogLoading
      label={t('media.library.loading')}
      listLabel={t(directories ? 'media.library.directories' : 'media.library.allAssets')}
      className={gridClass}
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

  const switchView = (next: 'assets' | 'directories', nextDirectoryId: string | null = null) => {
    setView(next)
    setDirectoryId(nextDirectoryId)
    setFilter('all')
    setSearch('')
  }
  const closeEditor = () => {
    if (editor === 'manage') reload()
    setEditor(null)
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
        {!directoryList && (data || loading) && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1.5" role="group" aria-label={t('media.library.format')}>
              {(['all', 'single', 'set'] as const).map((item) => (
                <Button key={item} size="sm" variant={filter === item ? 'secondary' : 'ghost'}
                  disabled={loading} aria-pressed={filter === item} onClick={() => setFilter(item)}>
                  {t(`media.library.filters.${item}`)}
                </Button>
              ))}
            </div>
            <Input type="search" className="max-w-56" aria-label={t('media.library.search')} placeholder={t('media.library.search')}
              disabled={loading} value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
        )}
        {loading && <MediaCatalogLoading directories={directoryList} />}
        {data && directoryList && (
          <div className={gridClass}>
            {data.directories.map((item) => (
              <DirectoryCard key={item.id} directory={item} entries={entries.filter((entry) => entry.directoryIds.includes(item.id))}
                onOpen={() => switchView('directories', item.id)} />
            ))}
          </div>
        )}
        {data && !directoryList && (visible.length ? (
          <div className={gridClass}>
            {visible.map((entry) => (
              <button key={entry.id} type="button" className={cardClass} aria-haspopup="dialog"
                onClick={(event) => setPreview({
                  entry,
                  origin: { image: event.currentTarget.querySelector('img'), trigger: event.currentTarget },
                })}>
                <span className={assetCoverClass}>
                  <MediaCover entry={entry} className="size-full rounded-none" />
                  {entry.members.length > 1 && (
                    <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md bg-background px-2 py-1 text-xs">
                      <Images className="size-3.5" />{t('media.library.imageCount', { count: entry.members.length })}
                    </span>
                  )}
                </span>
                <span className="mt-2 block break-words text-sm font-medium">{entry.title}</span>
              </button>
            ))}
          </div>
        ) : <p className="py-6 text-sm text-muted-foreground">{t('media.library.empty')}</p>)}
      </section>
      {preview && (preview.entry.kind === 'video'
        ? <MediaVideoPreview entry={preview.entry} trigger={preview.origin.trigger} onClose={() => setPreview(null)} />
        : <MediaImagePreview {...preview} onClose={() => setPreview(null)} />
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
