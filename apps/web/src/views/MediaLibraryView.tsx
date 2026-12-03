import { useEffect, useState } from 'react'
import { FolderSimple, Images, Plus } from '@phosphor-icons/react'
import { ImagePreview, type ImagePreviewOrigin } from '@/components/ImagePreview.js'
import { Button } from '@/components/ui/button'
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

function MediaPreview({ entry, origin, onClose }: { entry: MediaEntry; origin: ImagePreviewOrigin; onClose(): void }) {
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
  const coverMember = first?.members[0]
  return (
    <button type="button" className={cardClass} onClick={onOpen}>
      <span className={cn(directoryCoverClass, additional.length ? 'grid-rows-[minmax(0,1fr)_26%] gap-1' : 'grid-rows-1')}>
        {first && coverMember ? (
          <img src={mediaImageUrl(first.dramaId, coverMember.assetId)} alt="" loading="lazy"
            className="size-full min-h-0 rounded-md object-cover" />
        ) : (
          <span className="grid place-items-center text-muted-foreground"><FolderSimple className="size-7" /></span>
        )}
        {additional.length > 0 && (
          <span className="grid min-h-0 auto-cols-fr grid-flow-col gap-1">
            {additional.map((entry) => (
              <img key={entry.id} src={mediaImageUrl(entry.dramaId, entry.members[0]!.assetId)} alt="" loading="lazy"
                className="size-full min-h-0 rounded-md object-cover" />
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
    void loadMediaLibrary(controller.signal).then((result) => {
      if (!controller.signal.aborted) setData(result)
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause)
    })
    return () => controller.abort()
  }, [revision])

  const reload = () => { setError(null); setRevision((current) => current + 1) }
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
            {data && (
              <p className="mt-1 text-xs text-muted-foreground">
                {directoryList ? t('media.library.directoryCount', { count: data.directories.length })
                  : t('media.library.assetCount', { count: visible.length })}
              </p>
            )}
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
        {!data && !error && <p role="status" className="text-sm text-muted-foreground">{t('media.library.loading')}</p>}
        {data && (directoryList ? (
          <div className={gridClass}>
            {data.directories.map((item) => (
              <DirectoryCard key={item.id} directory={item} entries={entries.filter((entry) => entry.directoryIds.includes(item.id))}
                onOpen={() => switchView('directories', item.id)} />
            ))}
          </div>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1.5" role="group" aria-label={t('media.library.format')}>
                {(['all', 'single', 'set'] as const).map((item) => (
                  <Button key={item} size="sm" variant={filter === item ? 'secondary' : 'ghost'}
                    aria-pressed={filter === item} onClick={() => setFilter(item)}>
                    {t(`media.library.filters.${item}`)}
                  </Button>
                ))}
              </div>
              <Input type="search" className="max-w-56" aria-label={t('media.library.search')} placeholder={t('media.library.search')}
                value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
            {visible.length ? (
              <div className={gridClass}>
                {visible.map((entry) => (
                  <button key={entry.id} type="button" className={cardClass} aria-haspopup="dialog"
                    onClick={(event) => setPreview({
                      entry,
                      origin: { image: event.currentTarget.querySelector('img'), trigger: event.currentTarget },
                    })}>
                    <span className={assetCoverClass}>
                      <img src={mediaImageUrl(entry.dramaId, entry.members[0]!.assetId)} alt="" loading="lazy"
                        className="size-full object-cover" />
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
            ) : <p className="py-6 text-sm text-muted-foreground">{t('media.library.empty')}</p>}
          </>
        ))}
      </section>
      {preview && <MediaPreview {...preview} onClose={() => setPreview(null)} />}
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
