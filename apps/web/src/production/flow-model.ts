import { DEFAULT_ROLL_BUDGET_SEC, productionShotReferenceNodeIds, resolveInlineMentionText } from '@dreamloom/script-core'
import type { Character, EntityDictionary, Set, ProductionFieldNode, ProductionImageNode, ProductionLabelNode, ProductionRoll, ProductionShot, ProductionStageNode, ProductionTextNode, ProductionVideoNode, Prop } from '@dreamloom/script-core'
import { findCardPosition, productionCardSizes, type CanvasBox } from './card-placement.js'

/**
 * The scene flow model (pure): node/edge derivation for the production flow
 * canvas, plus the shoot node's readiness/duration/timeline logic. Kept free
 * of React Flow types so it is unit-testable without a DOM.
 *
 * 布局(输出方向左→右):一个画布只画**当前选中胶片**——素材参考列在最左
 * (布景/角色/道具),胶片节点居中(分镜卡列表 + 时间轴 + 添加分镜),
 * 拍摄节点在最右(就绪清单 + 拍摄设置 + 开拍 + 成片)。素材与胶片节点全部
 * 汇入拍摄节点;胶片的选择与管理在画布上方的胶片卡条(RollStrip)。
 */

export type FlowNodeKind = 'roll' | 'set' | 'character' | 'prop' | 'image' | 'text' | 'label' | 'field' | 'stage' | 'video' | 'shoot'
export type FlowInputKind = 'text' | 'image' | 'character' | 'set' | 'prop'
type ShotReferenceHandle = `image:shot:${string}`
export const STAGE_EXPORT_HANDLE = 'stage-export'
export type FlowTargetHandle = FlowInputKind | 'roll' | ShotReferenceHandle | typeof STAGE_EXPORT_HANDLE

export function shotReferenceHandleId(shotId: ProductionShot['id']): ShotReferenceHandle {
  return `image:shot:${shotId}`
}

export function shotIdForReferenceHandle(handle: string | null | undefined): ProductionShot['id'] | null {
  if (handle?.startsWith('image:shot:')) {
    return handle.slice('image:shot:'.length) as ProductionShot['id']
  }
  return handle?.startsWith('shot:') ? (handle.slice('shot:'.length) as ProductionShot['id']) : null
}

export type FlowNodeModel = {
  /** Asset cards use a kind-prefixed ID, while roll and shoot are singletons. */
  id: string
  kind: FlowNodeKind
  x: number
  y: number
  character?: Character
  prop?: Prop
  image?: ProductionImageNode
  text?: ProductionTextNode
  label?: ProductionLabelNode
  field?: ProductionFieldNode
  parentId?: string
}

export type FlowEdgeModel = {
  id: string
  source: string
  target: string
  /** reference = 素材参考关系(弱样式);main = 胶片汇入拍摄的主线。 */
  kind: 'reference' | 'main' | 'stage-export'
  /** User-created image input connections are editable; model-derived lines are fixed. */
  editable?: boolean
  sourceHandle?: string
  /** 图片节点多类型输入端;素材 → 拍摄的旧连线仍留空。 */
  targetHandle?: FlowTargetHandle
}

export function flowInputKindForNodeId(nodeId: string): FlowInputKind | null {
  const separator = nodeId.indexOf(':')
  if (separator <= 0) return null
  const kind = nodeId.slice(0, separator)
  return kind === 'text' || kind === 'image' || kind === 'character' || kind === 'set' || kind === 'prop'
    ? kind
    : null
}

/** 素材列 x(最左);胶片节点在有素材时右移。 */
const REF_X = 0
const ROLL_X_WITH_REFS = 380
/** A studio preview is as wide as a 16:9 shoot preview. */
const ROLL_X_WITH_STAGE = 640
const ROLL_X_WITH_STAGE_EXPORTS = 1024
const STAGE_EXPORT_GAP = 56
/** 拍摄节点相对胶片节点的横向偏移:760px 胶片宽度 + 40px 间距。 */
const SHOOT_DX = 800
/** 完整实体卡片(图片、描述与操作区)的默认纵向步长,避免相邻卡片重叠。 */
const SET_ROW_DY = 520
const CHARACTER_ROW_DY = 520

