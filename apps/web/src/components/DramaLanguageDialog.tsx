import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { DramaPrimaryLanguage } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'
import { updateDramaPrimaryLanguage, type DramaSummary } from '../dramas/api.js'
import { DramaLanguageSelect } from './DramaLanguageSelect.js'

type DramaLanguageDialogProps = {
  drama: Pick<DramaSummary, 'id' | 'primaryLanguage'> | null
  onClose: () => void
  onSaved: (drama: DramaSummary) => void
}

export function DramaLanguageDialog({ drama, onClose, onSaved }: DramaLanguageDialogProps) {
  const [language, setLanguage] = useState<DramaPrimaryLanguage | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { t } = useTranslation()
  const canSave = language !== null && language !== drama?.primaryLanguage && !saving

  useEffect(() => {
    setLanguage(drama?.primaryLanguage ?? null)
    setError(null)
  }, [drama])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!drama || !canSave) return
    setSaving(true)
    setError(null)
    try {
      onSaved(await updateDramaPrimaryLanguage(drama.id, language))
      onClose()
    } catch (cause) {
      setError(errorText(cause, t))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={drama !== null} onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('dialogs.dramaLanguage.title')}</DialogTitle>
          <DialogDescription>{t('dialogs.dramaLanguage.description')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <DramaLanguageSelect value={language} onValueChange={setLanguage} disabled={saving} />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="accent" disabled={!canSave}>
              {saving ? t('dialogs.dramaLanguage.saving') : t('common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
