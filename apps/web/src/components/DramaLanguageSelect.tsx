import { useId } from 'react'
import { DRAMA_PRIMARY_LANGUAGES, type DramaPrimaryLanguage } from '@dreamloom/script-core'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { LANGUAGE_LABELS, useTranslation } from '@/i18n/index.js'

type DramaLanguageSelectProps = {
  value: DramaPrimaryLanguage | null
  onValueChange: (value: DramaPrimaryLanguage | null) => void
  disabled?: boolean
}

export function DramaLanguageSelect({ value, onValueChange, disabled = false }: DramaLanguageSelectProps) {
  const id = useId()
  const labelId = `${id}-label`
  const { t } = useTranslation()

  return (
    <div className="space-y-2">
      <label id={labelId} htmlFor={id} className="text-sm font-medium">
        {t('dialogs.dramaLanguage.label')}
      </label>
      <Select<DramaPrimaryLanguage>
        items={LANGUAGE_LABELS}
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
      >
        <SelectTrigger id={id} aria-labelledby={labelId} className="w-full">
          <SelectValue placeholder={t('dialogs.dramaLanguage.placeholder')} />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {DRAMA_PRIMARY_LANGUAGES.map((language) => (
            <SelectItem key={language} value={language} lang={language}>
              {LANGUAGE_LABELS[language]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
