import { useState } from 'react'
import type { FormEvent } from 'react'
import { artStyleDisplayName, isDramaPrimaryLanguage } from '@dreamloom/script-core'
import type { DramaMedium, DramaPrimaryLanguage } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { MediumIcon } from '@/components/MediumIcon'
import { createDrama } from '../dramas/api.js'
import type { DramaSummary } from '../dramas/api.js'
import { useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'
import { DramaLanguageSelect } from './DramaLanguageSelect.js'
import { useArtStyles } from '../production/art-styles.js'

type CreateDramaDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (drama: DramaSummary) => void
}

export function CreateDramaDialog({ open, onOpenChange, onCreated }: CreateDramaDialogProps) {
  const [name, setName] = useState('')
  const [medium, setMedium] = useState<DramaMedium>('series')
  const [selectedLanguage, setSelectedLanguage] = useState<DramaPrimaryLanguage | null>(null)
  const [style, setStyle] = useState('none')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const { t, i18n } = useTranslation()
  const uiLanguage = i18n.resolvedLanguage ?? i18n.language
  const primaryLanguage = selectedLanguage ?? (isDramaPrimaryLanguage(uiLanguage) ? uiLanguage : 'zh-CN')
  const artStyles = useArtStyles(undefined, open)
  const styleItems = [
    { value: 'none', label: t('production.shootSettings.styles.none.name') },
    ...artStyles.filter(({ archived }) => !archived).map((item) => ({
      value: item.id, label: artStyleDisplayName(item, uiLanguage),
    })),
  ]

  const close = () => {
    setSelectedLanguage(null)
    setStyle('none')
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
      const drama = !styleItems.some(({ value }) => value === style && value !== 'none')
        ? await createDrama(trimmed, medium, primaryLanguage)
        : await createDrama(trimmed, medium, primaryLanguage, {
          artStyle: style,
          initialEpisodeTitle: t('script.episode.newTitle', { n: 1, lng: primaryLanguage }),
        })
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
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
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
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={120}
              autoFocus
            />
          </div>
          <DramaLanguageSelect value={primaryLanguage} onValueChange={setSelectedLanguage} disabled={saving} />
          <div className="space-y-2">
            <label id="new-script-style-label" htmlFor="new-script-style" className="text-sm font-medium">
              {t('dialogs.createDrama.defaultStyle')}
            </label>
            <Select<string> items={styleItems} value={style} onValueChange={(value) => setStyle(value ?? 'none')} disabled={saving}>
              <SelectTrigger id="new-script-style" aria-labelledby="new-script-style-label" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {styleItems.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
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
