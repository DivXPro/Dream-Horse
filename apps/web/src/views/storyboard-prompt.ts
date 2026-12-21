import type { TFunction } from 'i18next'

export function buildAutoStoryboardRequestText(t: TFunction): {
  text: string
  textAfterResources: string
} {
  return {
    text: t('storyboard.agent.autoStoryboardAction'),
    textAfterResources: t('storyboard.agent.autoStoryboardInstructions'),
  }
}
