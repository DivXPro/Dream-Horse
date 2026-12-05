import { MagicWand } from '@phosphor-icons/react'
import { autoStoryboardGroupId, type EpisodeId, type SceneProjection } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/index.js'
import { requestAgentPrompt } from '../agent/prompt-request.js'
import { useAppRuntime } from '../runtime.js'
import { buildAutoStoryboardRequestText } from './storyboard-prompt.js'

export function AutoStoryboardButton({ episodeId, scene, size, variant = 'accent', className }: {
  episodeId: EpisodeId
  scene: Pick<SceneProjection, 'sceneId' | 'order'>
  size: 'sm' | 'lg'
  variant?: 'accent' | 'outline'
  className?: string
}) {
  const { session } = useAppRuntime()
  const { t, i18n } = useTranslation()

  const submit = () => {
    const contentLanguage = session.getContentLanguage()
    const promptLanguage =
      contentLanguage === 'zh-CN' || contentLanguage === 'ja' || contentLanguage === 'ru'
        ? contentLanguage
        : contentLanguage
          ? 'en'
          : i18n.language

    requestAgentPrompt({
      ...buildAutoStoryboardRequestText(i18n.getFixedT(promptLanguage)),
      resourceParts: [{
        type: 'data-resource-ref',
        data: {
          role: 'context',
          groupId: autoStoryboardGroupId(scene.sceneId),
          ref: {
            v: 1,
            kind: 'storyboard',
            id: scene.sceneId,
            episodeId,
            sceneId: scene.sceneId,
            snapshot: { label: t('agent.resources.storyboardLabel', { order: scene.order + 1 }) },
          },
        },
      }],
    })
  }

  return (
    <Button
      type="button"
      size={size}
      variant={variant}
      className={className}
      title={t('storyboard.board.autoStoryboardTitle')}
      onClick={submit}
    >
      <MagicWand aria-hidden="true" data-icon="inline-start" />
      {t('storyboard.board.autoStoryboard')}
    </Button>
  )
}
