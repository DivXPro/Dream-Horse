import { ArrowUpRight, FilmStrip } from '@phosphor-icons/react'
import type { InteractiveNode } from '@dreamloom/script-core'
import { buttonVariants } from '@/components/ui/button'
import { buildHash } from '../router.js'
import { useAppRuntime } from '../runtime.js'
import { productionRollVideoAssetId } from './interactive-video-source.js'
import { useInteractiveLabels } from './interactive-labels.js'

export type InteractiveVideoFieldProps = {
  node: InteractiveNode
}

export function InteractiveVideoField({ node }: InteractiveVideoFieldProps) {
  const { dramaId, session } = useAppRuntime()
  const labels = useInteractiveLabels()
  const rolls = session.getProductionRollsByScene(node.sceneId)
  const scene = session.getScene(node.sceneId)
  const episodeId = scene?.episodeId ?? rolls[0]?.episodeId
  const production = (rollId?: string) => buildHash({
    name: 'production',
    dramaId,
    ...(episodeId ? { episodeId } : {}),
    sceneId: node.sceneId,
    ...(rollId ? { rollId } : {}),
  })

  return (
    <section aria-label={labels.videoSource} className="grid gap-2 rounded-lg border border-border/75 p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-xs font-medium">{labels.videoSource}</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{labels.productionRollHint}</p>
        </div>
        <a href={production(rolls[0]?.id)} className={buttonVariants({ variant: 'ghost', size: 'xs', className: 'shrink-0' })}>
          <FilmStrip data-icon="inline-start" />{labels.openProduction}
        </a>
      </div>
      {rolls.length > 0 ? (
        <ol aria-label={labels.productionRolls} className="grid gap-1.5">
          {rolls.map((roll, index) => {
            const selected = Boolean(roll.videoSelectedAssetId)
            const playable = Boolean(productionRollVideoAssetId(roll))
            const versions = roll.videoNodes?.length ?? 0
            const status = selected
              ? labels.rollSelectedTake
              : versions > 0
                ? `${versions} ${labels.rollVersions}`
                : labels.rollNoVideo
            const title = roll.name?.trim() || `${labels.volume} ${index + 1}`
            return (
              <li key={roll.id} className="flex min-w-0 items-center gap-2 rounded-md bg-muted/45 px-2 py-1.5">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-background text-[0.625rem] font-medium tabular-nums text-muted-foreground">
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium" title={title}>{title}</span>
                  <span className={selected ? 'text-[0.6875rem] text-emerald-700 dark:text-emerald-400' : 'text-[0.6875rem] text-muted-foreground'}
                    data-playable={playable || undefined}>
                    {status}
                  </span>
                </span>
                <a href={production(roll.id)} aria-label={`${labels.openProduction}: ${title}`}
                  className={buttonVariants({ variant: 'ghost', size: 'icon-xs', className: 'shrink-0 text-muted-foreground' })}>
                  <ArrowUpRight aria-hidden />
                </a>
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="rounded-md border border-dashed px-2.5 py-2 text-xs text-muted-foreground">{labels.noProductionRolls}</p>
      )}
      {node.media?.assetId && (
        <p role="status" className="text-[0.6875rem] leading-relaxed text-muted-foreground">{labels.legacyVideoBinding}</p>
      )}
    </section>
  )
}
