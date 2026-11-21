import { resolveInlineMentionText } from '@dreamloom/script-core'
import type { Character, EntityDictionary, InlineMention, Set, Prop, Shot } from '@dreamloom/script-core'
import { characterLookAssetId } from '../entities/character-look.js'

function pushCharacterReferences(
  character: Character,
  push: (assetId: string | undefined, label: string) => void,
): void {
  push(character.avatarAssetId, `角色「${character.name}」形象图`)
  push(characterLookAssetId(character, 'reference'), `角色「${character.name}」定妆照`)
}

/**
 * 分镜类生图的参考图收集:布景主图 → 多视角图 → 俯视布局图,其后按出场顺序每角色形象图 → 定妆照;
 * labels 与 ids 严格同序(brief.references 的「参考图N」说明按此对齐)。
 * 超过 maxReferences 的候选按优先级丢弃(openai 只收 3 张,seedream/imagen 14)。
 */
export function collectSetReferences(
  set: Set | null,
  maxReferences: number = Number.POSITIVE_INFINITY,
): { ids: string[]; labels: string[]; note?: string } {
  const ids: string[] = []
  const labels: string[] = []
  const push = (assetId: string | undefined, label: string) => {
    if (assetId === undefined || ids.length >= maxReferences) return
    ids.push(assetId)
    labels.push(label)
  }
  if (set) push(set.imageAssetId, `布景「${set.name}」堪景图`)
  let hasMultiViewReference = false
  if (set) {
    const previousCount = ids.length
    push(set.multiViewAssetId, `布景「${set.name}」多视角图(空间结构与机位关系参考)`)
    hasMultiViewReference = ids.length > previousCount
  }
  if (set) push(set.topViewAssetId, `布景「${set.name}」俯视布局图(平面结构与动线参考)`)
  return {
    ids,
    labels,
    ...(hasMultiViewReference
      ? { note: '布景多视角图仅作空间参考；输出一个单一镜头画面，不要生成多宫格或多视角拼图。' }
      : {}),
  }
}

export function collectStoryboardReferences(
  set: Set | null,
  characters: readonly Character[],
  maxReferences: number = Number.POSITIVE_INFINITY,
): { ids: string[]; labels: string[]; note?: string } {
  const setRefs = collectSetReferences(set, maxReferences)
  const ids = [...setRefs.ids]
  const labels = [...setRefs.labels]
  const push = (assetId: string | undefined, label: string) => {
    if (assetId === undefined || ids.length >= maxReferences) return
    ids.push(assetId)
    labels.push(label)
  }
  for (const character of characters) {
    push(character.avatarAssetId, `角色「${character.name}」形象图`)
    push(characterLookAssetId(character, 'reference'), `角色「${character.name}」定妆照`)
  }
  return { ids, labels, ...(setRefs.note !== undefined ? { note: setRefs.note } : {}) }
}

/**
 * 制片一卷的显性参考集合 = 画布可见实体,按画布顺序
 * 布景(堪景/多视角/俯视) → 角色(形象/定妆) → 道具(设定图)。
 * 两种模式共用:智能补全只在此集合之外由 Agent 补充,显性部分始终锚定。
 * 超过 maxReferences 按顺序截断并标记 truncated;labels 与 ids 严格同序。
 */
export function collectRollReferences(args: {
  references: { sets: Set[]; characters: Character[]; props: Prop[] }
  extraImages?: readonly { assetId: string; label: string }[]
  maxReferences?: number
}): { ids: string[]; labels: string[]; note?: string; truncated: boolean } {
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
    push(set.imageAssetId, `布景「${set.name}」堪景图`)
    push(set.multiViewAssetId, `布景「${set.name}」多视角图(空间结构与机位关系参考)`, true)
    push(set.topViewAssetId, `布景「${set.name}」俯视布局图(平面结构与动线参考)`)
  }
  for (const character of args.references.characters) {
    pushCharacterReferences(character, push)
  }
  for (const prop of args.references.props) {
    push(prop.imageAssetId, `道具「${prop.name}」设定图`)
  }
  for (const extra of args.extraImages ?? []) {
    push(extra.assetId, extra.label)
  }
  return {
    ids,
    labels,
    ...(hasMultiViewReference
      ? { note: '布景多视角图仅作空间参考；输出一个单一镜头画面，不要生成多宫格或多视角拼图。' }
      : {}),
    truncated,
  }
}

/**
 * 分镜生图参考:显式连入的图片、画布布景卡(堪景/多视角/俯视),当镜 @ 的角色/道具
 * 按 mention 顺序在后;按 assetId 去重,总计不超过模型上限。
 */
export function collectProductionShotReferences(args: {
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
  const references = new Map<string, string>()
  const characters = new Map<string, string>()
  const multiViewAssetIds = new Set<string>()
  const push = (assetId: string | undefined, label: string) => {
    if (assetId === undefined || references.has(assetId)) return false
    references.set(assetId, label)
    return true
  }
  for (const image of extraImages ?? []) {
    push(image.assetId, image.label)
  }
  for (const set of sets) {
    push(set.imageAssetId, `布景「${set.name}」堪景图`)
    if (set.multiViewAssetId !== undefined) {
      multiViewAssetIds.add(set.multiViewAssetId)
    }
    push(
      set.multiViewAssetId,
      `布景「${set.name}」多视角图(空间结构与机位关系参考)`,
    )
    push(set.topViewAssetId, `布景「${set.name}」俯视布局图(平面结构与动线参考)`)
  }
  const ordered = [...(mentions ?? [])].sort((a, b) => a.index - b.index)
  for (const mention of ordered) {
    if ('characterId' in mention) {
      if (characters.has(mention.characterId)) continue
      const character = dictionary.getCharacter(mention.characterId)
      if (!character) continue
      characters.set(character.id, character.name)
      pushCharacterReferences(character, push)
    } else {
      const prop = dictionary.getProp(mention.propId)
      if (prop) push(prop.imageAssetId, `道具「${prop.name}」设定图`)
    }
  }
  const selected = [...references].slice(0, maxReferences)
  const hasMultiViewReference = selected.some(([assetId]) => multiViewAssetIds.has(assetId))
  return {
    ids: selected.map(([assetId]) => assetId),
    labels: selected.map(([, label]) => label),
    characters: [...characters.values()],
    truncated: references.size > maxReferences,
    ...(hasMultiViewReference
      ? { note: '布景多视角图仅作空间参考；输出一个单一镜头画面，不要生成多宫格或多视角拼图。' }
      : {}),
  }
}

/** 镜头的出场角色:按 mention 在描述里的出现顺序去重。 */export function shotMentionedCharacters(shot: Shot, dictionary: EntityDictionary): Character[] {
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
