import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { deleteMediaDirectory, directoryName, removeMediaFromDirectory, saveMediaDirectory } from './api.js'
import type { MediaDirectory, MediaEntry } from './api.js'

export function MediaDirectoryDialog({ directory, entries, onClose, onSaved }: {
  directory?: MediaDirectory
  entries: readonly MediaEntry[]
  onClose(): void
  onSaved(directory: MediaDirectory | null): void
}) {
  const { t } = useTranslation()
  const nameId = useId()
  const [name, setName] = useState(directory ? directoryName(directory, t) : '')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [removed, setRemoved] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const save = async (action: () => Promise<void>) => {
    setSaving(true)
    setError(null)
    try {
      await action()
    } catch (cause) {
      setError(cause)
    } finally {
      setSaving(false)
    }
  }
  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim() || saving) return
    void save(async () => onSaved(await saveMediaDirectory(name.trim(), directory?.id)))
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t(confirmDelete ? 'media.library.deleteDirectory' : directory ? 'media.library.manageDirectory' : 'media.library.newDirectory')}</DialogTitle>
          {directory && <DialogDescription>{directoryName(directory, t)}</DialogDescription>}
        </DialogHeader>
        {confirmDelete && directory ? (
          <>
            <p className="text-sm text-muted-foreground">{t('media.library.deleteDescription')}</p>
            {!!error && <p role="alert" className="text-sm text-destructive">{errorText(error, t)}</p>}
            <DialogFooter>
              <Button variant="outline" disabled={saving} onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</Button>
              <Button variant="destructive" disabled={saving} onClick={() => void save(async () => {
                await deleteMediaDirectory(directory.id)
                onSaved(null)
              })}>{t('common.delete')}</Button>
            </DialogFooter>
          </>
        ) : (
          <form className="grid gap-4" onSubmit={submit}>
            <label htmlFor={nameId} className="grid gap-1.5 text-sm">
              {t('media.library.directoryName')}
              <Input id={nameId} value={name} onChange={(event) => setName(event.target.value)} required maxLength={60} />
            </label>
            {directory && (
              <ul className="divide-y">
                {entries.filter(({ id }) => !removed.includes(id)).map((entry) => (
                  <li key={entry.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0 truncate text-sm">{entry.title}</span>
                    <Button type="button" variant="ghost" size="sm" disabled={saving}
                      onClick={() => void save(async () => {
                        await removeMediaFromDirectory(directory.id, entry.id)
                        setRemoved((current) => [...current, entry.id])
                      })}>
                      {t('media.library.removeFromDirectory')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {!!error && <p role="alert" className="text-sm text-destructive">{errorText(error, t)}</p>}
            <DialogFooter>
              {directory && (
                <Button type="button" variant="ghost" disabled={saving}
                  onClick={() => { setError(null); setConfirmDelete(true) }}>
                  {t('media.library.deleteDirectory')}
                </Button>
              )}
              <Button type="button" variant="outline" disabled={saving} onClick={onClose}>{t('common.cancel')}</Button>
              <Button type="submit" variant="accent" disabled={saving || !name.trim()}>{t('common.save')}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
