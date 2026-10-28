export function buildAutoStoryboardPrompt({
  episodeId,
  episodeTitle,
  sceneId,
  sceneHeading,
}: {
  episodeId: string
  episodeTitle: string
  sceneId: string
  sceneHeading: string
}): string {
  return `请为剧集《${episodeTitle}》中的场景「${sceneHeading}」自动分镜（episodeId: ${episodeId}，sceneId: ${sceneId}）。`
}
