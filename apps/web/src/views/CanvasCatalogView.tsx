import { useEffect, useState } from 'react'
import { Infinity as InfinityIcon, PencilSimple, Plus } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { useTranslation } from '@/i18n'
import { listCanvases, saveCanvasName, type CanvasSummary } from '../canvas/api.js'
import { buildHash } from '../router.js'
import { SceneNameDialog } from '../stage/SceneNameDialog.js'
import { sceneCardClass, sceneGridClass } from '../stage/StageSceneCard.js'

export function CanvasCatalogView({ onOpen }: { onOpen(id: string): void }) {
  const { t, i18n } = useTranslation()
  const [canvases, setCanvases] = useState<CanvasSummary[]>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [nameDialog, setNameDialog] = useState<'new' | CanvasSummary>()

  useEffect(() => {
    const controller = new AbortController()
    void listCanvases(controller.signal).then((rows) => {
      if (!controller.signal.aborted) setCanvases(rows)
    }, () => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => controller.abort()
  }, [attempt])

  const date = new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium' })
  const renaming = typeof nameDialog === 'object' ? nameDialog : undefined
  return (
    <main className="min-h-0 min-w-0 flex-1 overflow-y-auto" data-testid="canvas-catalog">
      <div className="mx-auto max-w-[108rem] px-5 py-7 sm:px-8 xl:px-12">
        <header className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight">{t('canvas.title')}</h1>
          {canvases?.length === 0 && <p className="mt-1 text-sm text-muted-foreground">{t('canvas.listEmpty')}</p>}
        </header>
        {failed ? (
          <div className="flex items-center gap-3 text-sm">
            <p role="alert">{t('common.error')}</p>
            <Button variant="outline" size="sm" onClick={() => { setFailed(false); setAttempt((value) => value + 1) }}>
              {t('common.retry')}
            </Button>
          </div>
        ) : !canvases ? (
          <p role="status" className="text-sm text-muted-foreground">{t('common.loading')}</p>
        ) : (
          <ul className={sceneGridClass} aria-label={t('canvas.title')}>
            <li className="min-w-0">
              <button
                type="button"
                onClick={() => setNameDialog('new')}
                className="flex size-full min-h-56 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed bg-card/30 text-muted-foreground transition-colors hover:border-accent-action/50 hover:bg-accent-action/5 hover:text-accent-action focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="grid size-11 place-items-center rounded-full border border-accent-action/30 bg-background text-accent-action">
                  <Plus aria-hidden className="size-5" />
                </span>
                <span className="text-sm font-medium">{t('canvas.create')}</span>
              </button>
            </li>
            {canvases.map((canvas) => (
              <li key={canvas.id} className={`${sceneCardClass} relative transition-shadow hover:shadow-md`}>
                <a
                  href={buildHash({ name: 'canvas', canvasId: canvas.id })}
                  className="group block rounded-2xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <span aria-hidden className="grid aspect-video place-items-center bg-muted/60 bg-[radial-gradient(var(--border)_1px,transparent_1px)] bg-size-[16px_16px] bg-center">
                    <InfinityIcon weight="light" className="size-14 text-muted-foreground motion-safe:transition-transform motion-safe:duration-300 group-hover:scale-110" />
                  </span>
                  <span className="block py-3.5 pr-14 pl-4">
                    <span className="block truncate text-base leading-6 font-semibold" title={canvas.name}>{canvas.name}</span>
                    <time className="mt-1 block truncate text-xs leading-5 text-muted-foreground" dateTime={new Date(canvas.createdAt).toISOString()}>
                      {t('media.portal.createdAt', { date: date.format(canvas.createdAt) })}
                    </time>
                  </span>
                </a>
                <IconTooltipButton className="absolute right-3 bottom-5" size="icon-sm" label={t('canvas.rename')} onClick={() => setNameDialog(canvas)}>
                  <PencilSimple />
                </IconTooltipButton>
              </li>
            ))}
          </ul>
        )}
      </div>
      {nameDialog && (
        <SceneNameDialog title={t(renaming ? 'canvas.rename' : 'canvas.create')}
          nameLabel={t('canvas.name')} {...(renaming && { initialName: renaming.name })}
          submitLabel={t(renaming ? 'common.save' : 'stage.views.drama.createSubmit')}
          onClose={() => setNameDialog(undefined)} onSubmit={async (name) => {
            const saved = await saveCanvasName(name, renaming?.id)
            if (renaming) setCanvases((rows) => rows?.map((row) => row.id === saved.id ? saved : row))
            else onOpen(saved.id)
          }} />
      )}
    </main>
  )
}