export type SceneFlowInput = {
  set: Set | null
  characters: Character[]
  /** 当前选中卷 @到的道具(参考素材列)。 */
  props: Prop[]
  /** 通过画布工具条手动补充的素材实体(与自动推导语义相同,按 id 去重)。 */
  added?: {
    sets?: Set[]
    characters?: Character[]
    props?: Prop[]
  }
  /** 当前选中卷的图片节点(上传或独立文生图)。 */
  imageNodes?: ProductionImageNode[] | undefined
  /** 当前选中卷的文本节点(提示词/备注)。 */
  textNodes?: ProductionTextNode[] | undefined
  labelNodes?: ProductionLabelNode[] | undefined
  fieldNodes?: ProductionFieldNode[] | undefined
  stageNodes?: ProductionStageNode[] | undefined
  videoNodes?: ProductionVideoNode[] | undefined
  /** 显式连到拍摄节点的图片节点 id。 */
  shootReferenceNodeIds?: string[] | undefined
  /** 从拍摄节点断开的自动素材实体节点 id。 */
  shootExcludedNodeIds?: string[] | undefined
  /** 当前选中胶片的分镜(卷内 order 排序),胶片节点内容。 */
  shots: ProductionShot[]
  /** 当前卷合并后的持久化节点坐标(旧场级基线 + 卷级覆盖)。 */
  overrides?: Record<string, { x: number; y: number }> | undefined
  /** 仅从当前卷画布移除的素材节点 id。 */
  hiddenNodeIds?: string[] | undefined
}

/** 当前卷画布上可见的素材实体 = 显性参考(自动带出 + 手动添加,去掉隐藏)。 */
export type RollReferenceEntities = {
  sets: Set[]
  characters: Character[]
  props: Prop[]
}

export function resolveRollReferences(input: {
  set: Set | null
  characters: Character[]
  props: Prop[]
  added?: SceneFlowInput['added']
  hiddenNodeIds?: string[] | undefined
}): RollReferenceEntities {
  const hidden = new Set(input.hiddenNodeIds ?? [])
  const merge = <T extends { id: string }>(
    kind: 'set' | 'character' | 'prop',
    auto: T[],
    added: T[] | undefined,
  ): T[] => {
    const seen = new Set<string>()
    const result: T[] = []
    for (const entity of [...auto, ...(added ?? [])]) {
      if (seen.has(entity.id) || hidden.has(`${kind}:${entity.id}`)) continue
      seen.add(entity.id)
      result.push(entity)
    }
    return result
  }
  return {
    sets: merge('set', input.set ? [input.set] : [], input.added?.sets),
    characters: merge('character', input.characters, input.added?.characters),
    props: merge('prop', input.props, input.added?.props),
  }
}

function stageExportSize(kind: 'image' | 'video') {
  // Still cards display at the source aspect ratio, including portrait renders.
  return kind === 'image' ? { width: productionCardSizes.image.width, height: 620 } : productionCardSizes.video
}

function placeStageExport(
  stage: FlowNodeModel,
  size: Pick<CanvasBox, 'width' | 'height'>,
  occupied: CanvasBox[],
) {
  const x = stage.x + productionCardSizes.stage.width + STAGE_EXPORT_GAP
  const right = occupied.reduce(
    (edge, box) => Math.max(edge, box.x + box.width + STAGE_EXPORT_GAP + size.width),
    x + size.width,
  )
  const top = stage.y - 360
  const preferred = { x, y: stage.y }
  return findCardPosition(
    { x, y: top, width: right - x, height: size.height + 880 },
    size,
    occupied,
    preferred,
  ) ?? { x: right - size.width, y: stage.y }
}

