import { useEffect, useRef, useState, type RefObject } from 'react'
import { Check } from '@phosphor-icons/react'
import { VideoThumbnail } from '@/components/VideoThumbnail'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InputClear } from '@/components/ui/input-clear'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { directoryName, loadMediaLibrary, mediaImageUrl } from '@/media-library/api'

export function ProductionMediaPicker({ onImport, onClose, trigger }: {
  onImport(entryId: string, assetId: string, name: string): Promise<void>
  onClose(): void
  trigger: RefObject<HTMLButtonElement | null>
}) {
  const { t } = useTranslation()
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof loadMediaLibrary>>>()
  const [loadError, setLoadError] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState('')
  const [directoryId, setDirectoryId] = useState('')
  const [selectedKey, setSelectedKey] = useState<string>()
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string>()
  const searchInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    void loadMediaLibrary(controller.signal, 'all').then((result) => {
      if (!controller.signal.aborted) setCatalog(result)
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setLoadError(errorText(error, t))
    })
    return () => controller.abort()
  }, [attempt, t])

  const directories = [
    { value: '', label: t('media.library.allAssets') },
    ...(catalog?.directories ?? []).map((directory) => ({ value: directory.id, label: directoryName(directory, t) })),
  ]
  const keyword = query.trim().toLocaleLowerCase()
  const choices = catalog?.entries.flatMap((entry) => {
    if (directoryId && !entry.directoryIds.includes(directoryId)) return []
    return entry.members.flatMap((member, index) => {
      const label = entry.members.length > 1
        ? member.role ? t(`media.library.roles.${member.role}`) : t('media.library.imageNumber', { number: index + 1 })
        : undefined
      const name = label ? `${entry.title} · ${label}` : entry.title
      if (![name, entry.dramaName].some((text) => text.toLocaleLowerCase().includes(keyword))) return []
      return [{ key: `${entry.id}:${member.assetId}`, name, entry, assetId: member.assetId }]
    })
  }) ?? []
  const selected = choices.find(({ key }) => key === selectedKey)

  const importSelected = async () => {
    if (!selected || importing) return
    setImporting(true)
    setImportError(undefined)
    try {
      await onImport(selected.entry.id, selected.assetId, selected.name)
      onClose()
    } catch (error) {
      setImportError(errorText(error, t))
      setImporting(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !importing) onClose() }}>
      <DialogContent initialFocus={searchInput} finalFocus={trigger} className="w-[calc(100%-2rem)] max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('production.media.importLibrary')}</DialogTitle>
        </DialogHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="min-w-36 flex-1">
            <InputClear ref={searchInput} value={query} onChange={setQuery} disabled={importing}
              aria-label={t('media.library.search')} placeholder={t('media.library.search')} />
          </div>
          {directories.length > 1 && (
            <Select items={directories} value={directoryId} onValueChange={(value) => setDirectoryId(value ?? '')} disabled={importing}>
              <SelectTrigger aria-label={t('media.library.directories')} className="max-w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {directories.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
        {loadError ? (
          <div className="flex items-center justify-between gap-3">
            <p role="alert" className="text-sm text-destructive">{loadError}</p>
            <Button variant="outline" onClick={() => { setLoadError(undefined); setAttempt((value) => value + 1) }}>
              {t('common.retry')}
            </Button>
          </div>
        ) : !catalog ? (
          <p role="status" className="py-6 text-center text-sm text-muted-foreground">{t('media.library.loading')}</p>
        ) : choices.length === 0 ? (
          <p role="status" className="py-6 text-center text-sm text-muted-foreground">{t('media.library.empty')}</p>
        ) : (
          <ul className="grid max-h-[50dvh] grid-cols-2 gap-2 overflow-y-auto overscroll-contain p-1 sm:grid-cols-3">
            {choices.map(({ key, assetId, entry, name }) => {
              const active = selected?.key === key
              const src = mediaImageUrl(entry.dramaId, assetId)
              return (
                <li key={key} className="min-w-0">
                  <Button variant="ghost" aria-pressed={active} disabled={importing} onClick={() => {
                    setSelectedKey(key)
                    setImportError(undefined)
                  }} className="relative flex h-auto w-full min-w-0 flex-col items-stretch gap-1 rounded-lg border-border/60 p-1.5 text-start aria-pressed:border-primary aria-pressed:bg-muted">
                    {entry.kind === 'video' ? <VideoThumbnail src={src} lazy /> : (
                      <img src={src} alt="" loading="lazy" className="aspect-video w-full rounded-md bg-muted object-cover" />
                    )}
                    {active && <Check weight="bold" aria-hidden className="absolute end-3 top-3 size-5 rounded-full bg-primary p-0.5 text-primary-foreground" />}
                    <span className="truncate text-xs font-medium" title={name}>{name}</span>
                    <span className="truncate text-xs font-normal text-muted-foreground">{entry.dramaName}</span>
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
        {importError && <p role="alert" className="text-sm text-destructive">{importError}</p>}
        <DialogFooter>
          <DialogClose disabled={importing}>{t('common.cancel')}</DialogClose>
          <Button variant="accent" disabled={!selected || importing} aria-busy={importing} onClick={() => void importSelected()}>
            {t(importing ? 'production.media.savingExport' : 'production.media.importToCanvas')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
