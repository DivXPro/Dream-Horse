import { useState } from 'react'
import { Cube as Box, Circle, Cylinder, Books as Library, Square } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type { CameraStudioApi, PrimitiveKind } from '@dreamerbird/camera-studio'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n'

type PrimitiveKindLocal = 'plane' | 'box' | 'sphere' | 'cylinder'

const primitives: ReadonlyArray<{ kind: PrimitiveKindLocal; labelKey: `stage.editor.primitives.${PrimitiveKindLocal}`; icon: typeof Box }> = [
  { kind: 'plane', labelKey: 'stage.editor.primitives.plane', icon: Square },
  { kind: 'box', labelKey: 'stage.editor.primitives.box', icon: Box },
  { kind: 'sphere', labelKey: 'stage.editor.primitives.sphere', icon: Circle },
  { kind: 'cylinder', labelKey: 'stage.editor.primitives.cylinder', icon: Cylinder },
]

export function PrimitiveToolbar({
  api,
  onOpenModelLibrary,
}: {
  api: CameraStudioApi
  onOpenModelLibrary: () => void
}) {
  const { t } = useTranslation()
  const [pending, setPending] = useState(false)

  const create = async (kind: PrimitiveKind) => {
    if (pending) return
    setPending(true)
    try {
      await api.primitives.create({ kind, position: { x: 0, y: 0, z: 0 } })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('stage.editor.addPrimitiveFailed'))
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex items-center gap-1 rounded-xl border bg-background/95 p-1.5 shadow-sm backdrop-blur" aria-label={t('stage.editor.toolbarAria')}>
      {primitives.map(({ kind, labelKey, icon: Icon }) => (
        <Button
          key={kind}
          type="button"
          variant="ghost"
          size="sm"
          disabled={pending}
          data-testid={`add-primitive-${kind}`}
          onClick={() => void create(kind)}
        >
          <Icon />{t(labelKey)}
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
        <Library />{t('stage.editor.modelLibrary')}
      </Button>
    </div>
  )
}
