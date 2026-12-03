import { CatalogLoading } from '@/components/CatalogLoading'

export const dramaSceneGridClass = 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3'

export function StageCatalogLoading({ label, listLabel, variant }: {
  label: string
  listLabel: string
  variant: 'global-scene' | 'drama-scene' | 'model'
}) {
  const isModel = variant === 'model'
  const isDramaScene = variant === 'drama-scene'
  const titleWidths = ['w-3/5', 'w-2/3', 'w-1/2', 'w-3/4']

  return (
    <CatalogLoading label={label} listLabel={listLabel} className={isDramaScene ? dramaSceneGridClass : undefined}>
      {titleWidths.slice(0, isDramaScene ? 3 : 4).map((titleWidth) => (
        <div
          key={titleWidth}
          aria-hidden="true"
          className={isModel ? 'min-w-0 rounded-xl border bg-card p-4' : 'min-w-0 rounded-xl border bg-card p-5 shadow-sm'}
        >
          <div className="motion-safe:animate-pulse">
            {isModel
              ? <div className="size-5 rounded-sm bg-foreground/10" />
              : <div className="aspect-video rounded-lg border bg-gradient-to-br from-muted to-background" />}
            <div className={`flex h-6 items-center ${isModel ? 'mt-3' : 'mt-4'}`}>
              <div className={`h-3.5 rounded-full bg-foreground/10 ${titleWidth}`} />
            </div>
            {!isModel && (
              <div className="mt-1 flex h-4 items-center">
                <div className="h-2.5 w-16 rounded-full bg-foreground/6" />
              </div>
            )}
            {!isDramaScene && <div className="mt-4 h-7 rounded-md border bg-foreground/3" />}
          </div>
        </div>
      ))}
    </CatalogLoading>
  )
}
