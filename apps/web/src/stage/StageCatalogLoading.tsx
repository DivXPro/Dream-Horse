import { CatalogLoading } from '@/components/CatalogLoading'
import { sceneCardClass, sceneGridClass } from './StageSceneCard.js'

export function StageCatalogLoading({ label, listLabel, variant }: {
  label: string
  listLabel: string
  variant: 'global-scene' | 'drama-scene' | 'model'
}) {
  const isModel = variant === 'model'
  const titleWidths = ['w-3/5', 'w-2/3', 'w-1/2', 'w-3/4']

  return (
    <CatalogLoading label={label} listLabel={listLabel} className={isModel ? undefined : sceneGridClass}>
      {titleWidths.slice(0, variant === 'drama-scene' ? 3 : 4).map((titleWidth) => (
        <div
          key={titleWidth}
          aria-hidden="true"
          className={isModel ? 'min-w-0 rounded-xl border bg-card p-4' : sceneCardClass}
        >
          <div className="motion-safe:animate-pulse">
            {isModel
              ? <div className="mb-3 size-5 rounded-sm bg-foreground/10" />
              : <div className="aspect-video bg-muted" />}
            <div className={isModel ? undefined : 'px-4 py-3.5'}>
              <div className="flex h-6 items-center">
                <div className={`h-3.5 rounded-full bg-foreground/10 ${titleWidth}`} />
              </div>
              {!isModel && (
                <div className="mt-1 flex h-5 items-center">
                  <div className="h-2.5 w-28 rounded-full bg-foreground/6" />
                </div>
              )}
            </div>
            {variant === 'global-scene' && <div className="mx-4 mb-4 h-7 rounded-md border bg-foreground/3" />}
            {isModel && <div className="mt-4 h-7 rounded-md border bg-foreground/3" />}
          </div>
        </div>
      ))}
    </CatalogLoading>
  )
}