export function buildSceneFlow(input: SceneFlowInput): {
  nodes: FlowNodeModel[]
  edges: FlowEdgeModel[]
} {
  const nodes: FlowNodeModel[] = []
  const edges: FlowEdgeModel[] = []
  const overrides = input.overrides ?? {}
  const fieldNodes: FlowNodeModel[] = []
  const fields = [...(input.fieldNodes ?? [])]
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  const fieldByNodeId = new Map<string, string>()
  for (const [index, field] of fields.entries()) {
    const id = `field:${field.id}`
    fieldNodes.push({
      id,
      kind: 'field',
      x: overrides[id]?.x ?? index * 32,
      y: overrides[id]?.y ?? index * 32,
      field,
    })
    for (const nodeId of field.nodeIds ?? []) {
      if (nodeId !== id) fieldByNodeId.set(nodeId, id)
    }
  }
  const parentIdFor = (nodeId: string): string | undefined => {
    if (nodeId === 'roll' || nodeId === 'shoot' || nodeId.startsWith('field:')) return undefined
    return fieldByNodeId.get(nodeId)
  }
  const attachParent = (node: FlowNodeModel): FlowNodeModel => {
    const parentId = parentIdFor(node.id)
    return parentId ? { ...node, parentId } : node
  }
  nodes.push(...fieldNodes)

  // 素材列:布景(场景主布景 + 手动添加) + 出场角色 + 道具,固定最左;
  // 隐藏与去重由 resolveRollReferences 统一处理,与显性参考集合保持一致。
  const references = resolveRollReferences(input)
  const refNodes: FlowNodeModel[] = []
  for (const [index, loc] of references.sets.entries()) {
    refNodes.push({
      id: `set:${loc.id}`,
      kind: 'set',
      x: overrides[`set:${loc.id}`]?.x ?? REF_X,
      y: overrides[`set:${loc.id}`]?.y ?? index * SET_ROW_DY,
    })
  }
  const characterBaseY = references.sets.length * SET_ROW_DY
  for (const [index, character] of references.characters.entries()) {
    refNodes.push({
      id: `character:${character.id}`,
      kind: 'character',
      x: overrides[`character:${character.id}`]?.x ?? REF_X,
      y: overrides[`character:${character.id}`]?.y ?? characterBaseY + index * CHARACTER_ROW_DY,
      character,
    })
  }
  const propBaseY = characterBaseY + references.characters.length * CHARACTER_ROW_DY
  for (const [index, prop] of references.props.entries()) {
    refNodes.push({
      id: `prop:${prop.id}`,
      kind: 'prop',
      x: overrides[`prop:${prop.id}`]?.x ?? REF_X,
      y: overrides[`prop:${prop.id}`]?.y ?? propBaseY + index * CHARACTER_ROW_DY,
      prop,
    })
  }
  const imageNodes = [...(input.imageNodes ?? [])]
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  const stages = input.stageNodes ?? []
  const stageIds = new Set(stages.map((stage) => stage.id))
  const studioExports = [
    ...imageNodes.map((image) => ({
      id: `image:${image.id}`, kind: 'image' as const, image,
      sourceStageId: image.sourceStageId, createdAt: image.createdAt,
    })),
    ...(input.videoNodes ?? []).map((video) => ({
      id: `video:${video.id}`, kind: 'video' as const,
      sourceStageId: video.sourceStageId, createdAt: video.createdAt,
    })),
  ].filter((item) => item.sourceStageId !== undefined && stageIds.has(item.sourceStageId))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  const exportIds = new Set(studioExports.map((item) => item.id))

  const imageBaseY = propBaseY + references.props.length * CHARACTER_ROW_DY
  const independentImages = imageNodes.filter((image) => !exportIds.has(`image:${image.id}`))
  for (const [index, image] of independentImages.entries()) {
    refNodes.push({
      id: `image:${image.id}`,
      kind: 'image',
      x: overrides[`image:${image.id}`]?.x ?? REF_X,
      y: overrides[`image:${image.id}`]?.y ?? imageBaseY + index * CHARACTER_ROW_DY,
      image,
    })
  }
  const textBaseY = imageBaseY + independentImages.length * CHARACTER_ROW_DY
  const textNodes = [...(input.textNodes ?? [])]
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  for (const [index, text] of textNodes.entries()) {
    refNodes.push({
      id: `text:${text.id}`,
      kind: 'text',
      x: overrides[`text:${text.id}`]?.x ?? REF_X,
      y: overrides[`text:${text.id}`]?.y ?? textBaseY + index * CHARACTER_ROW_DY,
      text,
    })
  }
  const extraCards = [
    ...stages.map((stage) => ({ id: `stage:${stage.id}`, kind: 'stage' as const })),
    ...(input.videoNodes ?? [])
      .filter((video) => !exportIds.has(`video:${video.id}`))
      .map((video) => ({ id: `video:${video.id}`, kind: 'video' as const })),
  ]
  const extraBaseY = textBaseY + textNodes.length * CHARACTER_ROW_DY
  for (const [index, card] of extraCards.entries()) {
    refNodes.push({
      ...card,
      x: overrides[card.id]?.x ?? REF_X,
      y: overrides[card.id]?.y ?? extraBaseY + index * CHARACTER_ROW_DY,
    })
  }
  const visibleRefNodes = refNodes
  nodes.push(...visibleRefNodes.map(attachParent))

  const stageCards = new Map(refNodes.filter((node) => node.kind === 'stage').map((node) => [node.id, node]))
  const hasStageInReferenceColumn = [...stageCards.values()].some((node) => node.x === REF_X)
  const hasExportColumn = studioExports.some((item) =>
    !overrides[item.id] && stageCards.get(`stage:${item.sourceStageId}`)?.x === REF_X,
  )
  const rollX = hasExportColumn
    ? ROLL_X_WITH_STAGE_EXPORTS
    : hasStageInReferenceColumn ? ROLL_X_WITH_STAGE : visibleRefNodes.length > 0 ? ROLL_X_WITH_REFS : REF_X

  // 居中:本卷胶片节点(分镜卡 + 时间轴在节点内部)。
  nodes.push({
    id: 'roll',
    kind: 'roll',
    x: overrides['roll']?.x ?? rollX,
    y: overrides['roll']?.y ?? 0,
  })

  // 最右:本卷拍摄节点。
  nodes.push({
    id: 'shoot',
    kind: 'shoot',
    x: overrides['shoot']?.x ?? rollX + SHOOT_DX,
    y: overrides['shoot']?.y ?? 0,
  })

  if (studioExports.length > 0) {
    const occupied = nodes
      .filter((node) => node.kind !== 'field' && node.kind !== 'label')
      .map((node) => ({
        x: node.x,
        y: node.y,
        ...productionCardSizes[node.kind],
        ...(node.kind === 'roll' ? { height: 220 + input.shots.length * 200 } : {}),
      }))
    // Give manually placed exports priority before laying out any new ones.
    for (const item of studioExports) {
      const position = overrides[item.id]
      if (position) occupied.push({ ...position, ...stageExportSize(item.kind) })
    }
    for (const item of studioExports) {
      const source = `stage:${item.sourceStageId}`
      const stage = stageCards.get(source)!
      const size = stageExportSize(item.kind)
      const position = overrides[item.id] ?? placeStageExport(stage, size, occupied)
      const node: FlowNodeModel = {
        id: item.id,
        kind: item.kind,
        ...position,
        ...(item.kind === 'image' ? { image: item.image } : {}),
      }
      if (!overrides[item.id]) occupied.push({ ...position, ...size })
      nodes.push(attachParent(node))
      refNodes.push(node)
      edges.push({
        id: `${source}->${item.id}`,
        source,
        target: item.id,
        kind: 'stage-export',
        sourceHandle: STAGE_EXPORT_HANDLE,
        targetHandle: STAGE_EXPORT_HANDLE,
      })
    }
  }

  const labelNodes = [...(input.labelNodes ?? [])]
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  const labelBaseY = extraBaseY + extraCards.length * CHARACTER_ROW_DY
  for (const [index, label] of labelNodes.entries()) {
    const id = `label:${label.id}`
    nodes.push(attachParent({
      id,
      kind: 'label',
      x: overrides[id]?.x ?? REF_X,
      y: overrides[id]?.y ?? labelBaseY + index * 96,
      label,
    }))
  }

  // 连线:素材 → 拍摄(弱样式);胶片 → 拍摄(主线)。
  const shootExcluded = new Set(input.shootExcludedNodeIds ?? [])
  for (const ref of visibleRefNodes) {
    // 图片只有显式连到拍摄节点时才参与视频生成,避免中间图被自动引用。
    if (ref.kind === 'text' || ref.kind === 'image') continue
    if (shootExcluded.has(ref.id)) continue
    if (ref.kind !== 'set' && ref.kind !== 'character' && ref.kind !== 'prop') continue
    edges.push({
      id: `${ref.id}->shoot`,
      source: ref.id,
      target: 'shoot',
      kind: 'reference',
      editable: true,
      targetHandle: ref.kind,
    })
  }
  const visibleNodeIds = new Set(visibleRefNodes.map((node) => node.id))
  const imageNodeIds = new Set(imageNodes.map((image) => `image:${image.id}`))
  const textNodeIds = new Set(textNodes.map((text) => `text:${text.id}`))
  for (const shot of input.shots) {
    const targetHandle = shotReferenceHandleId(shot.id)
    for (const nodeId of productionShotReferenceNodeIds(shot)) {
      const source = `image:${nodeId}`
      if (!imageNodeIds.has(source)) continue
      edges.push({
        id: `${source}->roll:${targetHandle}`,
        source,
        target: 'roll',
        kind: 'reference',
        editable: true,
        targetHandle,
      })
    }
  }
  for (const sourceId of new Set(input.shootReferenceNodeIds ?? [])) {
    const targetHandle = imageNodeIds.has(sourceId)
      ? 'image'
      : textNodeIds.has(sourceId)
        ? 'text'
        : null
    if (targetHandle === null) continue
    edges.push({
      id: `${sourceId}->shoot`,
      source: sourceId,
      target: 'shoot',
      kind: 'reference',
      editable: true,
      targetHandle,
    })
  }
  for (const image of imageNodes) {
    const targetId = `image:${image.id}`
    for (const sourceId of new Set(image.referenceNodeIds ?? [])) {
      const inputKind = flowInputKindForNodeId(sourceId)
      if (!inputKind || sourceId === targetId || !visibleNodeIds.has(sourceId)) continue
      edges.push({
        id: `${sourceId}->${targetId}:${inputKind}`,
        source: sourceId,
        target: targetId,
        kind: 'reference',
        editable: true,
        targetHandle: inputKind,
      })
    }
  }
  for (const text of textNodes) {
    const targetId = `text:${text.id}`
    for (const sourceId of new Set(text.referenceNodeIds ?? [])) {
      const inputKind = flowInputKindForNodeId(sourceId)
      if (!inputKind || sourceId === targetId || !visibleNodeIds.has(sourceId)) continue
      edges.push({
        id: `${sourceId}->${targetId}:${inputKind}`,
        source: sourceId,
        target: targetId,
        kind: 'reference',
        editable: true,
        targetHandle: inputKind,
      })
    }
  }
  edges.push({
    id: 'roll->shoot',
    source: 'roll',
    target: 'shoot',
    kind: 'main',
    targetHandle: 'roll',
  })

  return { nodes, edges }
}

