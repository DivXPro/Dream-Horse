import { FilmScript, Scroll as ScrollText, TreeStructure } from '@phosphor-icons/react'
import type { DramaMedium } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { useAppRuntime } from '../runtime.js'
import { useHashRoute } from '../router.js'
import { setWritingEntry } from '../dramas/api.js'
import type { WritingEntry } from '../dramas/api.js'
import { useTranslation } from '../i18n/index.js'

export function WritingStartView({
  dramaName,
  medium,
}: {
  dramaName: string
  medium: DramaMedium
}) {
  const { dramaId } = useAppRuntime()
  const { navigate } = useHashRoute()
  const { t } = useTranslation()
  const structureEntry: WritingEntry = medium === 'film' ? 'blueprint' : 'outline'

  const choose = (entry: WritingEntry) => {
    void setWritingEntry(dramaId, entry).catch(() => {})
    navigate(entry === 'script'
      ? { name: 'script', dramaId }
      : entry === 'outline'
        ? { name: 'outline', dramaId }
        : { name: 'blueprint', dramaId })
  }

  return (
    <main className="min-h-0 flex-1 overflow-auto" data-testid="writing-start-view">
      <div className="mx-auto flex w-full max-w-5xl flex-col px-8 py-16 lg:py-24">
        <p className="text-xs font-medium tracking-[0.16em] text-muted-foreground uppercase">
          {medium === 'film' ? t('start.filmEyebrow') : t('start.seriesEyebrow')}
          <span className="mx-2 text-border">/</span>
          {dramaName}
        </p>
        <h1 className="mt-5 text-4xl font-semibold tracking-[-0.04em] text-balance">
          {medium === 'film' ? t('start.filmTitle') : t('start.seriesTitle')}
        </h1>
        <p className="mt-4 max-w-2xl text-sm leading-6 text-muted-foreground">
          {medium === 'film' ? t('start.filmDescription') : t('start.seriesDescription')}
        </p>

        <div className="mt-10 grid gap-4 md:grid-cols-2">
          <button
            type="button"
            data-testid="start-script"
            onClick={() => choose('script')}
            className="group flex min-h-64 flex-col rounded-2xl border border-border bg-card p-6 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-md"
          >
            <span className="flex size-11 items-center justify-center rounded-xl border bg-background text-muted-foreground group-hover:text-foreground">
              <ScrollText className="size-5" />
            </span>
            <span className="mt-6 text-lg font-medium">{t('start.directScript')}</span>
            <span className="mt-2 text-sm leading-6 text-muted-foreground">
              {medium === 'film' ? t('start.directScriptFilmHint') : t('start.directScriptSeriesHint')}
            </span>
            <span className="mt-auto pt-8 text-sm font-medium text-foreground">
              {t('start.openBlankScript')} <span aria-hidden>→</span>
            </span>
          </button>

          <button
            type="button"
            data-testid={medium === 'film' ? 'start-blueprint' : 'start-outline'}
            onClick={() => choose(structureEntry)}
            className="group flex min-h-64 flex-col rounded-2xl border border-border bg-card p-6 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-md"
          >
            <span className="flex size-11 items-center justify-center rounded-xl border bg-background text-muted-foreground group-hover:text-foreground">
              {medium === 'film' ? <FilmScript className="size-5" /> : <TreeStructure className="size-5" />}
            </span>
            <span className="mt-6 text-lg font-medium">
              {medium === 'film' ? t('start.buildFilmBlueprint') : t('start.buildSeriesOutline')}
            </span>
            <span className="mt-2 text-sm leading-6 text-muted-foreground">
              {medium === 'film' ? t('start.blueprintHint') : t('start.outlineHint')}
            </span>
            <span className="mt-auto pt-8 text-sm font-medium text-foreground">
              {medium === 'film' ? t('start.openFilmBlueprint') : t('start.openSeriesOutline')}{' '}
              <span aria-hidden>→</span>
            </span>
          </button>
        </div>

        <p className="mt-8 text-xs leading-5 text-muted-foreground">
          {medium === 'film' ? t('start.filmNote') : t('start.seriesNote')}
        </p>
        <div className="mt-8 flex gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => choose('script')}>
            {t('start.skipForNow')}
          </Button>
        </div>
      </div>
    </main>
  )
}
