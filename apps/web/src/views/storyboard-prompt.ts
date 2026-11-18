import type { TFunction } from 'i18next'

export function buildAutoStoryboardPrompt(
  {
    episodeId,
    episodeTitle,
    sceneId,
    sceneHeading,
  }: {
    episodeId: string
    episodeTitle: string
    sceneId: string
    sceneHeading: string
  },
  t: TFunction,
): string {
  return t('storyboard.agent.autoStoryboard', {
    episodeId,
    episodeTitle,
    sceneId,
    sceneHeading,
  })
}