/** 每段分镜的最小时长(秒):输入小于它时夹紧,不满足进开拍就绪清单。 */
export const SEGMENT_MIN_SEC = 1

/**
 * 开拍前置检查(每卷):顺序即展示顺序;返回空数组 = 可以开拍。
 * 时长约束:每段 ≥1s 且 Σ ≤ 卷预算(budgetSec,缺省 DEFAULT_ROLL_BUDGET_SEC)。
 *
 * 不返回预翻译文本(转换规则 4):每条原因是稳定的 key(+params),
 * 渲染侧(nodes.tsx)用 t() 展开;names 保持数组,连接符由渲染侧按当前
 * 语言取 production.prereq.nameJoiner。
 */
export function missingShootPrerequisites(input: {
  setBound: boolean
  characters: Character[]
  shots: ProductionShot[]
  budgetSec?: number
  automaticTiming?: boolean
}): { key: string; params?: Record<string, unknown> }[] {
  const budgetSec = input.budgetSec ?? DEFAULT_ROLL_BUDGET_SEC
  const missing: { key: string; params?: Record<string, unknown> }[] = []
  if (!input.setBound) missing.push({ key: 'production.prereq.setBound' })
  const missingAvatars = input.characters.filter((c) => c.avatarAssetId === undefined)
  if (missingAvatars.length > 0) {
    missing.push({
      key: 'production.prereq.characterAvatars',
      params: { names: missingAvatars.map((c) => c.name) },
    })
  }
  if (input.shots.length === 0) {
    missing.push({ key: 'production.prereq.needShot' })
  }
  if (!input.shots.some((shot) => shot.imageAssetId !== undefined)) {
    missing.push({ key: 'production.prereq.needShotImage' })
  }
  if (!input.automaticTiming && input.shots.some((shot) => !Number.isFinite(shot.durationMs) || (shot.durationMs ?? 0) < SEGMENT_MIN_SEC * 1000)) {
    missing.push({
      key: 'production.prereq.segmentTooShort',
      params: { sec: SEGMENT_MIN_SEC },
    })
  }
  if (!input.automaticTiming && rollTotalSec(input.shots) > budgetSec) {
    missing.push({ key: 'production.prereq.overBudget', params: { budget: budgetSec } })
  }
  return missing
}

