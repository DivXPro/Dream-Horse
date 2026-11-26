import { useState } from 'react'
import { Package, UploadSimple as Upload } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type { ModelPickerProps } from '@dreamerbird/camera-studio'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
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

export function DreamLoomModelPicker({
  entries,
  getThumbUrl,
  onPlace,
  onDragStart,
  onImport,
  onImportFiles,
  onClose,
}: ModelPickerProps & { onImportFiles?: (files: File[]) => Promise<void> }) {
  const { t } = useTranslation()
  const [files, setFiles] = useState<File[]>([])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
      setFiles([])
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
              type="file"
              multiple
              accept=".glb,.gltf,.bin,image/*"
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
          {entries.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">{t('stage.modelPicker.empty')}</p>
          ) : (
            <div className="grid gap-3 pb-1 sm:grid-cols-2 lg:grid-cols-3">
              {entries.map((entry) => {
                const thumbUrl = getThumbUrl(entry)
                return (
                  <Card
                    key={entry.id}
                    size="sm"
                    draggable={!pending}
                    data-testid={`native-model-entry-${entry.id}`}
                    className="cursor-grab active:cursor-grabbing"
                    onDragStart={(event) => {
                      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy'
                      onDragStart(entry)
                    }}
                    onDragEnd={onClose}
                  >
                    <CardHeader>
                      <div className="mb-1 grid aspect-video place-items-center overflow-hidden rounded-lg bg-muted">
                        {thumbUrl ? (
                          <img className="size-full object-cover" src={thumbUrl} alt={t('stage.modelPicker.thumbnailAlt', { name: entry.name })} />
                        ) : (
                          <Package className="size-8 text-muted-foreground" />
                        )}
                      </div>
                      <CardTitle className="truncate">{entry.name}</CardTitle>
                      <CardDescription className="flex items-center gap-2">
                        <Badge variant="secondary">{entry.rig}</Badge>
                        <span>{t('stage.modelPicker.vertexCount', { count: entry.vertexCount.toLocaleString() })}</span>
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="text-xs text-muted-foreground">
                      {t('stage.modelPicker.placeHint')}
                    </CardContent>
                    <CardFooter>
                      <Button
                        variant="accent"
                        className="w-full"
                        size="sm"
                        disabled={pending}
                        onClick={() => {
                          onPlace(entry)
                          onClose()
                        }}
                      >
                        {t('stage.modelPicker.place', { name: entry.name })}
                      </Button>
                    </CardFooter>
                  </Card>
                )
              })}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
