import { useState } from 'react'
import { Cube as Box, Camera, MapPin, Path as Route } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type { CameraStudioApi, LibraryEntry, SceneObjectId, SceneObjectSummary } from '@dreamerbird/camera-studio'
import { Button, destructiveActionClassName } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n'

const kindIcons = { model: Box, camera: Camera, anchor: MapPin, path: Route }

export function SceneTreePanel({
  api,
  objects,
  selectedObjectIds,
  assets = [],
}: {
  api: CameraStudioApi
  objects: SceneObjectSummary[]
  selectedObjectIds: SceneObjectId[]
  assets?: LibraryEntry[]
}) {
  const { t } = useTranslation()
  const [pending, setPending] = useState(false)

  const run = async (action: () => Promise<unknown>, fallbackKey: string) => {
    if (pending) return
    setPending(true)
    try {
      await action()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t(fallbackKey))
    } finally {
      setPending(false)
    }
  }

  const select = (objectId: SceneObjectId) => run(
    () => api.selection.selectObject({ objectId }),
    'stage.sceneTree.selectFailed',
  )

  return (
    <div className="flex h-full flex-col" aria-label={t('stage.sceneTree.panelAria')}>
      <div className="border-b px-3 py-2.5">
        <h2 className="text-sm font-medium">{t('stage.sceneTree.heading')}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{t('stage.sceneTree.objectCount', { count: objects.length })}</p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {objects.length === 0 ? (
          <p className="px-2 py-8 text-center text-xs text-muted-foreground">{t('stage.sceneTree.empty')}</p>
        ) : objects.map((object) => {
          const Icon = kindIcons[object.kind]
          const selected = selectedObjectIds.includes(object.id)
          return (
            <div key={object.id} className="mb-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-pressed={selected}
                disabled={pending}
                onClick={() => void select(object.id)}
                className={cn('w-full justify-start', selected && 'bg-accent text-accent-foreground')}
              >
                <Icon className="text-muted-foreground" />
                <span className="truncate">{object.key}</span>
                <span className="ml-auto text-[10px] text-muted-foreground">
                  {object.mounted ? object.kind : t('stage.sceneTree.failedToLoad')}
                </span>
              </Button>
              {!object.mounted && object.kind === 'model' && (
                <div className="flex items-center gap-1 px-1 pb-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    aria-label={t('stage.sceneTree.retryAria', { name: object.key })}
                    disabled={pending}
                    onClick={() => void run(() => api.models.retry({ objectId: object.id }), 'stage.sceneTree.retryFailed')}
                  >{t('common.retry')}</Button>
                  <select
                    aria-label={t('stage.sceneTree.replaceAria', { name: object.key })}
                    value=""
                    disabled={pending}
                    className="h-6 min-w-0 flex-1 rounded-md border bg-background px-1 text-xs"
                    onChange={(event) => {
                      const assetId = event.target.value
                      if (assetId) void run(
                        () => api.models.replace({ objectId: object.id, assetId }),
                        'stage.sceneTree.replaceFailed',
                      )
                    }}
                  >
                    <option value="">{t('stage.sceneTree.replacePlaceholder')}</option>
                    {assets.filter((entry) => entry.kind === 'model').map((entry) => (
                      <option key={entry.id} value={entry.id}>{entry.name}</option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    aria-label={t('stage.sceneTree.deleteAria', { name: object.key })}
                    className={destructiveActionClassName}
                    disabled={pending}
                    onClick={() => void run(() => api.objects.delete({ objectId: object.id }), 'stage.sceneTree.deleteFailed')}
                  >{t('common.delete')}</Button>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
