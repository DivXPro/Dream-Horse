import { useEffect, useState } from 'react'
import { FolderSimple, Images, Plus } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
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
const selectedMediaControl = 'text-[color:var(--accent-action,var(--secondary-foreground))]'

function MediaPreview({ entry, onClose }: { entry: MediaEntry; onClose(): void }) {
  const { t } = useTranslation()
  const [active, setActive] = useState(0)
  const member = entry.members[active] ?? entry.members[0]
  if (!member) return null

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-h-[94dvh] w-[calc(100%-2rem)] max-w-3xl overflow-y-auto">
        <DialogHeader className="flex-row items-start justify-between">
          <div className="min-w-0">
            <DialogTitle className="break-words">{entry.title}</DialogTitle>
            <DialogDescription>{entry.dramaName}</DialogDescription>
          </div>
          <DialogClose size="sm">{t('common.close')}</DialogClose>
        </DialogHeader>
        <img src={mediaImageUrl(entry.dramaId, member.assetId)}
          alt={member.role ? t(`media.library.roles.${member.role}`) : entry.title}
          className="block max-h-[66dvh] w-full rounded-lg bg-muted object-contain" />
        {entry.members.length > 1 && (
          <div role="group" aria-label={t('media.library.setImages')}
            className="flex w-full min-w-0 gap-2 overflow-x-auto p-1">
            {entry.members.map((item, index) => {
              const label = item.role ? t(`media.library.roles.${item.role}`) : t('media.library.imageNumber', { number: index + 1 })
              return (
                <button key={item.assetId} type="button" aria-pressed={active === index}
                  onClick={() => setActive(index)}
                  className={cn('grid w-20 shrink-0 gap-1 rounded-lg border bg-background p-1 text-xs first:ms-auto last:me-auto hover:bg-muted',
                    active === index && 'border-accent-ink ring-1 ring-accent-ink')}>
                  <img src={mediaImageUrl(entry.dramaId, item.assetId)} alt=""
                    className="aspect-[4/3] w-full rounded-sm bg-muted object-contain" />
                  <span className="truncate">{label}</span>
                </button>
              )
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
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
  const [preview, setPreview] = useState<MediaEntry | null>(null)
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
            className={view === 'assets' ? selectedMediaControl : undefined}
            onClick={() => switchView('assets')}>{t('media.library.allAssets')}</Button>
          <Button variant={view === 'directories' ? 'secondary' : 'ghost'} aria-current={view === 'directories' ? 'location' : undefined}
            className={view === 'directories' ? selectedMediaControl : undefined}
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
                    className={filter === item ? selectedMediaControl : undefined}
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
                  <button key={entry.id} type="button" className={cardClass} onClick={() => setPreview(entry)}>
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
      {preview && <MediaPreview entry={preview} onClose={() => setPreview(null)} />}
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
