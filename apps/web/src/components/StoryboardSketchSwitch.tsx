import { useId } from 'react'
import type { SceneId } from '@dreamloom/script-core'
import { PencilSimple } from '@phosphor-icons/react'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { Switch } from '@/components/ui/switch'
import { useTranslation } from '@/i18n/index.js'
import { useAppRuntime } from '../runtime.js'

export function StoryboardSketchSwitch({ sceneId, iconOnly = false }: { sceneId: SceneId; iconOnly?: boolean }) {
  const { session } = useAppRuntime()
  const { t } = useTranslation()
  const id = useId()
  const label = t('storyboard.sketchStyle')
  const enabled = session.isSceneStoryboardSketchEnabled(sceneId)

  if (iconOnly) {
    return (
      <IconTooltipButton
        label={label}
        side="bottom"
        variant={enabled ? 'secondary' : 'outline'}
        size="icon-lg"
        aria-pressed={enabled}
        onClick={() => session.setSceneStoryboardSketch(sceneId, !enabled)}
      >
        <PencilSimple className="size-[18px]" weight={enabled ? 'fill' : 'regular'} />
      </IconTooltipButton>
    )
  }

  return (
    <div className="flex min-h-6 shrink-0 items-center gap-2">
      <label htmlFor={id} className="cursor-pointer whitespace-nowrap text-xs text-muted-foreground">
        {label}
      </label>
      <Switch
        id={id}
        size="sm"
        aria-label={label}
        checked={enabled}
        onCheckedChange={(enabled) => session.setSceneStoryboardSketch(sceneId, enabled)}
      />
    </div>
  )
}
