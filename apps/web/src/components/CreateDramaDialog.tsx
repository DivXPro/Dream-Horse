import { useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { createDrama } from '../dramas/api.js'
import type { DramaSummary } from '../dramas/api.js'
import { useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'

type CreateDramaDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (drama: DramaSummary) => void
}

export function CreateDramaDialog({ open, onOpenChange, onCreated }: CreateDramaDialogProps) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const { t } = useTranslation()

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setError(t('dialogs.createDrama.nameRequired'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      const drama = await createDrama(trimmed)
      setName('')
      onCreated(drama)
      onOpenChange(false)
    } catch (cause) {
      setError(errorText(cause, t))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!saving) onOpenChange(nextOpen)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('dialogs.createDrama.title')}</DialogTitle>
          <DialogDescription>{t('dialogs.createDrama.description')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="new-script-name" className="text-sm font-medium">
              {t('dialogs.createDrama.nameLabel')}
            </label>
            <Input
              id="new-script-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('dialogs.createDrama.namePlaceholder')}
              maxLength={120}
              autoFocus
            />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={saving || !name.trim()}>
              {saving ? t('dialogs.createDrama.creating') : t('dialogs.createDrama.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
