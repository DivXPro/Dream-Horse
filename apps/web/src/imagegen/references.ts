import { collectStoryboardReferences, composePromptLanguage, preferredCharacterCostume, resolveInlineMentionText, STORYBOARD_PROMPT_TEXT } from '@dreamloom/script-core'
import type { Character, DramaContentLanguage, EntityDictionary, InlineMention, Set, Prop, Shot } from '@dreamloom/script-core'

export { collectStoryboardReferences }

function pushCharacterReferences(
  character: Character,
  push: (assetId: string | undefined, label: string) => void,
  text: typeof STORYBOARD_PROMPT_TEXT[keyof typeof STORYBOARD_PROMPT_TEXT],
): string | undefined {
  push(character.avatarAssetId, text.avatar(character.name))
  const costume = preferredCharacterCostume(character.look?.assets)
  if (costume?.role === 'three_view') {
    push(costume.assetId, text.threeView(character.name))
    return costume.assetId
  }
  push(costume?.assetId, text.styling(character.name))
  return undefined
}

/**
 * 制片一卷的显性参考集合 = 画布可见实体,按画布顺序
 * 布景(堪景/多视角/俯视) → 角色(形象/三视图,旧造型兼容) → 道具(设定图)。
 * 用于视频开拍,智能补全在此集合之外由 Agent 补充。
 * 超过 maxReferences 按顺序截断并标记 truncated;labels 与 ids 严格同序。
 */
export function collectRollReferences(args: {
  references: { sets: Set[]; characters: Character[]; props: Prop[] }
  extraImages?: readonly { assetId: string; label: string }[]
  maxReferences?: number
}): { ids: string[]; labels: string[]; note?: string; truncated: boolean } {
  const text = STORYBOARD_PROMPT_TEXT['zh-CN']
  const maxReferences = args.maxReferences ?? Number.POSITIVE_INFINITY
  const seen = new Set<string>()
  const ids: string[] = []
  const labels: string[] = []
  let truncated = false
  let hasMultiViewReference = false
  const push = (assetId: string | undefined, label: string, multiView = false) => {
    if (assetId === undefined || seen.has(assetId)) return
    if (ids.length >= maxReferences) {
      truncated = true
      return
    }
    seen.add(assetId)
    ids.push(assetId)
    labels.push(label)
    if (multiView) hasMultiViewReference = true
  }
  for (const set of args.references.sets) {
    push(set.imageAssetId, text.set(set.name))
    push(set.multiViewAssetId, text.multiView(set.name), true)
    push(set.topViewAssetId, text.topView(set.name))
  }
  for (const character of args.references.characters) {
    pushCharacterReferences(character, push, text)
  }
  for (const prop of args.references.props) {
    push(prop.imageAssetId, text.prop(prop.name))
  }
  for (const extra of args.extraImages ?? []) {
    push(extra.assetId, extra.label)
  }
  return {
    ids,
    labels,
    ...(hasMultiViewReference ? { note: text.multiViewNote } : {}),
    truncated,
  }
}

/**
 * 分镜生图参考:显式连入的图片、画布布景卡(堪景/多视角/俯视),当镜 @ 的角色/道具
 * 按 mention 顺序在后;按 assetId 去重,总计不超过模型上限。
 */
export function collectProductionShotReferences(args: {
  contentLanguage?: DramaContentLanguage | undefined
  extraImages?: readonly { assetId: string; label: string }[]
  sets: readonly Set[]
  mentions: readonly InlineMention[] | undefined
  dictionary: EntityDictionary
  maxReferences: number
}): {
  ids: string[]
  labels: string[]
  characters: string[]
  truncated: boolean
  note?: string
} {
  const { extraImages, sets, mentions, dictionary, maxReferences } = args
  const text = STORYBOARD_PROMPT_TEXT[composePromptLanguage(args.contentLanguage)]
  const references = new Map<string, string>()
  const characters = new Map<string, string>()
  const multiViewAssetIds = new Set<string>()
  const threeViewAssetIds = new Set<string>()
  const push = (assetId: string | undefined, label: string) => {
    if (assetId === undefined || references.has(assetId)) return false
    references.set(assetId, label)
    return true
  }
  for (const image of extraImages ?? []) {
    push(image.assetId, image.label)
  }
  for (const set of sets) {
    push(set.imageAssetId, text.set(set.name))
    if (set.multiViewAssetId !== undefined) {
      multiViewAssetIds.add(set.multiViewAssetId)
    }
    push(set.multiViewAssetId, text.multiView(set.name))
    push(set.topViewAssetId, text.topView(set.name))
  }
  const ordered = [...(mentions ?? [])].sort((a, b) => a.index - b.index)
  for (const mention of ordered) {
    if ('characterId' in mention) {
      if (characters.has(mention.characterId)) continue
      const character = dictionary.getCharacter(mention.characterId)
      if (!character) continue
      characters.set(character.id, character.name)
      const threeViewAssetId = pushCharacterReferences(character, push, text)
      if (threeViewAssetId !== undefined) threeViewAssetIds.add(threeViewAssetId)
    } else {
      const prop = dictionary.getProp(mention.propId)
      if (prop) push(prop.imageAssetId, text.prop(prop.name))
    }
  }
  const selected = [...references].slice(0, maxReferences)
  const hasMultiViewReference = selected.some(([assetId]) => multiViewAssetIds.has(assetId))
  const hasThreeViewReference = selected.some(([assetId]) => threeViewAssetIds.has(assetId))
  const note = [hasMultiViewReference && text.multiViewNote, hasThreeViewReference && text.threeViewNote].filter(Boolean).join(' ')
  return {
    ids: selected.map(([assetId]) => assetId),
    labels: selected.map(([, label]) => label),
    characters: [...characters.values()],
    truncated: references.size > maxReferences,
    ...(note ? { note } : {}),
  }
}

/** 镜头的出场角色:按 mention 在描述里的出现顺序去重。 */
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
 * 镜头的生图 prompt 文本:description 里的 @角色 是零宽 mention(名字不在
 * 文本中),直接把 description 提交给生图模型会「缺主语」——按 mention 偏移
 * 把角色真名插回去。已删除的角色跳过(名字由参考图说明兜底)。
 */
export function shotPromptText(shot: Shot, dictionary: EntityDictionary): string {
  return resolveInlineMentionText(shot.description, shot.mentions, dictionary, {
    missingCharacter: 'skip',
  })
}
