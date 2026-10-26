import { useState } from 'react'
import { Box, Camera, MapPin, Route } from 'lucide-react'
import { toast } from 'sonner'
import type { CameraStudioApi, LibraryEntry, SceneObjectId, SceneObjectSummary } from '@dreamerbird/camera-studio'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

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
  const [pending, setPending] = useState(false)

  const run = async (action: () => Promise<unknown>, fallback: string) => {
    if (pending) return
    setPending(true)
    try {
      await action()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : fallback)
    } finally {
      setPending(false)
    }
  }

  const select = (objectId: SceneObjectId) => run(
    () => api.selection.selectObject({ objectId }),
    '选择对象失败',
  )

  return (
    <div className="flex h-full flex-col" aria-label="场景树">
      <div className="border-b px-3 py-2.5">
        <h2 className="text-sm font-medium">场景</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{objects.length} 个对象</p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {objects.length === 0 ? (
          <p className="px-2 py-8 text-center text-xs text-muted-foreground">从工具栏添加模型或几何体</p>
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
                  {object.mounted ? object.kind : '加载失败'}
                </span>
              </Button>
              {!object.mounted && object.kind === 'model' && (
                <div className="flex items-center gap-1 px-1 pb-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    aria-label={`重试 ${object.key}`}
                    disabled={pending}
                    onClick={() => void run(() => api.models.retry({ objectId: object.id }), '模型重试失败')}
                  >重试</Button>
                  <select
                    aria-label={`替换 ${object.key}`}
                    value=""
                    disabled={pending}
                    className="h-6 min-w-0 flex-1 rounded-md border bg-background px-1 text-xs"
                    onChange={(event) => {
                      const assetId = event.target.value
                      if (assetId) void run(
                        () => api.models.replace({ objectId: object.id, assetId }),
                        '模型替换失败',
                      )
                    }}
                  >
                    <option value="">替换…</option>
                    {assets.filter((entry) => entry.kind === 'model').map((entry) => (
                      <option key={entry.id} value={entry.id}>{entry.name}</option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    aria-label={`删除 ${object.key}`}
                    disabled={pending}
                    onClick={() => void run(() => api.objects.delete({ objectId: object.id }), '删除对象失败')}
                  >删除</Button>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
