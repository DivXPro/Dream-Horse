import { resolveInlineMentionText } from '@dreamloom/script-core'
import type { Character, EntityDictionary, Location, Shot } from '@dreamloom/script-core'

/**
 * 分镜类生图的参考图收集:场地主图 → 多视角图 → 俯视布局图,其后按出场顺序每角色形象图 → 定妆照;
 * labels 与 ids 严格同序(brief.references 的「参考图N」说明按此对齐)。
 * 超过 maxReferences 的候选按优先级丢弃(openai 只收 3 张,seedream/imagen 14)。
 */
export function collectLocationReferences(
  location: Location | null,
  maxReferences: number = Number.POSITIVE_INFINITY,
): { ids: string[]; labels: string[]; note?: string } {
  const ids: string[] = []
  const labels: string[] = []
  const push = (assetId: string | undefined, label: string) => {
    if (assetId === undefined || ids.length >= maxReferences) return
    ids.push(assetId)
    labels.push(label)
  }
  if (location) push(location.imageAssetId, `场地「${location.name}」堪景图`)
  let hasMultiViewReference = false
  if (location) {
    const previousCount = ids.length
    push(location.multiViewAssetId, `场地「${location.name}」多视角图(空间结构与机位关系参考)`)
    hasMultiViewReference = ids.length > previousCount
  }
  if (location) push(location.topViewAssetId, `场地「${location.name}」俯视布局图(平面结构与动线参考)`)
  return {
    ids,
    labels,
    ...(hasMultiViewReference
      ? { note: '场地多视角图仅作空间参考；输出一个单一镜头画面，不要生成多宫格或多视角拼图。' }
      : {}),
  }
}

export function collectStoryboardReferences(
  location: Location | null,
  characters: readonly Character[],
  maxReferences: number = Number.POSITIVE_INFINITY,
): { ids: string[]; labels: string[]; note?: string } {
  const locationRefs = collectLocationReferences(location, maxReferences)
  const ids = [...locationRefs.ids]
  const labels = [...locationRefs.labels]
  const push = (assetId: string | undefined, label: string) => {
    if (assetId === undefined || ids.length >= maxReferences) return
    ids.push(assetId)
    labels.push(label)
  }
  for (const character of characters) {
    push(character.avatarAssetId, `角色「${character.name}」形象图`)
    push(character.stylingAssetId, `角色「${character.name}」定妆照`)
  }
  return { ids, labels, ...(locationRefs.note !== undefined ? { note: locationRefs.note } : {}) }
}

/** 镜头的出场人物:按 mention 在描述里的出现顺序去重。 */
export function shotMentionedCharacters(shot: Shot, dictionary: EntityDictionary): Character[] {
  const seen = new Set<string>()
  const ordered = [...(shot.mentions ?? [])].sort((a, b) => a.index - b.index)
  const characters: Character[] = []
  for (const mention of ordered) {
    if (!('characterId' in mention)) continue
    if (seen.has(mention.characterId)) continue
    seen.add(mention.characterId)
    const character = dictionary.getCharacters().find((c) => c.id === mention.characterId)
    if (character) characters.push(character)
  }
  return characters
}

/**
 * 镜头的生图 prompt 文本:description 里的 @人物 是零宽 mention(名字不在
 * 文本中),直接把 description 提交给生图模型会「缺主语」——按 mention 偏移
 * 把人物真名插回去。已删除的人物跳过(名字由参考图说明兜底)。
 */
export function shotPromptText(shot: Shot, dictionary: EntityDictionary): string {
  return resolveInlineMentionText(shot.description, shot.mentions, dictionary, {
    missingCharacter: 'skip',
  })
}
