import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { ArrowLeft, FolderSimple, Package, UploadSimple as Upload } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type { ModelPickerProps } from '@dreamerbird/workbench'
import { translate } from '@dreamerbird/workbench/i18n'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { studioLocale } from '../desktopCamera.js'
import { MODEL_IMPORT_ACCEPT } from '../importModels.js'
import { describeModel, modelFolders, type ModelFolder } from '../modelCatalog.js'

export function DreamLoomModelPicker({
  entries,
  getThumbUrl,
  onPlace,
  onDragStart,
  onImport,
  onImportFiles,
  onClose,
}: ModelPickerProps & { onImportFiles?: (files: File[]) => Promise<void> }) {
  const { t, i18n } = useTranslation()
  const locale = studioLocale(i18n.resolvedLanguage ?? i18n.language)
  const catalogText = (key: string, vars?: Record<string, string | number>) => translate(key, vars, locale)
  const [folder, setFolder] = useState<ModelFolder | null>(null)
  const [directoryQuery, setDirectoryQuery] = useState('')
  const [folderQuery, setFolderQuery] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const cancelGesture = useRef<(() => void) | null>(null)
  useEffect(() => () => cancelGesture.current?.(), [])
  const [files, setFiles] = useState<File[]>([])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const models = useMemo(() => entries.map((entry) => ({ entry, ...describeModel(entry, locale) })), [entries, locale])
  const query = folder ? folderQuery : directoryQuery
  const search = query.trim().toLowerCase()
  const searchLabel = catalogText(folder ? 'pg.picker.searchModels' : 'pg.picker.searchFolders')
  const matches = (name: string) => name.toLowerCase().includes(search)
  const modelMatches = ({ entry, label }: (typeof models)[number]) =>
    matches(label) || matches(entry.name) || matches(entry.name.replaceAll('_', ' '))
  const folders = folder ? [] : modelFolders.flatMap((value) => {
    const label = catalogText(`pg.lib.modelGroup.${value}`)
    const items = models.filter((model) => model.folder === value)
    return (items.length > 0 || value === 'imported') && (matches(label) || items.some(modelMatches))
      ? [{ value, label, count: items.length }]
      : []
  })
  const visibleModels = folder ? models.filter((model) => model.folder === folder && modelMatches(model)) : []

  const openFolder = (next: ModelFolder | null) => {
    setFolder(next)
    setFolderQuery('')
    searchInput.current?.focus()
  }

  const startGesture = (event: ReactPointerEvent<HTMLButtonElement>, entry: (typeof models)[number]['entry']) => {
    if (event.button !== 0 || pending) return
    cancelGesture.current?.()
    const { clientX, clientY, pointerId } = event
    const cleanup = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('blur', cleanup)
      cancelGesture.current = null
    }
    const finish = (next: PointerEvent) => {
      if (next.pointerId === pointerId) cleanup()
    }
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId || Math.hypot(next.clientX - clientX, next.clientY - clientY) < 6) return
      cleanup()
      onDragStart(entry)
      onClose()
    }
    cancelGesture.current = cleanup
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('blur', cleanup)
  }

  const importModel = async () => {
    if (files.length === 0 || pending) return
    setPending(true)
    setError(null)
    try {
      if (onImportFiles) {
        await onImportFiles(files)
      } else {
        for (const file of files) await onImport(file)
      }
      if (fileInput.current) fileInput.current.value = ''
      setFiles([])
      openFolder('imported')
    } catch (cause) {
      const text = errorText(cause, t)
      setError(text)
      toast.error(text)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open modal={false} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        overlayClassName="pointer-events-none"
        className="max-h-[85vh] max-w-4xl grid-rows-[auto_minmax(0,1fr)] overflow-hidden"
      >
        <DialogHeader>
          <DialogTitle>{t('stage.modelPicker.title')}</DialogTitle>
          <DialogDescription>{t('stage.modelPicker.description')}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto pr-1">
          <div className="mb-4 flex flex-col gap-2 rounded-xl border bg-muted/30 p-3 sm:flex-row sm:items-center">
            <Input
              ref={fileInput}
              type="file"
              multiple
              accept={MODEL_IMPORT_ACCEPT}
              disabled={pending}
              data-testid="native-model-file-input"
              onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
            />
            <Button
              variant="accent"
              className="shrink-0"
              disabled={files.length === 0 || pending}
              onClick={() => void importModel()}
            >
              <Upload />{pending ? t('stage.modelPicker.importing') : t('stage.modelPicker.importModel')}
            </Button>
          </div>
          {error && <p role="alert" className="mb-3 text-sm text-destructive">{error}</p>}
          <div className="mb-3 flex items-center gap-2">
            {folder && (
              <Button type="button" variant="outline" size="icon" aria-label={catalogText('pg.picker.back')} onClick={() => openFolder(null)}>
                <ArrowLeft />
              </Button>
            )}
            <Input
              ref={searchInput}
              type="search"
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={query}
              onChange={(event) => (folder ? setFolderQuery : setDirectoryQuery)(event.target.value)}
            />
          </div>
          {folder && (
            <h3 className="mb-2 text-sm font-medium">{catalogText(`pg.lib.modelGroup.${folder}`)}</h3>
          )}
          {folders.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              {folders.map(({ value, label, count }) => (
                <Button
                  key={value}
                  type="button"
                  variant="outline"
                  className="h-auto justify-start gap-3 whitespace-normal p-3 text-left"
                  onClick={() => openFolder(value)}
                >
                  <FolderSimple />
                  <span>
                    <span className="block">{label}</span>
                    <span className="block text-xs text-muted-foreground">{catalogText('pg.picker.modelCount', { count })}</span>
                  </span>
                </Button>
              ))}
            </div>
          )}
          {folders.length === 0 && visibleModels.length === 0 && (
            <p role="status" className="py-10 text-center text-sm text-muted-foreground">
              {search || models.length > 0 ? catalogText('pg.picker.noResults') : t('stage.modelPicker.empty')}
            </p>
          )}
          {visibleModels.length > 0 && (
            <div className="grid gap-3 pb-1 sm:grid-cols-2 lg:grid-cols-3">
              {visibleModels.map(({ entry, label }) => {
                const thumbUrl = getThumbUrl(entry)
                return (
                  <button
                    key={entry.id}
                    type="button"
                    disabled={pending}
                    draggable={false}
                    data-testid={`native-model-entry-${entry.id}`}
                    aria-label={t('stage.modelPicker.place', { name: label })}
                    className="flex cursor-grab flex-col gap-2 rounded-xl bg-card p-2 text-left ring-1 ring-foreground/10 hover:ring-foreground/30 focus-visible:outline-2 focus-visible:outline-ring active:cursor-grabbing"
                    onPointerDown={(event) => startGesture(event, entry)}
                    onClick={() => {
                      onPlace(entry)
                      onClose()
                    }}
                  >
                    <div className="grid aspect-video w-full place-items-center overflow-hidden rounded-lg bg-muted">
                      {thumbUrl ? (
                        <img draggable={false} className="size-full object-cover" src={thumbUrl} alt="" />
                      ) : (
                        <Package className="size-8 text-muted-foreground" />
                      )}
                    </div>
                    <span className="max-w-full truncate px-1 text-sm font-medium">{label}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