/** 一卷的总时长预算(秒):自定义 budgetSec 优先,缺省 DEFAULT_ROLL_BUDGET_SEC。 */
export function rollBudgetSec(roll: ProductionRoll): number {
  return roll.budgetSec ?? DEFAULT_ROLL_BUDGET_SEC
}

/** 本卷显式拍摄时长;缺省时由分镜时长自动计算。 */
export function rollShootDurationSec(roll: ProductionRoll): number | undefined {
  return roll.shootDurationSec
}

/** 一卷的总时长(秒)= Σ卷内分镜时长。 */
export function rollTotalSec(shots: ProductionShot[]): number {
  return shots.reduce((sum, shot) => sum + (shot.durationMs ?? 0), 0) / 1000
}

/**
 * 胶片展示名:自定义名优先,缺省「胶片 N」(index 1 起)。
 * 不返回预翻译文本(转换规则 4):返回 key+params,渲染侧 t() 展开。
 */
export function rollDisplayName(
  roll: ProductionRoll,
  index: number,
): { key: 'production.roll.customName'; params: { name: string } } | { key: 'production.roll.defaultName'; params: { index: number } } {
  const name = roll.name?.trim()
  return name !== undefined && name !== ''
    ? { key: 'production.roll.customName', params: { name } }
    : { key: 'production.roll.defaultName', params: { index } }
}

