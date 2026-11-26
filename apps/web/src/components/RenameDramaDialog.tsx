import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'
import { renameDrama } from '../dramas/api.js'
import type { DramaSummary } from '../dramas/api.js'
import { useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'

type RenameDramaDialogProps = {
  drama: DramaSummary | null
  onOpenChange: (open: boolean) => void
  onRenamed: (drama: DramaSummary) => void
}

export function RenameDramaDialog({ drama, onOpenChange, onRenamed }: RenameDramaDialogProps) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const { t } = useTranslation()

  useEffect(() => {
    setName(drama?.name ?? '')
    setError(null)
    setSaving(false)
  }, [drama])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!drama) return
    const trimmed = name.trim()
    if (!trimmed) {
      setError(t('dialogs.renameDrama.nameRequired'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      const updated = await renameDrama(drama.id, trimmed)
      onRenamed(updated)
      onOpenChange(false)
    } catch (cause) {
      setError(errorText(cause, t))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={drama !== null} onOpenChange={(nextOpen) => { if (!saving) onOpenChange(nextOpen) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('dialogs.renameDrama.title')}</DialogTitle>
          <DialogDescription>{t('dialogs.renameDrama.description')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="rename-script-name" className="text-sm font-medium">{t('dialogs.renameDrama.nameLabel')}</label>
            <Input
              id="rename-script-name"
              className="focus-visible:border-accent-outline"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              autoFocus
              {...NO_SUGGESTIONS}
            />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>{t('common.cancel')}</Button>
            <Button type="submit" variant="accent" disabled={saving || !name.trim()}>{saving ? t('dialogs.renameDrama.saving') : t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
