import { Check, Palette, Prohibit } from '@phosphor-icons/react'
import { artStyleDisplayName, BUILT_IN_ART_STYLES, findArtStyle, type ArtStyle } from '@dreamloom/script-core'
import { useTranslation } from '@/i18n/index.js'
import type { DramaSummary } from '../dramas/api.js'
import { artStyleImageUrl } from '../production/style-references.js'

type DramaArtStylePickerProps = {
  value: string
  onChange: (value: string) => void
  styles: readonly ArtStyle[]
  drama?: DramaSummary
  disabled?: boolean
}

export function DramaArtStylePicker({ value, onChange, styles, drama, disabled }: DramaArtStylePickerProps) {
  const { t, i18n } = useTranslation()
  const current = findArtStyle(styles, drama?.artStyle)
  const choices = [
    {
      id: '',
      name: t('production.shootSettings.styles.none.name'),
      description: t('production.shootSettings.styles.none.description'),
      imageUrl: undefined,
    },
    ...(drama?.artStyle && !current ? [{
      id: drama.artStyle, name: drama.artStyleName ?? drama.artStyle, description: '', imageUrl: undefined,
    }] : []),
    ...styles.filter((item) => !item.archived || item.id === current?.id).map((item) => {
      const seed = BUILT_IN_ART_STYLES.find(({ id }) => id === item.id)
      return {
        id: item.id === current?.id ? drama?.artStyle ?? item.id : item.id,
        name: artStyleDisplayName(item, i18n.resolvedLanguage ?? i18n.language),
        description: seed?.description === item.description
          ? t(`production.shootSettings.styles.${item.id}.description`, { defaultValue: item.description })
          : item.description,
        imageUrl: artStyleImageUrl(item.referenceImage),
      }
    }),
  ]

  return (
    <fieldset className="space-y-3" disabled={disabled}>
      <legend className="sr-only">{t('dialogs.createDrama.stepStyle')}</legend>
      <div className="grid max-h-[24rem] grid-cols-2 gap-3 overflow-y-auto overscroll-contain pr-1 sm:grid-cols-3">
        {choices.map((choice) => {
          const selected = value === choice.id
          return (
            <button
              key={choice.id}
              type="button"
              aria-pressed={selected}
              aria-label={choice.id ? undefined : choice.name}
              onClick={() => onChange(choice.id)}
              className="group flex min-w-0 flex-col overflow-hidden rounded-xl border border-border/70 bg-card text-left text-card-foreground outline-none transition-colors hover:border-foreground/35 hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-outline-active aria-pressed:bg-fill-selected aria-pressed:ring-1 aria-pressed:ring-outline-active"
            >
              <span className="relative block w-full overflow-hidden bg-muted">
                {choice.imageUrl ? (
                  <img
                    src={choice.imageUrl}
                    alt=""
                    width={640}
                    height={360}
                    decoding="async"
                    draggable={false}
                    className="aspect-video h-auto w-full object-cover transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none"
                  />
                ) : (
                  <span className="flex aspect-video items-center justify-center text-muted-foreground" aria-hidden="true">
                    {choice.id ? <Palette className="size-6" /> : <Prohibit className="size-6" />}
                  </span>
                )}
                {selected && (
                  <span className="absolute top-2 right-2 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm ring-1 ring-primary-foreground/50">
                    <Check aria-hidden="true" weight="bold" className="size-3" />
                  </span>
                )}
                {choice.id && (
                  <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/85 via-black/55 to-transparent px-2.5 pt-6 pb-2 text-xs leading-tight font-semibold text-white">
                    {choice.name}
                  </span>
                )}
              </span>
              {choice.description && (
                <span className="line-clamp-2 px-2.5 py-2 text-[11px] leading-snug text-muted-foreground">
                  {choice.description}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}
