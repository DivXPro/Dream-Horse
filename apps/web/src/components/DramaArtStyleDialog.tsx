import { useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'
import { updateDramaArtStyle, type DramaSummary } from '../dramas/api.js'
import { useArtStyles } from '../production/art-styles.js'
import { DramaArtStylePicker } from './DramaArtStylePicker.js'

type DramaArtStyleDialogProps = {
  drama: DramaSummary
  onClose: () => void
  onSaved: (drama: DramaSummary) => void
}

export function DramaArtStyleDialog({ drama, onClose, onSaved }: DramaArtStyleDialogProps) {
  const [style, setStyle] = useState(drama.artStyle ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { t } = useTranslation()
  const artStyles = useArtStyles(drama.id)
  const canSave = !saving && style !== (drama.artStyle ?? '')

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!canSave) return
    setSaving(true)
    setError(null)
    try {
      const initialEpisodeTitle = t('script.episode.newTitle', { n: 1, lng: drama.primaryLanguage ?? undefined })
      onSaved(await updateDramaArtStyle(drama.id, style, initialEpisodeTitle))
      onClose()
    } catch (cause) {
      setError(errorText(cause, t))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('media.portal.editStyle')}</DialogTitle>
          <DialogDescription>{t('dialogs.createDrama.styleDescription')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <DramaArtStylePicker value={style} onChange={setStyle} styles={artStyles} drama={drama} disabled={saving} />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>{t('common.cancel')}</Button>
            <Button type="submit" variant="accent" disabled={!canSave}>
              {saving ? t('dialogs.dramaArtStyle.saving') : t('common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
