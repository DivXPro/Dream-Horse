import { useState } from 'react'
import type { FormEvent } from 'react'
import { isDramaPrimaryLanguage } from '@dreamloom/script-core'
import type { DramaMedium, DramaPrimaryLanguage } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { MediumIcon } from '@/components/MediumIcon'
import { createDrama } from '../dramas/api.js'
import type { DramaSummary } from '../dramas/api.js'
import { useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'
import { DramaLanguageSelect } from './DramaLanguageSelect.js'

type CreateDramaDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (drama: DramaSummary) => void
}

export function CreateDramaDialog({ open, onOpenChange, onCreated }: CreateDramaDialogProps) {
  const [name, setName] = useState('')
  const [medium, setMedium] = useState<DramaMedium>('series')
  const [selectedLanguage, setSelectedLanguage] = useState<DramaPrimaryLanguage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const { t, i18n } = useTranslation()
  const uiLanguage = i18n.resolvedLanguage ?? i18n.language
  const primaryLanguage = selectedLanguage ?? (isDramaPrimaryLanguage(uiLanguage) ? uiLanguage : 'zh-CN')

  const close = () => {
    setSelectedLanguage(null)
    onOpenChange(false)
  }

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
      const drama = await createDrama(trimmed, medium, primaryLanguage)
      setName('')
      onCreated(drama)
      close()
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
        if (saving) return
        if (nextOpen) onOpenChange(true)
        else close()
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
              className="focus-visible:border-accent-outline"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('dialogs.createDrama.namePlaceholder')}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={120}
              autoFocus
            />
          </div>
          <DramaLanguageSelect value={primaryLanguage} onValueChange={setSelectedLanguage} disabled={saving} />
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('dialogs.createDrama.mediumLabel')}</legend>
            <div className="grid grid-cols-2 gap-2">
              {([
                { value: 'series', label: t('dialogs.createDrama.mediumSeries') },
                { value: 'film', label: t('dialogs.createDrama.mediumFilm') },
              ] as const).map((option) => {
                const selected = medium === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setMedium(option.value)}
                    className={cn(
                      'flex items-center gap-2 rounded-xl border px-3 py-3 text-left text-sm transition-colors',
                      selected
                        ? 'border-foreground/25 bg-muted text-foreground'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <MediumIcon
                      medium={option.value}
                      className="size-5 shrink-0"
                      weight={selected ? 'fill' : 'light'}
                    />
                    {option.label}
                  </button>
                )
              })}
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              {medium === 'film'
                ? t('dialogs.createDrama.mediumFilmHint')
                : t('dialogs.createDrama.mediumSeriesHint')}
            </p>
          </fieldset>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={saving}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="accent" disabled={saving || !name.trim()}>
              {saving ? t('dialogs.createDrama.creating') : t('dialogs.createDrama.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
