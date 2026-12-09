import { useState } from 'react'
import type { FormEvent } from 'react'
import { Rectangle } from '@phosphor-icons/react'
import { DEFAULT_INTERACTIVE_ASPECT_RATIO, InteractiveAspectRatioSchema, isDramaPrimaryLanguage } from '@dreamloom/script-core'
import type { DramaMedium, DramaPrimaryLanguage, InteractiveAspectRatio } from '@dreamloom/script-core'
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
import { DramaArtStylePicker } from './DramaArtStylePicker.js'
import { useArtStyles } from '../production/art-styles.js'
import { useInteractiveLabels } from '../interactive/interactive-labels.js'

type CreateDramaDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (drama: DramaSummary) => void
}

export function CreateDramaDialog({ open, onOpenChange, onCreated }: CreateDramaDialogProps) {
  const [step, setStep] = useState<1 | 2>(1)
  const [name, setName] = useState('')
  const [medium, setMedium] = useState<DramaMedium>('series')
  const [aspectRatio, setAspectRatio] = useState<InteractiveAspectRatio>(DEFAULT_INTERACTIVE_ASPECT_RATIO)
  const [selectedLanguage, setSelectedLanguage] = useState<DramaPrimaryLanguage | null>(null)
  const [style, setStyle] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const { t, i18n } = useTranslation()
  const interactiveLabels = useInteractiveLabels()
  const uiLanguage = i18n.resolvedLanguage ?? i18n.language
  const primaryLanguage = selectedLanguage ?? (isDramaPrimaryLanguage(uiLanguage) ? uiLanguage : 'zh-CN')
  const artStyles = useArtStyles(undefined, open)
  const close = () => {
    setStep(1)
    setAspectRatio(DEFAULT_INTERACTIVE_ASPECT_RATIO)
    setSelectedLanguage(null)
    setStyle('')
    setError(null)
    onOpenChange(false)
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setStep(1)
      setError(t('dialogs.createDrama.nameRequired'))
      return
    }
    if (step === 1) {
      setError(null)
      setStep(2)
      return
    }
    setSaving(true)
    setError(null)
    try {
      const drama = await createDrama(trimmed, medium, primaryLanguage, {
        ...(style && { artStyle: style }),
        ...(medium === 'interactive' ? { aspectRatio } : style ? {
          initialEpisodeTitle: t('script.episode.newTitle', { n: 1, lng: primaryLanguage }),
        } : {}),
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
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('dialogs.createDrama.title')}</DialogTitle>
          <DialogDescription>
            {step === 1 ? t('dialogs.createDrama.description') : t('dialogs.createDrama.styleDescription')}
          </DialogDescription>
        </DialogHeader>
        <ol className="flex items-center gap-2 text-xs text-muted-foreground" aria-label={t('dialogs.createDrama.sectionLabel')}>
          {([
            { value: 1, label: t('dialogs.createDrama.stepBasics') },
            { value: 2, label: t('dialogs.createDrama.stepStyle') },
          ] as const).map((item, index) => {
            const active = step === item.value
            return (
              <li key={item.value} className="flex min-w-0 items-center gap-2" aria-current={active ? 'step' : undefined}>
                {index > 0 && <span aria-hidden="true" className="h-px w-5 bg-border" />}
                <span
                  className={cn(
                    'flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium',
                    active ? 'border-foreground/25 bg-muted text-foreground' : 'border-border',
                  )}
                >
                  {item.value}
                </span>
                <span className={cn('truncate', active && 'font-medium text-foreground')}>{item.label}</span>
              </li>
            )
          })}
        </ol>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          {step === 1 ? (
            <>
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
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{t('dialogs.createDrama.mediumLabel')}</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                  {([
                    { value: 'series', label: t('dialogs.createDrama.mediumSeries') },
                    { value: 'film', label: t('dialogs.createDrama.mediumFilm') },
                    { value: 'interactive', label: t('shell.dramas.interactive') },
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
                  {medium === 'interactive'
                    ? t('dialogs.createDrama.mediumInteractiveHint')
                    : medium === 'film'
                      ? t('dialogs.createDrama.mediumFilmHint')
                      : t('dialogs.createDrama.mediumSeriesHint')}
                </p>
              </fieldset>
              {medium === 'interactive' && (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">{interactiveLabels.aspectRatio}</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {InteractiveAspectRatioSchema.options.map((ratio) => {
                      const selected = ratio === aspectRatio
                      const portrait = ratio === '9:16'
                      return (
                        <button key={ratio} type="button" aria-pressed={selected} onClick={() => setAspectRatio(ratio)}
                          className={cn(
                            'flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm transition-colors',
                            selected
                              ? 'border-foreground/25 bg-muted text-foreground'
                              : 'border-border bg-background text-muted-foreground hover:text-foreground',
                          )}>
                          <Rectangle aria-hidden="true" weight={selected ? 'fill' : 'light'}
                            className={cn('size-5 shrink-0', portrait && 'rotate-90')} />
                          {t(portrait ? 'production.shootSettings.direction.portrait' : 'production.shootSettings.direction.landscape')}
                          <span className="ml-auto tabular-nums">{ratio}</span>
                        </button>
                      )
                    })}
                  </div>
                </fieldset>
              )}
            </>
          ) : (
            <DramaArtStylePicker value={style} onChange={setStyle} styles={artStyles} disabled={saving} />
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={step === 1 ? close : () => { setError(null); setStep(1) }}
              disabled={saving}
            >
              {step === 1 ? t('common.cancel') : t('dialogs.createDrama.back')}
            </Button>
            <Button type="submit" variant="accent" disabled={saving || !name.trim()}>
              {saving
                ? t('dialogs.createDrama.creating')
                : step === 1
                  ? t('dialogs.createDrama.next')
                  : t('dialogs.createDrama.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
