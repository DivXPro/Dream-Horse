import { useState } from 'react'
import { Box, Camera, MapPin, Route } from 'lucide-react'
import { toast } from 'sonner'
import type { CameraStudioApi, SceneObjectId, SceneObjectSummary } from '@dreamerbird/camera-studio'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const kindIcons = { model: Box, camera: Camera, anchor: MapPin, path: Route }

export function SceneTreePanel({
  api,
  objects,
  selectedObjectIds,
}: {
  api: CameraStudioApi
  objects: SceneObjectSummary[]
  selectedObjectIds: SceneObjectId[]
}) {
  const [pending, setPending] = useState(false)

  const select = async (objectId: SceneObjectId) => {
    if (pending) return
    setPending(true)
    try {
      await api.selection.selectObject({ objectId })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '选择对象失败')
    } finally {
      setPending(false)
    }
  }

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
            <Button
              key={object.id}
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={selected}
              disabled={pending || !object.mounted}
              onClick={() => void select(object.id)}
              className={cn('mb-0.5 w-full justify-start', selected && 'bg-accent text-accent-foreground')}
            >
              <Icon className="text-muted-foreground" />
              <span className="truncate">{object.key}</span>
              <span className="ml-auto text-[10px] text-muted-foreground">{object.kind}</span>
            </Button>
          )
        })}
      </div>
    </div>
  )
}
