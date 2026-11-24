import { useId } from 'react'
import type { SceneId } from '@dreamloom/script-core'
import { Switch } from '@/components/ui/switch'
import { useTranslation } from '@/i18n/index.js'
import { useAppRuntime } from '../runtime.js'

export function StoryboardSketchSwitch({ sceneId }: { sceneId: SceneId }) {
  const { session } = useAppRuntime()
  const { t } = useTranslation()
  const id = useId()
  const label = t('storyboard.sketchStyle')

  return (
    <div className="flex min-h-6 shrink-0 items-center gap-2">
      <label htmlFor={id} className="cursor-pointer whitespace-nowrap text-xs text-muted-foreground">
        {label}
      </label>
      <Switch
        id={id}
        size="sm"
        aria-label={label}
        checked={session.isSceneStoryboardSketchEnabled(sceneId)}
        onCheckedChange={(enabled) => session.setSceneStoryboardSketch(sceneId, enabled)}
      />
    </div>
  )
}
