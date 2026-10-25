import { useState } from 'react'
import { Box, Circle, Cylinder, Library, Square } from 'lucide-react'
import { toast } from 'sonner'
import type { CameraStudioApi, PrimitiveKind } from '@dreamerbird/camera-studio'
import { Button } from '@/components/ui/button'

const primitives = [
  { kind: 'plane', label: '平面', icon: Square },
  { kind: 'box', label: 'Box', icon: Box },
  { kind: 'sphere', label: '球体', icon: Circle },
  { kind: 'cylinder', label: '圆柱', icon: Cylinder },
] as const

export function PrimitiveToolbar({
  api,
  onOpenModelLibrary,
}: {
  api: CameraStudioApi
  onOpenModelLibrary: () => void
}) {
  const [pending, setPending] = useState(false)

  const create = async (kind: PrimitiveKind) => {
    if (pending) return
    setPending(true)
    try {
      await api.primitives.create({ kind, position: { x: 0, y: 0, z: 0 } })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '添加几何体失败')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex items-center gap-1 rounded-xl border bg-background/95 p-1.5 shadow-sm backdrop-blur" aria-label="添加场景对象">
      {primitives.map(({ kind, label, icon: Icon }) => (
        <Button
          key={kind}
          type="button"
          variant="ghost"
          size="sm"
          disabled={pending}
          data-testid={`add-primitive-${kind}`}
          onClick={() => void create(kind)}
        >
          <Icon />{label}
        </Button>
      ))}
      <div className="mx-0.5 h-5 w-px bg-border" />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        data-testid="open-model-library"
        onClick={onOpenModelLibrary}
      >
        <Library />模型库
      </Button>
    </div>
  )
}
