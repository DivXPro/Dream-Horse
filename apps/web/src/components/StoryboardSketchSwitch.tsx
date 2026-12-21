import type { SceneId } from '@dreamloom/script-core'
import { PencilLine } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import { useAppRuntime } from '../runtime.js'
import { StoryboardToggleSwitch } from './StoryboardToggleSwitch.js'

export function StoryboardSketchSwitch({ sceneId }: { sceneId: SceneId }) {
  const { session } = useAppRuntime()
  const { t } = useTranslation()
  const label = t('storyboard.sketchStyle')
  const enabled = session.isSceneStoryboardSketchEnabled(sceneId)

  return (
    <StoryboardToggleSwitch
      label={label}
      icon={<PencilLine aria-hidden="true" className="size-4 text-muted-foreground" />}
      checked={enabled}
      onCheckedChange={(next) => session.setSceneStoryboardSketch(sceneId, next)}
    />
  )
}
