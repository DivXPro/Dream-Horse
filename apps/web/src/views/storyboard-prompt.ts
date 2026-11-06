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
  return `请为剧集《${episodeTitle}》中的场景「${sceneHeading}」自动分镜（episodeId: ${episodeId}，sceneId: ${sceneId}）。分镜描述须按剧情、场地和时间写清主要人物的位置与动作，并在画面可见环境中合理补充背景人物的数量、位置和动作；明确无人的镜头不强行添加人物。`
}
