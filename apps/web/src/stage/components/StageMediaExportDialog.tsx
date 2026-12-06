import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'

export function StageMediaExportDialog({ kind, canvasAdded, onSaveToCanvas, onChooseLibrary, onClose }: {
  kind: 'image' | 'video'
  canvasAdded: () => boolean
  onSaveToCanvas(): Promise<void>
  onChooseLibrary(): void
  onClose(): void
}) {
  const { t } = useTranslation()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const awaitingCanvasSync = canvasAdded()

  async function save(write: () => Promise<void>) {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await write()
      onClose()
    } catch (cause) {
      setError(cause)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent className="z-[60] w-[calc(100%-2rem)]" overlayClassName="z-[55]"
        onKeyDown={(event) => { if (event.key === 'Tab') event.stopPropagation() }}>
        <DialogHeader>
          <DialogTitle>{t(kind === 'image' ? 'production.media.exportImage' : 'production.media.exportVideo')}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-2">
          <Button className="h-auto min-h-9 py-2 whitespace-normal" disabled={saving}
            onClick={() => void save(onSaveToCanvas)}>
            {t(awaitingCanvasSync ? 'common.retry' : 'production.media.exportDestination')}
          </Button>
          {!awaitingCanvasSync && (
            <Button variant="outline" className="h-auto min-h-9 py-2 whitespace-normal" disabled={saving}
              onClick={onChooseLibrary}>
              {t('production.media.exportToLibrary')}
            </Button>
          )}
        </div>
        {saving && <p role="status" className="text-sm text-muted-foreground">{t('production.media.savingMedia')}</p>}
        {!!error && <p role="alert" className="text-sm text-destructive">
          {awaitingCanvasSync ? t('production.media.canvasSavePending') : errorText(error, t)}
        </p>}
        <DialogFooter>
          <DialogClose variant="ghost" disabled={saving}>{t(awaitingCanvasSync ? 'common.close' : 'common.cancel')}</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