/** 视频时长 = Σ制片分镜时长;无分镜或全 0 时回落预算。 */
export function videoDurationSec(shots: ProductionShot[], budgetSec: number): number {
  const totalMs = shots.reduce((sum, shot) => sum + (shot.durationMs ?? 0), 0)
  return totalMs > 0 ? totalMs / 1000 : budgetSec
}

/** 首帧素材:第一个有分镜图的制片分镜。 */
export function firstFrameShot(shots: ProductionShot[]): ProductionShot | undefined {
  return shots.find((shot) => shot.imageAssetId !== undefined)
}

/** 视频时间轴:各制片分镜的文本 + 时长(顺序即分镜 order)。
 *  手动关键帧模式下,有图分镜把自己的分镜图作为该段关键帧(keyframeAssetId),
 *  无图段退化为纯文本 + 时长。 */
export function videoTimeline(
  shots: ProductionShot[],
  opts?: { keyframes?: boolean; dictionary?: EntityDictionary; automaticTiming?: boolean },
): { text: string; durationSec?: number; shotId: string; keyframeAssetId?: string }[] {
  return shots.map((shot) => ({
    text: opts?.dictionary
      ? resolveInlineMentionText(shot.text, shot.mentions, opts.dictionary)
      : shot.text,
    ...(!opts?.automaticTiming ? { durationSec: (shot.durationMs ?? 0) / 1000 } : {}),
    shotId: shot.id,
    ...(opts?.keyframes === true && shot.imageAssetId !== undefined
      ? { keyframeAssetId: shot.imageAssetId }
      : {}),
  }))
}
