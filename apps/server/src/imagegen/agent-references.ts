/**
 * Agent 生图参考合并:锚定参考(机械模式 body 原有)优先,Agent 检索结果为
 * 增量补充;按 assetId 去重(先出现者胜出),id 与标签同步截断保持同序——
 * 与 generate_storyboard_image 的 push() 截断约定一致。
 */
export type CollectedReference = { assetId: string; label: string }

export function mergeAgentReferences(args: {
  anchorAssetIds: string[]
  anchorLabels: string[]
  collected: CollectedReference[]
  maxReferences: number
}): { referenceAssetIds: string[]; referenceLabels: string[] } {
  const seen = new Set<string>()
  const referenceAssetIds: string[] = []
  const referenceLabels: string[] = []
  const push = (assetId: string, label: string) => {
    if (seen.has(assetId) || referenceAssetIds.length >= args.maxReferences) return
    seen.add(assetId)
    referenceAssetIds.push(assetId)
    referenceLabels.push(label)
  }
  args.anchorAssetIds.forEach((id, index) => push(id, args.anchorLabels[index] || '锚定参考图'))
  for (const ref of args.collected) push(ref.assetId, ref.label)
  return { referenceAssetIds, referenceLabels }
}
