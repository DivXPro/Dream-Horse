import { useState } from 'react'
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
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { deleteMediaEntries, type MediaDeletionResult } from './api.js'

export function MediaEntriesDeleteDialog({ entryIds, title, finalFocus, onClose, onDeleted }: {
  entryIds: readonly string[]
  title: string | undefined
  finalFocus(): HTMLElement | false
  onClose(): void
  onDeleted(result: MediaDeletionResult): void
}) {
  const { t } = useTranslation()
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const confirm = async () => {
    if (deleting) return
    setDeleting(true)
    setError(null)
    try {
      onDeleted(await deleteMediaEntries(entryIds))
    } catch (cause) {
      setError(cause)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <AlertDialog open onOpenChange={(open) => { if (!open && !deleting) onClose() }}>
      <AlertDialogContent finalFocus={finalFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('media.library.deleteEntries')}</AlertDialogTitle>
          <AlertDialogDescription>
            {title === undefined
              ? t('media.library.deleteEntriesScope', { count: entryIds.length })
              : t('media.library.deleteEntryScope', { title })}
            {' '}{t('media.library.deleteFilesDescription')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!!error && <p role="alert" className="text-sm text-destructive">{errorText(error, t)}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={deleting} onClick={() => void confirm()}>
            {t(deleting ? 'media.library.deletingEntries' : 'common.delete')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
