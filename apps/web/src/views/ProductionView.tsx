import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { listVideoPreviewFrames } from '@/videogen/api'
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  ReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeTypes,
  type OnNodesChange,
  type ReactFlowInstance,
  type Viewport,
  useInternalNode,
  useReactFlow,
  useViewport,
} from '@xyflow/react'
import { InpaintBackdrop } from '../production/InpaintBackdrop.js'
import '@xyflow/react/dist/style.css'
import {
  ArrowsOut,
  ClipboardText,
  Copy,
  CopySimple,
  Cube,
  Eye,
  EyeSlash as EyeOff,
  FrameCorners,
  ImageSquare,
  Park,
  Package,
  PencilSimple,
  SelectionAll,
  TextAa,
  TextT,
  Trash as Trash2,
  User,
} from '@phosphor-icons/react'
import { useTheme } from 'next-themes'
import { appendProductionMedia, createId, MAX_PRODUCTION_SHOT_REFERENCE_FRAMES, productionShotReferenceNodeIds } from '@dreamloom/script-core'
import type {
  Character,
  Set,
  ProductionRoll,
  ProductionRollId,
  ProductionFieldNodeId,
  ProductionImageNodeId,
  ProductionLabelNodeId,
  ProductionTextNodeId,
  ProductionShot,
  Prop,
  SceneId,
} from '@dreamloom/script-core'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Popover, PopoverContent } from '@/components/ui/popover'
import { useTranslation } from '@/i18n'
import { UiError } from '@/i18n/ui-error'
import { importMediaMember } from '@/media-library/api'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { IconSwap } from '@/components/ui/icon-swap'
import { useAppRuntime } from '../runtime.js'
import { useHashRoute } from '../router.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'
import { useVideoGenJobs, type SceneVideoVersion } from '../videogen/useVideoGenJobs.js'
import {
  buildSceneFlow,
  flowInputKindForNodeId,
  resolveRollReferences,
  rollDisplayName,
  shotIdForReferenceHandle,
  type FlowNodeKind,
} from '../production/flow-model.js'
import {
  createProductionNodeClipboard,
  duplicateProductionNodeClipboard,
  pasteProductionNodeClipboard,
  productionNodeCopyable,
  productionNodeRenameable,
  type ProductionNodeClipboard,
} from '../production/node-clipboard.js'
import { findCardPosition, productionCardSizes, type CanvasPoint } from '../production/card-placement.js'
import { addProductionMedia } from '../production/production-media.js'
import { useArtStyles } from '../production/art-styles.js'
import {
  patchProductionImageNode,
  productionImageDefaultName,
  productionImageNextDefaultName,
  setProductionImageReferenceNode,
} from '../production/image-nodes.js'
import {
  setProductionShootExcludedNode,
  setProductionShootReferenceNode,
} from '../production/shoot-references.js'
import { patchProductionTextNode, setProductionTextReferenceNode } from '../production/text-nodes.js'
import {
  ProductionFlowContext,
  type ProductionFlowContextValue,
  type RollFlowModel,
  useProductionFlow,
} from '../production/flow-context.js'
import {
  CharacterFlowNode,
  FieldFlowNode,
  ImageFlowNode,
  LabelFlowNode,
  SetFlowNode,
  PropFlowNode,
  RollFlowNode,
  ShootFlowNode,
  TextFlowNode,
} from '../production/nodes.js'
import { ProductionEmptyState } from '../production/ProductionEmptyState.js'
import { ProductionImageEditor } from '../production/ProductionImageEditor.js'
import { CanvasZoomControl } from '../production/CanvasZoomControl.js'
import {
  EntityPickerContent,
  useProductionEntityGroups,
  type ProductionEntityKind,
} from '../production/ProductionEntityPicker.js'
import { ProductionToolbar } from '../production/ProductionToolbar.js'
import { useCanvasMode } from '../production/useCanvasMode.js'
import { StageFlowNode, VideoFlowNode } from '../production/ProductionAssetNodes.js'
import { ProductionStagePicker } from '../production/ProductionStagePicker.js'
import { RollStrip, type RollOrderHistory } from '../production/RollStrip.js'
import { SceneRail, type SceneRailItem } from '../production/SceneRail.js'
import { SceneNameDialog } from '../stage/SceneNameDialog.js'
import {
  CanvasContextMenu,
  type CanvasMenuEntry,
} from '../production/CanvasContextMenu.js'
import { rollShootSettings } from '../production/reference-config.js'
import { sameProductionPosition, type ProductionPosition } from '../production/position.js'
import { labelFlowNodeId, patchProductionLabelNode } from '../production/label-nodes.js'
import {
  assignNodeToField,
  detachNodeFromFields,
  fieldContainingBox,
  fieldFlowNodeId,
  isProductionFieldMemberKind,
  patchProductionFieldNode,
  positionedProductionFields,
  shiftFieldMemberPositions,
} from '../production/field-nodes.js'

type CanvasMenuState =
  | { kind: 'pane'; x: number; y: number; flowX: number; flowY: number }
  | { kind: 'node'; x: number; y: number; flowX: number; flowY: number; nodeId: string }
  | { kind: 'edge'; x: number; y: number; edgeId: string }
  | { kind: 'selection'; x: number; y: number; flowX: number; flowY: number }

type RenameNodeState =
  | {
      rollId: ProductionRollId
      kind: 'image'
      nodeId: ProductionImageNodeId
      nameLabel: string
      initialName: string
    }
  | {
      rollId: ProductionRollId
      kind: 'text'
      nodeId: ProductionTextNodeId
      nameLabel: string
      initialName: string
    }
  | {
      rollId: ProductionRollId
      kind: 'video'
      nodeId: string
      nameLabel: string
      initialName: string
    }
  | {
      rollId: ProductionRollId
      kind: 'label'
      nodeId: ProductionLabelNodeId
      nameLabel: string
      initialName: string
    }
  | {
      rollId: ProductionRollId
      kind: 'field'
      nodeId: ProductionFieldNodeId
      nameLabel: string
      initialName: string
    }
  | {
      rollId: ProductionRollId
      kind: 'roll'
      nodeId: 'roll'
      nameLabel: string
      initialName: string
    }

type EntityPickerState = {
  kind: ProductionEntityKind
  x: number
  y: number
  flowX: number
  flowY: number
}

function ProductionCanvasZoomControl() {
  const { zoom } = useViewport()
  const flow = useReactFlow()
  return (
    <CanvasZoomControl
      zoom={zoom}
      minZoom={0.2}
      maxZoom={1.5}
      appearance="canvas"
      testIdPrefix="production-canvas"
      className="nodrag nopan pointer-events-auto absolute bottom-3 left-3 z-10 @max-[680px]/flow:bottom-20"
      onFit={() => {
        void flow.fitView({ padding: 0.16, duration: 220 })
      }}
      onZoom={(next) => {
        void flow.zoomTo(next, { duration: 160 })
      }}
    />
  )
}

const CANVAS_INSERT_MARGIN = 20
const CANVAS_TOOLBAR_CLEARANCE = 72

function readCanvasViewport(key: string): Viewport | undefined {
  try {
    const stored = globalThis.localStorage?.getItem(key)
    if (!stored) return undefined

    const viewport = JSON.parse(stored) as Viewport | null
    if (viewport && Number.isFinite(viewport.x) && Number.isFinite(viewport.y) &&
      Number.isFinite(viewport.zoom) && viewport.zoom > 0) {
      return viewport
    }
  } catch {
    // A malformed entry or unavailable storage leaves the canvas on its default view.
  }
  return undefined
}

function RevealCanvasCard({ nodeId, force, onRevealed }: {
  nodeId: string
  force: boolean
  onRevealed(): void
}) {
  const flow = useReactFlow()
  const { canvasElement } = useProductionFlow()
  const node = useInternalNode(nodeId)
  const { width, height } = node?.measured ?? {}
  const position = node?.internals?.positionAbsolute

  useEffect(() => {
    if (!flow.viewportInitialized || !width || !height) return
    const canvas = canvasElement?.getBoundingClientRect()
    const start = !force && position ? flow.flowToScreenPosition(position) : undefined
    const end = !force && position
      ? flow.flowToScreenPosition({ x: position.x + width, y: position.y + height })
      : undefined
    const visible = canvas && start && end &&
      start.x >= canvas.left && start.y >= canvas.top &&
      end.x <= canvas.right && end.y <= canvas.bottom - CANVAS_TOOLBAR_CLEARANCE
    if (!visible) {
      const maxZoom = force ? 1 : flow.getZoom()
      void flow.fitView({ nodes: [{ id: nodeId }], padding: 0.28, maxZoom, duration: 180 })
    }
    onRevealed()
  }, [flow, canvasElement, width, height, position, force, nodeId, onRevealed])

  return null
}

const isDeletableFlowNode = (node: Node): boolean =>
  node.type !== 'roll' && node.type !== 'shoot' && node.deletable !== false

function absoluteNodePositions(nodes: readonly Node[]): Map<string, CanvasPoint> {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const resolved = new Map<string, CanvasPoint>()
  const resolve = (node: Node, seen: globalThis.Set<string>): CanvasPoint => {
    const cached = resolved.get(node.id)
    if (cached) return cached
    if (!node.parentId || seen.has(node.id)) {
      const position = { x: node.position.x, y: node.position.y }
      resolved.set(node.id, position)
      return position
    }
    const parent = byId.get(node.parentId)
    if (!parent) {
      const position = { x: node.position.x, y: node.position.y }
      resolved.set(node.id, position)
      return position
    }
    seen.add(node.id)
    const parentPosition = resolve(parent, seen)
    const position = {
      x: parentPosition.x + node.position.x,
      y: parentPosition.y + node.position.y,
    }
    resolved.set(node.id, position)
    return position
  }
  for (const node of nodes) resolve(node, new globalThis.Set<string>())
  return resolved
}

const isEditableTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  target.closest('input, textarea, select, [contenteditable="true"]') !== null

const isMacPlatform = (): boolean =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

const nodeTypes: NodeTypes = {
  roll: RollFlowNode,
  set: SetFlowNode,
  character: CharacterFlowNode,
  prop: PropFlowNode,
  image: ImageFlowNode,
  text: TextFlowNode,
  label: LabelFlowNode,
  field: FieldFlowNode,
  stage: StageFlowNode,
  video: VideoFlowNode,
  shoot: ShootFlowNode,
}

export function ProductionView() {
  const { t } = useTranslation()
  const { productionPosition } = useAppRuntime()
  const [initialPosition, setInitialPosition] = useState<ProductionPosition | null | undefined>(
    () => productionPosition ? undefined : null,
  )

  useEffect(() => {
    if (!productionPosition) return
    let active = true
    void productionPosition.load().then((position) => {
      if (active) setInitialPosition(position)
    })
    return () => { active = false }
  }, [productionPosition])

  if (initialPosition === undefined) {
    return <p className="p-6 text-muted-foreground" role="status">{t('common.loading')}</p>
  }
  return <ProductionWorkspace initialPosition={initialPosition} />
}

/**
 * 制片主页(三层结构):顶部场次 tabs → 胶片卡条(每卷一卡,点击选中) →
 * 当前选中卷的 flow 画布(素材参考列在左:布景/角色/道具;胶片节点居中:
 * 分镜卡 + 时间轴;拍摄节点在右:拍摄设置 + 开拍 + 成片,全部输入汇入它)。
 * 胶片手动管理(卡条末尾「+ 添加胶片」),一卷 = 一次视频生成
 * (Σ 分镜时长 ≤ 15s)。节点可拖动,位置随 CRDT 持久化。
 */
function ProductionWorkspace({ initialPosition }: { initialPosition: ProductionPosition | null }) {
  const { t } = useTranslation()
  const { dramaId, medium, session, entityStore, assetStore, imageGen, videoGen, productionPosition } = useAppRuntime()
  const artStyles = useArtStyles(dramaId, true, imageGen?.fetchFn ?? videoGen?.fetchFn)
  const { route, navigate } = useHashRoute()
  const [position, setPosition] = useState(initialPosition)
  const routeEpisodeId = route.name === 'production' ? route.episodeId : undefined
  const routeSceneId = route.name === 'production' ? route.sceneId : undefined
  const routeRollId = route.name === 'production' ? route.rollId : undefined
  // 画布跟随应用主题(而非 OS):React Flow 的 colorMode 驱动其自带
  // chrome(Controls/背景点)的明暗;未挂载时回落 system。
  const { resolvedTheme } = useTheme()
  const colorMode = resolvedTheme === 'dark' || resolvedTheme === 'light' ? resolvedTheme : 'system'
  const imageJobs = useImageGenJobs(imageGen ?? null)
  const videoJobs = useVideoGenJobs(videoGen ?? null)
  const { stateForRef } = imageJobs
  const { stateForRoll, previewForRoll } = videoJobs
  const loadTimelineFrames = useCallback(async (videoAssetId: string, count: number) => {
    if (!videoGen) return []
    const ids = await listVideoPreviewFrames(videoGen.baseUrl, videoGen.dramaId, videoAssetId, count, videoGen.fetchFn)
    return ids.map((id) => assetStore.url(id))
  }, [assetStore, videoGen])
  const rollOrderHistory = useRef<RollOrderHistory>(new Map())

  // 版本计数:session/entityStore 任何写入都触发派生数据重算。
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const bump = () => setVersion((value) => value + 1)
    const unsubscribeEntities = entityStore.subscribe(bump)
    const unsubscribeSession = session.subscribe(bump)
    return () => {
      unsubscribeEntities()
      unsubscribeSession()
    }
  }, [entityStore, session])

  const episodeIds = useMemo(() => session.getEpisodeIds(), [session, version])
  const episodeId = episodeIds.find((id) => id === (routeEpisodeId ?? position?.episodeId)) ?? episodeIds[0]
  const rememberedSceneId = position?.episodeId === episodeId ? position?.sceneId : undefined

  const projection = useMemo(
    () => (episodeId ? session.getEpisodeProjection(entityStore, episodeId) : null),
    [session, entityStore, episodeId, version],
  )
  const scenes = useMemo(() => projection?.scenes ?? [], [projection])

  const settings = useMemo(() => session.getProductionSettings(), [session, version])
  const fixedAspectRatio = useMemo(() => session.getInteractiveAspectRatio(), [session, version])

  // 每场的派生输入:制片胶片 / 制片分镜 / 剧本分镜 / 制片状态 / 布景 / 出场角色
  // (剧本分镜 mentions 并集,按出场顺序去重)。
  const sceneInputs = useMemo(
    () =>
      scenes.map((scene) => {
        const rolls = session.getProductionRollsByScene(scene.sceneId)
        const legacyRoll = rolls.reduce<ProductionRoll | undefined>((oldest, roll) => {
          if (!oldest || roll.createdAt < oldest.createdAt) return roll
          if (roll.createdAt === oldest.createdAt && roll.id < oldest.id) return roll
          return oldest
        }, undefined)
        const shots = session.getProductionShotsByScene(scene.sceneId)
        const scriptShots = session.getShotsByScene(scene.sceneId)
        const production = session.getSceneProduction(scene.sceneId)
        const set = scene.setId
          ? (entityStore.getSet(scene.setId) ?? null)
          : null
        const seen = new Set<string>()
        const characters: Character[] = []
        for (const shot of scriptShots) {
          for (const mention of shot.mentions ?? []) {
            if (!('characterId' in mention)) continue
            if (seen.has(mention.characterId)) continue
            seen.add(mention.characterId)
            const character = entityStore.getCharacter(mention.characterId)
            if (character) characters.push(character)
          }
        }
        return { scene, rolls, legacyRollId: legacyRoll?.id, shots, scriptShots, production, set, characters }
      }),
    [scenes, session, entityStore, version],
  )

  // 场次分流:导航默认隐藏剧本里标为 OMITTED 的场,顶部眼睛图标可
  // 临时切换显示(置灰);OMITTED 场始终不进接力链。
  const activeInputs = sceneInputs
  const [showOmitted, setShowOmitted] = useState(() =>
    session.getScene((routeSceneId ?? rememberedSceneId) as SceneId)?.omitted === true,
  )
  const railInputs = useMemo(
    () =>
      showOmitted
        ? activeInputs
        : activeInputs.filter((input) => !input.scene.omitted),
    [activeInputs, showOmitted],
  )
  const sequenceInputs = useMemo(
    () => activeInputs.filter((input) => !input.scene.omitted),
    [activeInputs],
  )

  const currentInput = useMemo(() => {
    const requested = routeSceneId ?? rememberedSceneId
    return railInputs.find((input) => input.scene.sceneId === requested) ?? railInputs[0] ?? null
  }, [railInputs, routeSceneId, rememberedSceneId])
  const currentSceneId = currentInput?.scene.sceneId ?? null
  useEffect(() => {
    if (
      currentSceneId !== null &&
      episodeId !== undefined &&
      route.name === 'production' &&
      (route.episodeId !== episodeId || route.sceneId !== currentSceneId)
    ) {
      navigate({ name: 'production', episodeId, sceneId: currentSceneId })
    }
  }, [currentSceneId, episodeId, route, navigate])

  // 全剧胶片全局序列(场 order, 卷 order):尾帧接力在卷间与跨场次传递。
  const rollSequence = useMemo(
    () =>
      sequenceInputs.flatMap((input) =>
        input.rolls.map((roll) => ({
          sceneId: input.scene.sceneId,
          roll,
          ownsLegacyAssets: roll.id === input.legacyRollId,
        })),
      ),
    [sequenceInputs],
  )

  // 每卷的视频视图:新 job 按 rollId 分组;无 rollId 的旧 job 归到该场最早创建的卷。
  const rollVideo = useMemo(() => {
    const map = new Map<ProductionRollId, ReturnType<typeof stateForRoll>>()
    for (const item of rollSequence) {
      map.set(
        item.roll.id,
        stateForRoll(item.roll.id, item.ownsLegacyAssets ? item.sceneId : undefined),
      )
    }
    return map
  }, [rollSequence, stateForRoll])

  const latestRollVersions = useRef(new Map<ProductionRollId, SceneVideoVersion | null>())
  useEffect(() => {
    latestRollVersions.current.clear()
  }, [session])
  useEffect(() => {
    if (!videoJobs.jobsLoaded) return
    for (const [rollId, video] of rollVideo) {
      const latest = video.versions[0]
      if (!latestRollVersions.current.has(rollId)) {
        latestRollVersions.current.set(rollId, latest ?? null)
        continue
      }
      if (!latest) continue
      const previous = latestRollVersions.current.get(rollId)
      if (previous && (previous.jobId === latest.jobId || previous.createdAt > latest.createdAt)) continue
      latestRollVersions.current.set(rollId, latest)
      const roll = session.getProductionRoll(rollId)
      if (roll && roll.videoSelectedAssetId !== latest.videoAssetId) {
        session.upsertProductionRoll({ ...roll, videoSelectedAssetId: latest.videoAssetId })
      }
    }
  }, [rollVideo, session, videoJobs.jobsLoaded])

  // 本场各卷的分镜(卷内 order 排序);防御:rollId 缺失或指向不存在卷的
  // 分镜并入最早创建的卷展示。
  const rollShots = useMemo(() => {
    const byRoll = new Map<string, ProductionShot[]>()
    if (!currentInput) return byRoll
    const assigned = new Set<string>()
    for (const roll of currentInput.rolls) {
      const shots = currentInput.shots
        .filter((shot) => shot.rollId === roll.id)
        .sort((a, b) => a.order - b.order)
      for (const shot of shots) assigned.add(shot.id)
      byRoll.set(roll.id, shots)
    }
    const orphans = currentInput.shots.filter((shot) => !assigned.has(shot.id))
    const legacyRollId = currentInput.legacyRollId
    if (orphans.length > 0 && legacyRollId) {
      byRoll.set(legacyRollId, [...(byRoll.get(legacyRollId) ?? []), ...orphans])
    }
    return byRoll
  }, [currentInput])

  const rememberedRollId = rememberedSceneId === currentSceneId ? position?.rollId : undefined
  const selectedRoll =
    currentInput?.rolls.find((roll) => roll.id === routeRollId) ??
    currentInput?.rolls.find((roll) => roll.id === rememberedRollId) ??
    currentInput?.rolls[0] ??
    null
  const selectedRollId = selectedRoll?.id ?? null
  const selectedShots = selectedRoll ? rollShots.get(selectedRoll.id) : undefined
  const viewportKeys = useMemo(() => {
    if (selectedRollId === null || episodeId === undefined || currentSceneId === null) return undefined
    const prefix = 'dreamloom:production-viewport:'
    const sceneScope = [dramaId, episodeId, currentSceneId]
    return {
      roll: prefix + JSON.stringify([...sceneScope, selectedRollId]),
      scene: prefix + JSON.stringify(sceneScope),
    }
  }, [dramaId, episodeId, currentSceneId, selectedRollId])
  const viewportKey = viewportKeys?.roll
  const initialViewport = useMemo(
    () => viewportKeys && (readCanvasViewport(viewportKeys.roll) ?? readCanvasViewport(viewportKeys.scene)),
    [viewportKeys],
  )
  const saveViewport = useCallback((viewport: Viewport) => {
    if (viewportKey === undefined) return
    try {
      globalThis.localStorage?.setItem(viewportKey, JSON.stringify(viewport))
    } catch {
      // The canvas remains interactive when storage is blocked or full.
    }
  }, [viewportKey])
  const isProductionRoute = route.name === 'production'
  useEffect(() => {
    if (!isProductionRoute || episodeId === undefined || currentSceneId === null) return
    const next = { episodeId, sceneId: currentSceneId, rollId: selectedRollId }
    setPosition((previous) => sameProductionPosition(previous, next) ? previous : next)
    productionPosition?.save(next)
  }, [isProductionRoute, episodeId, currentSceneId, selectedRollId, productionPosition])

  const selectRoll = (rollId: string) => {
    if (episodeId === undefined || currentSceneId === null) return
    setPosition({ episodeId, sceneId: currentSceneId, rollId })
    if (routeRollId !== undefined) navigate({ name: 'production', episodeId, sceneId: currentSceneId, rollId })
  }

  // 当前卷的画布数据(含接力上下文)。
  const currentRollModel = useMemo<RollFlowModel | null>(() => {
    if (!currentInput || !selectedRoll) return null
    const index = currentInput.rolls.findIndex((roll) => roll.id === selectedRoll.id)
    const globalIndex = rollSequence.findIndex((item) => item.roll.id === selectedRoll.id)
    const prev = globalIndex > 0 ? rollSequence[globalIndex - 1]! : null
    return {
      roll: selectedRoll,
      index: index + 1,
      shots: selectedShots ?? [],
      video: rollVideo.get(selectedRoll.id) ?? {
        activeJob: null,
        failedJob: null,
        versions: [],
        latestLastFrameAssetId: null,
      },
      prevLastFrameAssetId: prev
        ? (rollVideo.get(prev.roll.id)?.latestLastFrameAssetId ?? null)
        : null,
      isFirstRoll: globalIndex <= 0,
    }
  }, [currentInput, selectedRoll, selectedShots, rollSequence, rollVideo])

  // 当前卷 @到的道具(参考素材列):mentions 并集,按出场顺序去重。
  const currentProps = useMemo(() => {
    const seen = new Set<string>()
    const props: Prop[] = []
    for (const shot of selectedShots ?? []) {
      for (const mention of shot.mentions ?? []) {
        if (!('propId' in mention) || seen.has(mention.propId)) continue
        seen.add(mention.propId)
        const prop = entityStore.getProp(mention.propId)
        if (prop) props.push(prop)
      }
    }
    return props
  }, [selectedShots, entityStore, version])

  // 工具条手动添加的素材实体:按 addedNodeIds 从字典解析,已删除的实体忽略。
  const addedEntities = useMemo(() => {
    const sets: Set[] = []
    const characters: Character[] = []
    const props: Prop[] = []
    for (const nodeId of selectedRoll?.addedNodeIds ?? []) {
      const separator = nodeId.indexOf(':')
      if (separator <= 0) continue
      const kind = nodeId.slice(0, separator)
      const id = nodeId.slice(separator + 1)
      if (kind === 'set') {
        const entity = entityStore.getSet(id)
        if (entity) sets.push(entity)
      } else if (kind === 'character') {
        const entity = entityStore.getCharacter(id)
        if (entity) characters.push(entity)
      } else if (kind === 'prop') {
        const entity = entityStore.getProp(id)
        if (entity) props.push(entity)
      }
    }
    return { sets, characters, props }
  }, [selectedRoll, entityStore, version])

  // 当前卷可见素材实体 = 显性参考(自动带出 + 手动添加,去掉隐藏)。
  const rollReferences = useMemo(
    () =>
      resolveRollReferences({
        set: currentInput?.set ?? null,
        characters: currentInput?.characters ?? [],
        props: currentProps,
        added: addedEntities,
        hiddenNodeIds: selectedRoll?.hiddenNodeIds,
      }),
    [currentInput, currentProps, addedEntities, selectedRoll],
  )

  // flow 节点/边(纯模型):只画当前选中卷。
  const flow = useMemo(() => {
    if (!currentInput || !selectedRoll) return { nodes: [], edges: [] }
    return buildSceneFlow({
      set: currentInput.set,
      characters: currentInput.characters,
      props: currentProps,
      added: addedEntities,
      imageNodes: selectedRoll.imageNodes,
      textNodes: selectedRoll.textNodes,
      labelNodes: selectedRoll.labelNodes,
      fieldNodes: selectedRoll.fieldNodes,
      stageNodes: selectedRoll.stageNodes,
      videoNodes: selectedRoll.videoNodes,
      shootReferenceNodeIds: selectedRoll.shootReferenceNodeIds,
      shootExcludedNodeIds: selectedRoll.shootExcludedNodeIds,
      shots: selectedShots ?? [],
      hiddenNodeIds: selectedRoll.hiddenNodeIds,
      overrides: {
        // 旧场级坐标作为兼容基线,当前卷的拖动只覆盖自己的节点。
        ...currentInput.production.nodePositions,
        ...selectedRoll.nodePositions,
      },
    })
  }, [currentInput, selectedRoll, selectedShots, currentProps, addedEntities])

  const modelNodes = useMemo<Node[]>(() => {
    const byId = new Map(flow.nodes.map((node) => [node.id, node]))
    return flow.nodes.map((node) => {
      const parent = node.parentId ? byId.get(node.parentId) : undefined
      return {
        id: node.id,
        type: node.kind,
        position: parent
          ? { x: node.x - parent.x, y: node.y - parent.y }
          : { x: node.x, y: node.y },
        ...(node.parentId ? { parentId: node.parentId } : {}),
        ...(node.kind === 'field'
          ? { width: node.field!.width, height: node.field!.height }
          : {}),
        deletable: node.kind !== 'roll' && node.kind !== 'shoot',
        connectable:
          node.kind === 'image' ||
          node.kind === 'text' ||
          node.kind === 'character' ||
          node.kind === 'set' ||
          node.kind === 'prop' ||
          node.kind === 'roll' ||
          node.kind === 'shoot',
        data:
          node.kind === 'set'
            ? { setId: node.id.slice('set:'.length) }
            : node.kind === 'character'
              ? { characterId: node.character!.id }
              : node.kind === 'prop'
                ? { propId: node.prop!.id }
                : node.kind === 'image'
                  ? { nodeId: node.image!.id }
                  : node.kind === 'text'
                    ? { nodeId: node.text!.id }
                    : node.kind === 'label'
                      ? { nodeId: node.label!.id }
                      : node.kind === 'field'
                        ? { fieldId: node.field!.id }
                        : {},
      }
    })
  }, [flow.nodes])
  const [previousModel, setPreviousModel] = useState({ rollId: selectedRollId, nodes: modelNodes })
  const [rfNodes, setRfNodes] = useState(modelNodes)
  // 在提交前同步节点与连线，切卷时用新模型初始化 React Flow。
  if (previousModel.rollId !== selectedRollId || previousModel.nodes !== modelNodes) {
    setPreviousModel({ rollId: selectedRollId, nodes: modelNodes })
    setRfNodes((previous) => {
      if (previousModel.rollId !== selectedRollId) return modelNodes
      const previousById = new Map(previous.map((node) => [node.id, node]))
      return modelNodes.map((node) => {
        const existing = previousById.get(node.id)
        if (!existing || existing.type !== node.type) return node
        // 沿用 React Flow 的测量尺寸和交互状态，同时接收模型层的位置、父级与尺寸变更。
        const position = existing.dragging ? existing.position : node.position
        const sameData =
          Object.keys(existing.data).length === Object.keys(node.data).length &&
          Object.entries(node.data).every(([key, value]) => Object.is(existing.data[key], value))
        const unchanged =
          position.x === existing.position.x &&
          position.y === existing.position.y &&
          existing.parentId === node.parentId &&
          existing.width === node.width &&
          existing.height === node.height &&
          existing.connectable === node.connectable &&
          existing.deletable === node.deletable &&
          sameData
        if (unchanged) return existing
        const { parentId: _existingParentId, ...existingRest } = existing
        return { ...existingRest, ...node, position }
      })
    })
  }
  const [contextMenu, setContextMenu] = useState<CanvasMenuState | null>(null)
  const [nodeClipboard, setNodeClipboard] = useState<ProductionNodeClipboard | null>(null)
  const [renameTarget, setRenameTarget] = useState<RenameNodeState | null>(null)
  const [pendingSelection, setPendingSelection] = useState<string[] | null>(null)
  const [entityPicker, setEntityPicker] = useState<EntityPickerState | null>(null)
  const [stagePicker, setStagePicker] = useState<{ rollId: string; position?: { x: number; y: number } } | null>(null)
  const [nodeReveal, setNodeReveal] = useState<{ rollId: string; nodeId: string; force: boolean } | null>(null)
  const [nearNodeId, setNearNodeId] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [inpaintTarget, setInpaintTarget] = useState<{
    rollId: string
    nodeId: ProductionImageNodeId
    assetId: string
  } | null>(null)
  const activeRollId = currentRollModel?.roll.id
  const activeRollRef = useRef(activeRollId)
  useLayoutEffect(() => {
    activeRollRef.current = activeRollId
  }, [activeRollId])
  const inpaintNodeId = inpaintTarget !== null &&
    inpaintTarget.rollId === activeRollId &&
    currentRollModel?.roll.imageNodes?.some(
      (node) => node.id === inpaintTarget.nodeId && node.imageAssetId === inpaintTarget.assetId,
    )
    ? inpaintTarget.nodeId
    : null
  const openInpaint = useCallback((nodeId: ProductionImageNodeId, assetId: string) => {
    if (activeRollId === undefined) return
    setContextMenu(null)
    setEntityPicker(null)
    setNearNodeId(null)
    setInpaintTarget({ rollId: activeRollId, nodeId, assetId })
  }, [activeRollId])
  const closeInpaint = useCallback((nodeId: ProductionImageNodeId) => {
    setInpaintTarget((target) => target?.nodeId === nodeId ? null : target)
  }, [])
  const [imageEditorTarget, setImageEditorTarget] = useState<{
    rollId: string
    nodeId: ProductionImageNodeId
    position: { x: number; y: number } | undefined
  } | null>(null)
  const imageEditorNodeId =
    imageEditorTarget !== null &&
    imageEditorTarget.rollId === activeRollId &&
    currentRollModel?.roll.imageNodes?.some(
      (node) =>
        node.id === imageEditorTarget.nodeId && node.imageAssetId !== undefined,
    )
      ? imageEditorTarget.nodeId
      : null
  const imageEditorNode =
    currentRollModel?.roll.imageNodes?.find(
      (node) => node.id === imageEditorNodeId,
    ) ?? null
  const openImageEditor = useCallback(
    (nodeId: ProductionImageNodeId) => {
      if (activeRollId === undefined) return
      setContextMenu(null)
      setEntityPicker(null)
      setNearNodeId(null)
      setInpaintTarget(null)
      setImageEditorTarget({
        rollId: activeRollId,
        nodeId,
        position: rfNodes.find((node) => node.id === `image:${nodeId}`)?.position,
      })
    },
    [activeRollId, rfNodes],
  )
  const closeImageEditor = useCallback(() => setImageEditorTarget(null), [])
  useEffect(() => {
    if (inpaintTarget !== null && inpaintNodeId === null) closeInpaint(inpaintTarget.nodeId)
  }, [closeInpaint, inpaintNodeId, inpaintTarget])
  useEffect(() => {
    if (imageEditorTarget !== null && imageEditorNodeId === null) closeImageEditor()
  }, [closeImageEditor, imageEditorNodeId, imageEditorTarget])
  const canvasNodes = useMemo(() => {
    if (inpaintNodeId === null) return rfNodes
    return rfNodes.map((node) =>
      node.id === `image:${inpaintNodeId}`
        ? { ...node, zIndex: 2000, draggable: false, connectable: false }
        : { ...node, domAttributes: { ...node.domAttributes, inert: true } },
    )
  }, [inpaintNodeId, rfNodes])

  const flowInstanceRef = useRef<ReactFlowInstance | null>(null)
  const nearbyFrame = useRef<number | null>(null)
  const nearbyPointer = useRef({ x: 0, y: 0 })
  const flowContainerRef = useRef<HTMLDivElement | null>(null)
  const canvasMode = useCanvasMode(currentRollModel !== null && inpaintNodeId === null && imageEditorNodeId === null)
  const [canvasElement, setCanvasElement] = useState<HTMLDivElement | null>(null)
  const setFlowContainerRef = useCallback((element: HTMLDivElement | null) => {
    flowContainerRef.current = element
    setCanvasElement(element)
  }, [])
  const positionInViewport = useCallback((kind: FlowNodeKind, rollId: string): CanvasPoint | undefined => {
    const instance = flowInstanceRef.current
    const canvas = flowContainerRef.current?.getBoundingClientRect()
    if (activeRollRef.current !== rollId || !instance || !canvas?.width || !canvas.height) return undefined
    const start = instance.screenToFlowPosition({
      x: canvas.left + CANVAS_INSERT_MARGIN,
      y: canvas.top + CANVAS_INSERT_MARGIN,
    })
    const end = instance.screenToFlowPosition({
      x: canvas.right - CANVAS_INSERT_MARGIN,
      y: canvas.bottom - CANVAS_TOOLBAR_CLEARANCE,
    })
    const currentNodes = instance.getNodes()
    const absolutePositions = absoluteNodePositions(currentNodes)
    const obstacles = currentNodes.filter((node) => !node.hidden).map((node) => {
      const size = productionCardSizes[node.type as FlowNodeKind] ?? productionCardSizes.image
      const position = absolutePositions.get(node.id) ?? node.position
      return {
        ...position,
        width: node.measured?.width ?? size.width,
        height: node.measured?.height ?? size.height,
      }
    })
    const area = { ...start, width: end.x - start.x, height: end.y - start.y }
    const size = productionCardSizes[kind]
    const visibleSlot = findCardPosition(area, size, obstacles)
    if (visibleSlot) return visibleSlot
    // Keep the new card close to the current viewport even when it takes a pan or zoom to show it.
    const preferred = {
      x: area.x + (area.width - size.width) / 2,
      y: area.y + (area.height - size.height) / 2,
    }
    const extraX = size.width + CANVAS_INSERT_MARGIN
    const extraY = size.height + CANVAS_INSERT_MARGIN
    return findCardPosition(
      { x: area.x - extraX, y: area.y - extraY, width: area.width + extraX * 2, height: area.height + extraY * 2 },
      size, obstacles, preferred,
    )
  }, [])
  const revealNode = useCallback((rollId: string, nodeId: string, force = false) => {
    if (activeRollRef.current === rollId) setNodeReveal({ rollId, nodeId, force })
  }, [])
  const clearNodeReveal = useCallback(() => setNodeReveal(null), [])
  const selectedNodes = useMemo(() => rfNodes.filter((node) => node.selected), [rfNodes])
  const selectedNodesRef = useRef(selectedNodes)
  useLayoutEffect(() => {
    selectedNodesRef.current = selectedNodes
  }, [selectedNodes])
  useEffect(() => {
    if (pendingSelection === null) return
    const available = new Set(rfNodes.map((node) => node.id))
    if (!pendingSelection.some((id) => available.has(id))) return
    const selected = new Set(pendingSelection)
    setRfNodes((nodes) =>
      nodes.map((node) =>
        node.selected === selected.has(node.id) ? node : { ...node, selected: selected.has(node.id) },
      ),
    )
    setPendingSelection(null)
  }, [pendingSelection, rfNodes])
  const selectAllNodes = useCallback(() => {
    setRfNodes((nodes) =>
      nodes.map((node) => (node.selected === true ? node : { ...node, selected: true })),
    )
  }, [])
  const clearNodeSelection = useCallback(() => {
    setRfNodes((nodes) =>
      nodes.map((node) => (node.selected === false ? node : { ...node, selected: false })),
    )
  }, [])
  const fitCanvas = useCallback(() => {
    flowInstanceRef.current?.fitView({ padding: 0.16, duration: 220 })
  }, [])
  const copyNodes = useCallback((nodes: readonly Node[]) => {
    if (!activeRollId) return false
    const roll = session.getProductionRoll(activeRollId)
    if (!roll) return false
    const positions = absoluteNodePositions(rfNodes)
    const clipboard = createProductionNodeClipboard(
      roll,
      nodes
        .filter((node) => productionNodeCopyable(node.type as FlowNodeKind))
        .map((node) => ({
          id: node.id,
          position: positions.get(node.id) ?? node.position,
        })),
      Object.fromEntries(positions),
    )
    if (!clipboard) return false
    setNodeClipboard(clipboard)
    return true
  }, [activeRollId, rfNodes, session])
  const pasteAnchor = useCallback((clipboard: ProductionNodeClipboard): CanvasPoint => {
    const instance = flowInstanceRef.current
    const canvas = flowContainerRef.current?.getBoundingClientRect()
    if (instance && canvas) {
      const pointer = nearbyPointer.current
      const inside = pointer.x >= canvas.left && pointer.x <= canvas.right &&
        pointer.y >= canvas.top && pointer.y <= canvas.bottom
      if (inside) return instance.screenToFlowPosition(pointer)
      if (clipboard.sourceRollId === activeRollId) {
        return { x: clipboard.origin.x + 24, y: clipboard.origin.y + 24 }
      }
      const center = instance.screenToFlowPosition({
        x: canvas.left + canvas.width / 2,
        y: canvas.top + canvas.height / 2,
      })
      return { x: center.x - 120, y: center.y - 80 }
    }
    return { x: clipboard.origin.x + 24, y: clipboard.origin.y + 24 }
  }, [activeRollId])
  const pasteNodes = useCallback((anchor?: CanvasPoint) => {
    if (!activeRollId || !nodeClipboard) return false
    const roll = session.getProductionRoll(activeRollId)
    if (!roll) return false
    const result = pasteProductionNodeClipboard(roll, nodeClipboard, anchor ?? pasteAnchor(nodeClipboard))
    if (!result) return false
    session.upsertProductionRoll(result.roll)
    setPendingSelection(result.nodeIds)
    return true
  }, [activeRollId, nodeClipboard, pasteAnchor, session])
  const duplicateNodes = useCallback((nodes: readonly Node[]) => {
    if (!activeRollId) return false
    const roll = session.getProductionRoll(activeRollId)
    if (!roll) return false
    const positions = absoluteNodePositions(rfNodes)
    const result = duplicateProductionNodeClipboard(
      roll,
      nodes
        .filter((node) => productionNodeCopyable(node.type as FlowNodeKind))
        .map((node) => ({
          id: node.id,
          position: positions.get(node.id) ?? node.position,
        })),
      32,
      Object.fromEntries(positions),
    )
    if (!result) return false
    session.upsertProductionRoll(result.roll)
    setPendingSelection(result.nodeIds)
    return true
  }, [activeRollId, rfNodes, session])
  const openRenameNode = useCallback((node: Node) => {
    if (!activeRollId || !currentRollModel) return false
    const roll = session.getProductionRoll(activeRollId)
    if (!roll) return false
    const kind = node.type as FlowNodeKind
    if (!productionNodeRenameable(kind)) return false
    if (kind === 'image') {
      const entry = roll.imageNodes?.find((item) => `image:${item.id}` === node.id)
      if (!entry) return false
      const defaultLabel = productionImageDefaultName(roll.imageNodes ?? [], entry.id)
      setRenameTarget({
        rollId: activeRollId,
        kind,
        nodeId: entry.id as ProductionImageNodeId,
        nameLabel: t('production.nodes.imageName'),
        initialName: entry.name?.trim() || (defaultLabel ? t(defaultLabel.key, defaultLabel.params) : ''),
      })
    } else if (kind === 'text') {
      const ordered = [...(roll.textNodes ?? [])].sort((left, right) =>
        left.createdAt - right.createdAt || left.id.localeCompare(right.id))
      const index = ordered.findIndex((item) => `text:${item.id}` === node.id)
      const entry = ordered[index]
      if (!entry) return false
      setRenameTarget({
        rollId: activeRollId,
        kind,
        nodeId: entry.id as ProductionTextNodeId,
        nameLabel: t('production.nodes.textName'),
        initialName: entry.name?.trim() || t('production.textDefaultName', { index: index + 1 }),
      })
    } else if (kind === 'video') {
      const entry = roll.videoNodes?.find((item) => `video:${item.id}` === node.id)
      if (!entry) return false
      setRenameTarget({
        rollId: activeRollId,
        kind,
        nodeId: entry.id,
        nameLabel: t('production.nodes.videoName'),
        initialName: entry.name,
      })
    } else if (kind === 'label') {
      const entry = roll.labelNodes?.find((item) => labelFlowNodeId(item.id) === node.id)
      if (!entry) return false
      setRenameTarget({
        rollId: activeRollId,
        kind,
        nodeId: entry.id,
        nameLabel: t('production.nodes.labelText'),
        initialName: entry.text,
      })
    } else if (kind === 'field') {
      const entry = roll.fieldNodes?.find((item) => fieldFlowNodeId(item.id) === node.id)
      if (!entry) return false
      setRenameTarget({
        rollId: activeRollId,
        kind,
        nodeId: entry.id,
        nameLabel: t('production.nodes.fieldName'),
        initialName: entry.name?.trim() || t('production.canvas.fieldDefaultName'),
      })
    } else {
      const display = rollDisplayName(roll, currentRollModel.index)
      setRenameTarget({
        rollId: activeRollId,
        kind: 'roll',
        nodeId: 'roll',
        nameLabel: t('production.roll.nameInput'),
        initialName: t(display.key, display.params),
      })
    }
    setContextMenu(null)
    return true
  }, [activeRollId, currentRollModel, session, t])
  const commitRename = useCallback(async (name: string) => {
    if (!renameTarget) return
    const roll = session.getProductionRoll(renameTarget.rollId)
    if (!roll) return
    if (renameTarget.kind === 'image') {
      const next = patchProductionImageNode(roll, renameTarget.nodeId, { name })
      if (next) session.upsertProductionRoll(next)
      return
    }
    if (renameTarget.kind === 'text') {
      const next = patchProductionTextNode(roll, renameTarget.nodeId, { name })
      if (next) session.upsertProductionRoll(next)
      return
    }
    if (renameTarget.kind === 'video') {
      session.upsertProductionRoll({
        ...roll,
        videoNodes: (roll.videoNodes ?? []).map((node) =>
          node.id === renameTarget.nodeId ? { ...node, name } : node),
      })
      return
    }
    if (renameTarget.kind === 'label') {
      const next = patchProductionLabelNode(roll, renameTarget.nodeId, { text: name })
      if (next) session.upsertProductionRoll(next)
      return
    }
    if (renameTarget.kind === 'field') {
      const next = patchProductionFieldNode(roll, renameTarget.nodeId, { name })
      if (next) session.upsertProductionRoll(next)
      return
    }
    session.upsertProductionRoll({ ...roll, name })
  }, [renameTarget, session])

  const updateNearbyNode = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (connecting || imageEditorNodeId !== null) return
      nearbyPointer.current = { x: event.clientX, y: event.clientY }
      flowContainerRef.current = event.currentTarget
      if (nearbyFrame.current !== null) return
      nearbyFrame.current = window.requestAnimationFrame(() => {
        nearbyFrame.current = null
        const container = flowContainerRef.current
        if (!container) return
        const { x, y } = nearbyPointer.current
        let nearest: { id: string; distance: number } | null = null
        for (const element of container.querySelectorAll<HTMLElement>('[data-id]')) {
          const id = element.dataset.id
          if (!id || !rfNodes.some((node) => node.id === id && node.connectable === true)) continue
          const rect = element.getBoundingClientRect()
          const distance = Math.hypot(
            Math.max(rect.left - x, 0, x - rect.right),
            Math.max(rect.top - y, 0, y - rect.bottom),
          )
          if (nearest === null || distance < nearest.distance) nearest = { id, distance }
        }
        const threshold = nearest?.id === nearNodeId ? 44 : 28
        const next = nearest !== null && nearest.distance <= threshold ? nearest.id : null
        setNearNodeId((current) => (current === next ? current : next))
      })
    },
    [connecting, imageEditorNodeId, nearNodeId, rfNodes],
  )

  const clearNearbyNode = useCallback(() => {
    if (!connecting) setNearNodeId(null)
  }, [connecting])

  useEffect(
    () => () => {
      if (nearbyFrame.current !== null) window.cancelAnimationFrame(nearbyFrame.current)
      flowContainerRef.current = null
    },
    [],
  )

  const rfEdges = useMemo<Edge[]>(
    () =>
      flow.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        ...(edge.sourceHandle !== undefined ? { sourceHandle: edge.sourceHandle } : {}),
        ...(edge.targetHandle !== undefined ? { targetHandle: edge.targetHandle } : {}),
        selectable: edge.editable === true,
        deletable: edge.editable === true,
        style: {
          // 连线颜色走主题 token(--canvas-edge),不再吃 React Flow 默认值。
          stroke: 'var(--canvas-edge)',
          strokeWidth: 3,
          // 素材参考与胶片主线统一同一档弱化(参照 Flora:连线不分级)。
          opacity: 0.45,
        },
      })),
    [flow.edges],
  )

  // 拖动落盘:所有节点(胶片/拍摄/素材)只写当前卷的 nodePositions。
  const onNodesChange = useCallback<OnNodesChange>((changes) => {
    setRfNodes((nodes) => applyNodeChanges(changes, nodes))
  }, [])
  const onNodeDragStop = useCallback(
    (_event: unknown, _node: Node, draggedNodes: Node[]) => {
      if (!currentRollModel) return
      const latest = session.getProductionRoll(currentRollModel.roll.id)
      if (!latest) return
      // React Flow 的子节点坐标相对父 Field，落盘统一换算为画布绝对坐标。
      const absolute = new Map(flow.nodes.map((node) => [
        node.id,
        { x: node.x, y: node.y },
      ]))
      const draggedFields = draggedNodes.filter((node) => node.type === 'field')
      const fieldsById = new Map(
        (latest.fieldNodes ?? []).map((field) => [fieldFlowNodeId(field.id), field]),
      )
      const nodePositions = { ...(latest.nodePositions ?? {}) }
      for (const node of draggedFields) {
        const field = fieldsById.get(node.id)
        if (!field) continue
        const previous = absolute.get(node.id) ?? node.position
        const position = { x: node.position.x, y: node.position.y }
        const delta = { x: position.x - previous.x, y: position.y - previous.y }
        absolute.set(node.id, position)
        nodePositions[node.id] = position
        const shifted = shiftFieldMemberPositions(
          Object.fromEntries(absolute),
          field,
          delta,
        )
        for (const childId of field.nodeIds ?? []) {
          const childPosition = shifted[childId]
          if (!childPosition) continue
          absolute.set(childId, childPosition)
          nodePositions[childId] = childPosition
        }
      }
      for (const node of draggedNodes) {
        if (node.type === 'field') continue
        const parent = node.parentId ? absolute.get(node.parentId) : undefined
        const position = parent
          ? { x: parent.x + node.position.x, y: parent.y + node.position.y }
          : { x: node.position.x, y: node.position.y }
        absolute.set(node.id, position)
        nodePositions[node.id] = position
      }
      let next: ProductionRoll = {
        ...latest,
        nodePositions,
      }
      const fields = positionedProductionFields(next, Object.fromEntries(absolute))
      const now = Date.now()
      for (const node of draggedNodes) {
        const kind = node.type as FlowNodeKind
        if (!isProductionFieldMemberKind(kind)) continue
        const position = absolute.get(node.id)
        if (!position) continue
        const size =
          node.measured?.width !== undefined && node.measured.height !== undefined
            ? { width: node.measured.width, height: node.measured.height }
            : productionCardSizes[kind] ?? productionCardSizes.image
        const target = fieldContainingBox(fields, { ...position, ...size })
        next = assignNodeToField(next, node.id, target?.field.id ?? null, now)
      }
      session.upsertProductionRoll(next)
    },
    [currentRollModel, flow.nodes, session],
  )

  const setShotReferenceConnection = useCallback(
    (shotId: ProductionShot['id'], source: string, connected: boolean) => {
      if (!currentRollModel?.shots.some((shot) => shot.id === shotId)) return
      const shot = session.getProductionShot(shotId)
      if (!shot || shot.sceneId !== currentRollModel.roll.sceneId) return
      if (shot.rollId && shot.rollId !== currentRollModel.roll.id && session.getProductionRoll(shot.rollId)) {
        return
      }
      const roll = session.getProductionRoll(currentRollModel.roll.id)
      const nodes = roll?.imageNodes ?? []
      const node = nodes.find((item) => `image:${item.id}` === source)
      if (!node) return
      const current = productionShotReferenceNodeIds(shot).filter((id) => nodes.some((item) => item.id === id))
      const linked = current.includes(node.id)
      if (linked === connected) return
      if (connected && current.length >= MAX_PRODUCTION_SHOT_REFERENCE_FRAMES) return
      session.upsertProductionShot({
        ...shot,
        referenceFrameNodeIds: connected ? [...current, node.id] : current.filter((id) => id !== node.id),
      })
    },
    [currentRollModel, session],
  )

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!currentRollModel) return
      const { source, target, targetHandle } = connection
      const inputKind = flowInputKindForNodeId(source)
      if (target === 'roll') {
        const shotId = shotIdForReferenceHandle(targetHandle)
        const latest = session.getProductionRoll(currentRollModel.roll.id)
        if (shotId && latest?.imageNodes?.some((node) => `image:${node.id}` === source)) {
          setShotReferenceConnection(shotId, source, true)
        }
        return
      }
      if (target === 'shoot') {
        const latest = session.getProductionRoll(currentRollModel.roll.id)
        if (!latest || inputKind === null || targetHandle !== inputKind) return
        if (
          inputKind === 'image' &&
          !latest.imageNodes?.some((node) => `image:${node.id}` === source)
        ) {
          return
        }
        if (
          inputKind === 'text' &&
          !latest.textNodes?.some((node) => `text:${node.id}` === source)
        ) {
          return
        }
        const next =
          inputKind === 'image' || inputKind === 'text'
            ? setProductionShootReferenceNode(latest, source, true)
            : setProductionShootExcludedNode(latest, source, false)
        if (next !== latest) session.upsertProductionRoll(next)
        return
      }
      if (
        !source ||
        !target ||
        (!target.startsWith('image:') && !target.startsWith('text:')) ||
        source === target
      ) {
        return
      }
      if (!inputKind) return
      if (inputKind !== targetHandle) return
      const latest = session.getProductionRoll(currentRollModel.roll.id)
      if (!latest) return
      const next: ProductionRoll | null = target.startsWith('image:')
        ? setProductionImageReferenceNode(
            latest,
            target.slice('image:'.length) as ProductionImageNodeId,
            source,
            true,
          )
        : setProductionTextReferenceNode(
            latest,
            target.slice('text:'.length) as ProductionTextNodeId,
            source,
            true,
          )
      if (next && next !== latest) session.upsertProductionRoll(next)
    },
    [currentRollModel, session, setShotReferenceConnection],
  )

  const onEdgesDelete = useCallback(
    (deleted: Edge[]) => {
      if (!currentRollModel) return
      const original = session.getProductionRoll(currentRollModel.roll.id)
      if (!original) return
      let latest = original
      for (const edge of deleted) {
        if (edge.deletable !== true) continue
        if (edge.target === 'roll') {
          const shotId = shotIdForReferenceHandle(edge.targetHandle)
          if (shotId) setShotReferenceConnection(shotId, edge.source, false)
          continue
        }
        if (edge.target === 'shoot') {
          latest =
            edge.source.startsWith('image:') || edge.source.startsWith('text:')
              ? setProductionShootReferenceNode(latest, edge.source, false)
              : setProductionShootExcludedNode(latest, edge.source, true)
          continue
        }
        if (!edge.target.startsWith('image:') && !edge.target.startsWith('text:')) continue
        const next: ProductionRoll | null = edge.target.startsWith('image:')
          ? setProductionImageReferenceNode(
              latest,
              edge.target.slice('image:'.length) as ProductionImageNodeId,
              edge.source,
              false,
            )
          : setProductionTextReferenceNode(
              latest,
              edge.target.slice('text:'.length) as ProductionTextNodeId,
              edge.source,
              false,
            )
        if (next) latest = next
      }
      if (latest !== original) session.upsertProductionRoll(latest)
    },
    [currentRollModel, session, setShotReferenceConnection],
  )

  const isValidConnection = useCallback(
    (connection: Connection | Edge) => {
      const { source, target, targetHandle } = connection
      const inputKind = flowInputKindForNodeId(source)
      if (target === 'roll') {
        const shotId = shotIdForReferenceHandle(targetHandle)
        const shot = currentRollModel?.shots.find((item) => item.id === shotId)
        if (!shot) return false
        const nodes = currentRollModel?.roll.imageNodes ?? []
        const node = nodes.find(({ id }) => `image:${id}` === source)
        const current = productionShotReferenceNodeIds(shot).filter((id) => nodes.some((item) => item.id === id))
        return (
          node !== undefined &&
          !current.includes(node.id) &&
          current.length < MAX_PRODUCTION_SHOT_REFERENCE_FRAMES
        )
      }
      if (target === 'shoot') {
        if (inputKind === null || targetHandle !== inputKind) return false
        if (inputKind === 'image' || inputKind === 'text') {
          return currentRollModel?.roll.shootReferenceNodeIds?.includes(source) !== true
        }
        return currentRollModel?.roll.shootExcludedNodeIds?.includes(source) === true
      }
      if (
        !source ||
        !target ||
        (!target.startsWith('image:') && !target.startsWith('text:')) ||
        source === target
      ) {
        return false
      }
      if (!inputKind) return false
      if (inputKind !== targetHandle) return false
      const targetNode = target.startsWith('image:')
        ? currentRollModel?.roll.imageNodes?.find((node) => `image:${node.id}` === target)
        : currentRollModel?.roll.textNodes?.find((node) => `text:${node.id}` === target)
      return targetNode?.referenceNodeIds?.includes(source) !== true
    },
    [currentRollModel],
  )

  // 图片节点真正从当前卷删除;素材实体仍只隐藏,不修改字典或其他胶片。
  const removeNode = useCallback(
    (nodeId: string) => {
      if (!currentRollModel) return
      const latest = session.getProductionRoll(currentRollModel.roll.id)
      if (!latest) return
      if (nodeId.startsWith('field:')) {
        const field = latest.fieldNodes?.find((item) => fieldFlowNodeId(item.id) === nodeId)
        const nodePositions = { ...(latest.nodePositions ?? {}) }
        const absolute = absoluteNodePositions(rfNodes)
        for (const childId of field?.nodeIds ?? []) {
          if (!nodePositions[childId]) {
            const position = absolute.get(childId)
            if (position) nodePositions[childId] = position
          }
        }
        delete nodePositions[nodeId]
        session.upsertProductionRoll({
          ...latest,
          fieldNodes: (latest.fieldNodes ?? []).filter((item) => fieldFlowNodeId(item.id) !== nodeId),
          nodePositions,
        })
        return
      }
      if (nodeId.startsWith('label:')) {
        const nodePositions = { ...(latest.nodePositions ?? {}) }
        delete nodePositions[nodeId]
        session.upsertProductionRoll(detachNodeFromFields({
          ...latest,
          labelNodes: (latest.labelNodes ?? []).filter(
            (item) => labelFlowNodeId(item.id) !== nodeId,
          ),
          nodePositions,
        }, nodeId))
        return
      }
      if (nodeId.startsWith('stage:') || nodeId.startsWith('video:')) {
        const nodePositions = { ...(latest.nodePositions ?? {}) }
        delete nodePositions[nodeId]
        session.upsertProductionRoll(detachNodeFromFields({
          ...latest,
          nodePositions,
          ...(nodeId.startsWith('stage:')
            ? { stageNodes: (latest.stageNodes ?? []).filter((node) => `stage:${node.id}` !== nodeId) }
            : { videoNodes: (latest.videoNodes ?? []).filter((node) => `video:${node.id}` !== nodeId) }),
        }, nodeId))
        return
      }
      if (nodeId.startsWith('image:') || nodeId.startsWith('text:')) {
        if (nodeId.startsWith('image:')) {
          for (const shot of currentRollModel.shots) {
            setShotReferenceConnection(shot.id, nodeId, false)
            const updated = session.getProductionShot(shot.id)
            if (updated?.referenceNodeIds?.includes(nodeId)) {
              session.upsertProductionShot({
                ...updated,
                referenceNodeIds: updated.referenceNodeIds.filter((id) => id !== nodeId),
              })
            }
          }
        }
        const nodePositions = { ...(latest.nodePositions ?? {}) }
        delete nodePositions[nodeId]
        const imageNodes = (latest.imageNodes ?? [])
          .filter((node) => `image:${node.id}` !== nodeId)
          .map((node) =>
            node.referenceNodeIds?.includes(nodeId)
              ? {
                  ...node,
                  referenceNodeIds: node.referenceNodeIds.filter((sourceId) => sourceId !== nodeId),
                }
              : node,
          )
        const textNodes = (latest.textNodes ?? [])
          .filter((node) => `text:${node.id}` !== nodeId)
          .map((node) =>
            node.referenceNodeIds?.includes(nodeId)
              ? {
                  ...node,
                  referenceNodeIds: node.referenceNodeIds.filter((sourceId) => sourceId !== nodeId),
                }
              : node,
          )
        session.upsertProductionRoll(detachNodeFromFields({
          ...latest,
          imageNodes,
          textNodes,
          nodePositions,
          ...(latest.shootReferenceNodeIds !== undefined
            ? {
                shootReferenceNodeIds: latest.shootReferenceNodeIds.filter(
                  (sourceId) => sourceId !== nodeId,
                ),
              }
            : {}),
          ...(latest.shootExcludedNodeIds !== undefined
            ? {
                shootExcludedNodeIds: latest.shootExcludedNodeIds.filter(
                  (sourceId) => sourceId !== nodeId,
                ),
              }
            : {}),
        }, nodeId))
        return
      }
      if (latest.hiddenNodeIds?.includes(nodeId)) return
      session.upsertProductionRoll(detachNodeFromFields({
        ...latest,
        hiddenNodeIds: [...(latest.hiddenNodeIds ?? []), nodeId],
        ...(latest.shootExcludedNodeIds !== undefined
          ? {
              shootExcludedNodeIds: latest.shootExcludedNodeIds.filter(
                (sourceId) => sourceId !== nodeId,
              ),
            }
          : {}),
      }, nodeId))
    },
    [currentRollModel, rfNodes, session, setShotReferenceConnection],
  )

  // 工具条添加节点:写入当前卷 addedNodeIds;若卡片此前被隐藏则一并恢复。
  const addNode = useCallback(
    (nodeId: string, position?: CanvasPoint) => {
      if (!currentRollModel) return
      const latest = session.getProductionRoll(currentRollModel.roll.id)
      if (!latest) return
      const kind = flowInputKindForNodeId(nodeId)
      const destination = position ?? (kind ? positionInViewport(kind, latest.id) : undefined)
      session.upsertProductionRoll({
        ...latest,
        addedNodeIds: latest.addedNodeIds?.includes(nodeId)
          ? latest.addedNodeIds
          : [...(latest.addedNodeIds ?? []), nodeId],
        hiddenNodeIds: (latest.hiddenNodeIds ?? []).filter((id) => id !== nodeId),
        ...(latest.shootExcludedNodeIds !== undefined
          ? {
              shootExcludedNodeIds: latest.shootExcludedNodeIds.filter(
                (sourceId) => sourceId !== nodeId,
              ),
            }
          : {}),
        ...(destination
          ? {
              nodePositions: {
                ...(latest.nodePositions ?? {}),
                [nodeId]: destination,
              },
            }
          : {}),
      })
      if (!position) revealNode(latest.id, nodeId)
    },
    [currentRollModel, positionInViewport, revealNode, session],
  )

  const addTextNodeAt = useCallback(
    (position?: CanvasPoint) => {
      if (!currentRollModel) return
      const latest = session.getProductionRoll(currentRollModel.roll.id)
      if (!latest) return
      const now = Date.now()
      const id = createId('ptext') as ProductionTextNodeId
      const nodeId = `text:${id}`
      const destination = position ?? positionInViewport('text', latest.id)
      session.upsertProductionRoll({
        ...latest,
        textNodes: [
          ...(latest.textNodes ?? []),
          {
            id,
            name: t('production.textDefaultName', { index: (latest.textNodes?.length ?? 0) + 1 }),
            text: '',
            format: 'plain',
            createdAt: now,
            updatedAt: now,
          },
        ],
        ...(destination ? { nodePositions: { ...latest.nodePositions, [nodeId]: destination } } : {}),
      })
      if (!position) revealNode(latest.id, nodeId)
    },
    [currentRollModel, positionInViewport, revealNode, session, t],
  )

  const addLabelNodeAt = useCallback(
    (position?: CanvasPoint) => {
      if (!currentRollModel) return
      const latest = session.getProductionRoll(currentRollModel.roll.id)
      if (!latest) return
      const now = Date.now()
      const id = createId('plabel') as ProductionLabelNodeId
      const nodeId = labelFlowNodeId(id)
      const destination = position ?? positionInViewport('label', latest.id)
      session.upsertProductionRoll({
        ...latest,
        labelNodes: [
          ...(latest.labelNodes ?? []),
          { id, text: '', createdAt: now, updatedAt: now },
        ],
        ...(destination
          ? { nodePositions: { ...latest.nodePositions, [nodeId]: destination } }
          : {}),
      })
      setPendingSelection([nodeId])
      if (!position) revealNode(latest.id, nodeId)
    },
    [currentRollModel, positionInViewport, revealNode, session],
  )

  const addFieldNodeAt = useCallback(
    (position?: CanvasPoint) => {
      if (!currentRollModel) return
      const latest = session.getProductionRoll(currentRollModel.roll.id)
      if (!latest) return
      const now = Date.now()
      const id = createId('pfield') as ProductionFieldNodeId
      const nodeId = fieldFlowNodeId(id)
      const destination = position ?? positionInViewport('field', latest.id)
      session.upsertProductionRoll({
        ...latest,
        fieldNodes: [
          ...(latest.fieldNodes ?? []),
          {
            id,
            width: productionCardSizes.field.width,
            height: productionCardSizes.field.height,
            color: 'neutral',
            createdAt: now,
            updatedAt: now,
          },
        ],
        ...(destination
          ? { nodePositions: { ...latest.nodePositions, [nodeId]: destination } }
          : {}),
      })
      setPendingSelection([nodeId])
      if (!position) revealNode(latest.id, nodeId)
    },
    [currentRollModel, positionInViewport, revealNode, session],
  )

  const addImageNodeAt = useCallback(
    (position?: CanvasPoint) => {
      if (!currentRollModel) return
      const latest = session.getProductionRoll(currentRollModel.roll.id)
      if (!latest) return
      const now = Date.now()
      const id = createId('pimage') as ProductionImageNodeId
      const nodeId = `image:${id}`
      const destination = position ?? positionInViewport('image', latest.id)
      const name = productionImageNextDefaultName(latest.imageNodes ?? [], 'generate')
      const rollAspectRatio = rollShootSettings(latest, settings, fixedAspectRatio).aspectRatio
      const aspectRatio =
        rollAspectRatio !== undefined && rollAspectRatio !== 'adaptive'
          ? rollAspectRatio
          : '1:1'
      session.upsertProductionRoll({
        ...latest,
        imageNodes: [
          ...(latest.imageNodes ?? []),
          {
            id,
            name: t(name.key, name.params),
            kind: 'generate',
            prompt: '',
            aspectRatio,
            createdAt: now,
            updatedAt: now,
          },
        ],
        ...(destination ? { nodePositions: { ...latest.nodePositions, [nodeId]: destination } } : {}),
      })
      if (!position) revealNode(latest.id, nodeId)
    },
    [currentRollModel, fixedAspectRatio, positionInViewport, revealNode, session, settings, t],
  )

  const uploadToolbarMedia = async (file: File, kind: 'image' | 'video') => {
    if (!currentRollModel) return
    const rollId = currentRollModel.roll.id
    const nodeId = await addProductionMedia({ session, assetStore }, rollId, { kind, fileName: file.name, blob: file }, {
      nameForRoll: (latest) => {
        if (kind === 'video') return file.name
        const name = productionImageNextDefaultName(latest.imageNodes ?? [], 'upload')
        return t(name.key, name.params)
      },
      positionForRoll: (latest) => positionInViewport(kind, latest.id),
    })
    revealNode(rollId, nodeId)
  }

  const importToolbarMedia = async (rollId: ProductionRollId, entryId: string, sourceAssetId: string, name: string) => {
    const { kind, assetId } = await importMediaMember(dramaId, entryId, sourceAssetId)
    const latest = session.getProductionRoll(rollId)
    if (!latest) throw new UiError('media.library.importFailed')
    const position = positionInViewport(kind, rollId)
    const nodeId = appendProductionMedia(session, latest, { kind, assetId, name, ...(position ? { position } : {}) })
    revealNode(rollId, nodeId)
  }

  const deleteFlowNodes = useCallback(
    (nodes: Node[]) => {
      for (const node of nodes) {
        if (isDeletableFlowNode(node)) removeNode(node.id)
      }
      setContextMenu(null)
    },
    [removeNode],
  )

  const onNodesDelete = useCallback(
    (deleted: Node[]) => {
      deleteFlowNodes(deleted)
    },
    [deleteFlowNodes],
  )

  const onNodeContextMenu = useCallback((event: React.MouseEvent, node: Node) => {
    event.preventDefault()
    event.stopPropagation()
    setEntityPicker(null)
    if (node.selected !== true) {
      setRfNodes((nodes) =>
        nodes.map((item) => ({
          ...item,
          selected: item.id === node.id,
        })),
      )
    }
    const flowPosition = flowInstanceRef.current?.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    }) ?? { x: 0, y: 0 }
    setContextMenu({
      kind: 'node',
      x: event.clientX,
      y: event.clientY,
      flowX: flowPosition.x,
      flowY: flowPosition.y,
      nodeId: node.id,
    })
  }, [])

  const onEdgeContextMenu = useCallback((event: React.MouseEvent, edge: Edge) => {
    event.preventDefault()
    event.stopPropagation()
    setEntityPicker(null)
    setContextMenu({ kind: 'edge', x: event.clientX, y: event.clientY, edgeId: edge.id })
  }, [])

  const onSelectionContextMenu = useCallback((event: React.MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setEntityPicker(null)
    const flowPosition = flowInstanceRef.current?.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    }) ?? { x: 0, y: 0 }
    setContextMenu({
      kind: 'selection',
      x: event.clientX,
      y: event.clientY,
      flowX: flowPosition.x,
      flowY: flowPosition.y,
    })
  }, [])

  const onPaneContextMenu = useCallback((event: React.MouseEvent | MouseEvent) => {
    if (
      event.target instanceof Element &&
      event.target.closest(
        '.react-flow__controls, [data-testid="production-toolbar"]',
      ) !== null
    ) {
      return
    }
    event.preventDefault()
    setEntityPicker(null)
    const flowPosition = flowInstanceRef.current?.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    }) ?? { x: 0, y: 0 }
    setContextMenu({
      kind: 'pane',
      x: event.clientX,
      y: event.clientY,
      flowX: flowPosition.x,
      flowY: flowPosition.y,
    })
  }, [])


  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        inpaintNodeId !== null ||
        imageEditorNodeId !== null ||
        renameTarget !== null ||
        isEditableTarget(event.target)
      ) {
        return
      }
      if (
        event.shiftKey &&
        event.code === 'Digit1' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        event.preventDefault()
        fitCanvas()
        return
      }
      if (event.key === 'Escape') {
        setContextMenu(null)
        setEntityPicker(null)
        clearNodeSelection()
        return
      }
      if (contextMenu !== null || entityPicker !== null || stagePicker !== null) return
      const modifier = event.metaKey || event.ctrlKey
      if (event.shiftKey && !modifier && !event.altKey) {
        if (event.code === 'KeyA') {
          event.preventDefault()
          addLabelNodeAt()
          return
        }
        if (event.code === 'Digit9') {
          event.preventDefault()
          addFieldNodeAt()
          return
        }
      }
      if (modifier && !event.altKey) {
        const key = event.key.toLowerCase()
        const selected = selectedNodesRef.current
        if (key === 'c') {
          if (window.getSelection()?.toString()) return
          if (copyNodes(selected)) event.preventDefault()
          return
        }
        if (key === 'v') {
          if (!nodeClipboard) return
          if (selected.length === 1 && selected[0]?.type === 'shoot') return
          const uploadSelected = currentRollModel?.roll.imageNodes?.some(
            (node) => node.kind === 'upload' && selected.some((item) => item.id === `image:${node.id}`),
          ) ?? false
          if (uploadSelected) return
          if (pasteNodes()) event.preventDefault()
          return
        }
        if (key === 'd') {
          if (duplicateNodes(selected)) event.preventDefault()
          return
        }
        if (key === 'e' && selected.length === 1) {
          if (openRenameNode(selected[0]!)) event.preventDefault()
          return
        }
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault()
        selectAllNodes()
        setContextMenu(null)
        return
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    clearNodeSelection,
    contextMenu,
    copyNodes,
    currentRollModel,
    addFieldNodeAt,
    addLabelNodeAt,
    duplicateNodes,
    entityPicker,
    fitCanvas,
    imageEditorNodeId,
    inpaintNodeId,
    nodeClipboard,
    openRenameNode,
    pasteNodes,
    renameTarget,
    selectAllNodes,
    stagePicker,
  ])

  const menuEntries = useMemo<CanvasMenuEntry[]>(() => {
    if (!contextMenu) return []
    const deleteShortcut = isMacPlatform() ? '⌫' : 'Del'
    const selectAllShortcut = isMacPlatform() ? '⌘A' : 'Ctrl+A'
    const copyShortcut = isMacPlatform() ? '⌘C' : 'Ctrl+C'
    const pasteShortcut = isMacPlatform() ? '⌘V' : 'Ctrl+V'
    const duplicateShortcut = isMacPlatform() ? '⌘D' : 'Ctrl+D'
    const renameShortcut = isMacPlatform() ? '⌘E' : 'Ctrl+E'
    const selectedCount = selectedNodes.length
    const deletableSelected = selectedNodes.filter(isDeletableFlowNode)
    const deleteSelectionEntry: CanvasMenuEntry = {
      type: 'item',
      key: 'delete-selection',
      label: t('production.canvas.deleteSelection', { count: deletableSelected.length }),
      icon: <Trash2 />,
      shortcut: deleteShortcut,
      destructive: true,
      onSelect: () => deleteFlowNodes(deletableSelected),
    }
    const viewEntries: CanvasMenuEntry[] = [
      {
        type: 'item',
        key: 'select-all',
        label: t('production.canvas.selectAll'),
        icon: <SelectionAll />,
        shortcut: selectAllShortcut,
        onSelect: selectAllNodes,
      },
      {
        type: 'item',
        key: 'fit-view',
        label: t('production.canvas.fitView'),
        icon: <ArrowsOut />,
        onSelect: fitCanvas,
      },
    ]

    if (contextMenu.kind === 'pane') {
      return [
        {
          type: 'item',
          key: 'add-character',
          label: t('production.toolbar.addCardAria', {
            kind: t('production.toolbar.kind.character'),
          }),
          icon: <User />,
          onSelect: () =>
            setEntityPicker({
              kind: 'character',
              x: contextMenu.x,
              y: contextMenu.y,
              flowX: contextMenu.flowX,
              flowY: contextMenu.flowY,
            }),
        },
        {
          type: 'item',
          key: 'add-prop',
          label: t('production.toolbar.addCardAria', {
            kind: t('production.toolbar.kind.prop'),
          }),
          icon: <Package />,
          onSelect: () =>
            setEntityPicker({
              kind: 'prop',
              x: contextMenu.x,
              y: contextMenu.y,
              flowX: contextMenu.flowX,
              flowY: contextMenu.flowY,
            }),
        },
        {
          type: 'item',
          key: 'add-set',
          label: t('production.toolbar.addCardAria', {
            kind: t('production.toolbar.kind.set'),
          }),
          icon: <Park />,
          onSelect: () =>
            setEntityPicker({
              kind: 'set',
              x: contextMenu.x,
              y: contextMenu.y,
              flowX: contextMenu.flowX,
              flowY: contextMenu.flowY,
            }),
        },
        {
          type: 'item',
          key: 'add-stage',
          label: t('production.media.addStage'),
          icon: <Cube />,
          onSelect: () => {
            if (activeRollId) {
              setStagePicker({
                rollId: activeRollId,
                position: { x: contextMenu.flowX, y: contextMenu.flowY },
              })
            }
          },
        },
        {
          type: 'item',
          key: 'add-text',
          label: t('production.canvas.addText'),
          icon: <TextT />,
          onSelect: () => addTextNodeAt({ x: contextMenu.flowX, y: contextMenu.flowY }),
        },
        {
          type: 'item',
          key: 'add-image',
          label: t('production.canvas.addImage'),
          icon: <ImageSquare />,
          onSelect: () => addImageNodeAt({ x: contextMenu.flowX, y: contextMenu.flowY }),
        },
        {
          type: 'item',
          key: 'add-label',
          label: t('production.canvas.addLabel'),
          icon: <TextAa />,
          onSelect: () => addLabelNodeAt({ x: contextMenu.flowX, y: contextMenu.flowY }),
        },
        {
          type: 'item',
          key: 'add-field',
          label: t('production.canvas.addField'),
          icon: <FrameCorners />,
          onSelect: () => addFieldNodeAt({ x: contextMenu.flowX, y: contextMenu.flowY }),
        },
        ...(nodeClipboard !== null
          ? [
              {
                type: 'item' as const,
                key: 'paste',
                label: t('production.canvas.paste'),
                icon: <ClipboardText />,
                shortcut: pasteShortcut,
                onSelect: () => pasteNodes({ x: contextMenu.flowX, y: contextMenu.flowY }),
              },
            ]
          : []),
        ...viewEntries,
        ...(deletableSelected.length > 0 ? [deleteSelectionEntry] : []),
      ]
    }

    if (contextMenu.kind === 'edge') {
      const edge = rfEdges.find((item) => item.id === contextMenu.edgeId)
      return [
        ...viewEntries,
        ...(edge?.deletable === true
          ? [
              {
                type: 'item' as const,
                key: 'delete-edge',
                label: t('production.canvas.deleteEdge'),
                icon: <Trash2 />,
                destructive: true,
                onSelect: () => onEdgesDelete([edge]),
              },
            ]
          : []),
      ]
    }

    const menuNodes =
      contextMenu.kind === 'node' && selectedCount <= 1
        ? rfNodes.filter((item) => item.id === contextMenu.nodeId)
        : selectedNodes
    if (menuNodes.length === 0) return viewEntries
    const singleNode = menuNodes.length === 1 ? menuNodes[0]! : null
    const targetKind = singleNode ? (singleNode.type as FlowNodeKind) : null
    const shootTarget = targetKind === 'shoot'
    const copyableNodes = menuNodes.filter((item) =>
      productionNodeCopyable(item.type as FlowNodeKind))
    const canCopy = !shootTarget && copyableNodes.length > 0
    const canPaste = !shootTarget && nodeClipboard !== null
    const canRename =
      singleNode !== null && targetKind !== null && productionNodeRenameable(targetKind)
    const nodeEntries: CanvasMenuEntry[] = [
      ...(canCopy
        ? [
            {
              type: 'item' as const,
              key: 'copy',
              label: t('production.canvas.copy'),
              icon: <Copy />,
              shortcut: copyShortcut,
              onSelect: () => copyNodes(copyableNodes),
            },
          ]
        : []),
      ...(canPaste
        ? [
            {
              type: 'item' as const,
              key: 'paste',
              label: t('production.canvas.paste'),
              icon: <ClipboardText />,
              shortcut: pasteShortcut,
              onSelect: () => pasteNodes({ x: contextMenu.flowX, y: contextMenu.flowY }),
            },
          ]
        : []),
      ...(canCopy
        ? [
            {
              type: 'item' as const,
              key: 'duplicate',
              label: t('production.canvas.duplicate'),
              icon: <CopySimple />,
              shortcut: duplicateShortcut,
              onSelect: () => duplicateNodes(copyableNodes),
            },
          ]
        : []),
      ...(canRename
        ? [
            {
              type: 'item' as const,
              key: 'rename',
              label: t('production.canvas.renameNode'),
              icon: <PencilSimple />,
              shortcut: renameShortcut,
              onSelect: () => {
                if (singleNode) openRenameNode(singleNode)
              },
            },
          ]
        : []),
    ]

    if (singleNode === null) {
      return [
        ...nodeEntries,
        ...viewEntries,
        ...(deletableSelected.length > 0 ? [deleteSelectionEntry] : []),
      ]
    }
    return [
      ...nodeEntries,
      ...viewEntries,
      ...(isDeletableFlowNode(singleNode)
        ? [
            {
              type: 'item' as const,
              key: 'delete-node',
              label:
                singleNode.type === 'image' ||
                singleNode.type === 'text' ||
                singleNode.type === 'stage' ||
                singleNode.type === 'video'
                  ? t('production.canvas.deleteCard')
                  : singleNode.type === 'label'
                    ? t('production.canvas.deleteLabel')
                    : singleNode.type === 'field'
                      ? t('production.canvas.removeField')
                      : t('production.canvas.removeNode'),
              icon: <Trash2 />,
              shortcut: deleteShortcut,
              destructive: true,
              onSelect: () => deleteFlowNodes([singleNode]),
            },
          ]
        : []),
    ]
  }, [
    activeRollId,
    addFieldNodeAt,
    addImageNodeAt,
    addLabelNodeAt,
    addTextNodeAt,
    contextMenu,
    copyNodes,
    deleteFlowNodes,
    duplicateNodes,
    fitCanvas,
    nodeClipboard,
    onEdgesDelete,
    openRenameNode,
    pasteNodes,
    rfEdges,
    rfNodes,
    selectAllNodes,
    selectedNodes,
    t,
  ])

  // 导航项:序号/场名;分镜数与就绪状态不在这里展示。
  const railItems = useMemo<SceneRailItem[]>(
    () =>
      railInputs.map((input) => ({
        sceneId: input.scene.sceneId,
        title: input.scene.headingText,
        omitted: input.scene.omitted,
      })),
    [railInputs],
  )

  // 尾帧接力的全局序列与每卷视图见上方 rollSequence/rollVideo/currentRollModel。
  const flowContext = useMemo<ProductionFlowContextValue | null>(() => {
    if (!currentInput || !currentRollModel) return null
    return {
      session,
      entityStore,
      assetStore,
      settings,
      fixedAspectRatio,
      artStyles,
      scene: currentInput.scene,
      set: currentInput.set,
      characters: currentInput.characters,
      allRolls: currentInput.rolls.map((roll, index) => ({ roll, index: index + 1 })),
      currentRoll: currentRollModel,
      scriptShots: currentInput.scriptShots,
      production: currentInput.production,
      nearNodeId,
      connecting,
      inpaintNodeId,
      openInpaint,
      closeInpaint,
      imageEditorNodeId,
      openImageEditor,
      closeImageEditor,
      removeNode,
      addNode,
      references: rollReferences,
      canvasElement,
      imageGen:
        imageGen === undefined
          ? undefined
          : {
              stateForRef,
              createJob: imageJobs.createJob,
              providers: imageJobs.providers,
              defaultProvider: imageJobs.defaultProvider,
            },
      videoGen:
        videoGen === undefined
          ? undefined
          : {
              createJob: videoJobs.createJob,
              checkPreflight: videoJobs.checkPreflight,
              providers: videoJobs.providers,
              providersLoaded: videoJobs.providersLoaded,
              defaultProvider: videoJobs.defaultProvider,
            },
    }
  }, [
    currentInput,
    currentRollModel,
    nearNodeId,
    connecting,
    inpaintNodeId,
    openInpaint,
    closeInpaint,
    imageEditorNodeId,
    openImageEditor,
    closeImageEditor,
    canvasElement,
    removeNode,
    addNode,
    rollReferences,
    session,
    entityStore,
    assetStore,
    settings,
    fixedAspectRatio,
    artStyles,
    stateForRef,
    imageGen,
    videoGen,
    imageJobs.createJob,
    imageJobs.providers,
    imageJobs.defaultProvider,
    videoJobs.createJob,
    videoJobs.checkPreflight,
    videoJobs.providers,
    videoJobs.providersLoaded,
    videoJobs.defaultProvider,
  ])

  const addRoll = (placement?: { targetRollId: string; edge: 'before' | 'after' }) => {
    if (!currentInput || episodeId === undefined) return
    const roll = session.addProductionRoll(currentInput.scene.sceneId, { placement })
    if (roll) selectRoll(roll.id)
  }

  return (
    <div className="flex h-full flex-col" data-testid="production-view">
      <div
        className="flex shrink-0 items-center gap-2 border-b border-border bg-sidebar px-4 py-2 backdrop-blur-xl"
        data-testid="production-navigation-panel"
      >
        {episodeId !== undefined && (
          <>
            {medium !== 'interactive' && <Select
              value={episodeId}
              onValueChange={(value) => {
                if (value === null) return
                navigate({ name: 'production', episodeId: value })
              }}
            >
              <SelectTrigger size="sm" aria-label={t('production.view.episodeSelect')} className="w-28 shrink-0">
                <span className="flex flex-1 truncate text-left">
                  {session.getEpisodeTitle(episodeId) ?? t('entity.views.unnamedEpisode')}
                </span>
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {episodeIds.map((id) => (
                  <SelectItem key={id} value={id}>
                    {session.getEpisodeTitle(id) ?? id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={showOmitted ? t('production.view.omittedShown') : t('production.view.omittedHidden')}
                    aria-pressed={showOmitted}
                    data-testid="production-show-omitted"
                    onClick={() => setShowOmitted((value) => !value)}
                  />
                }
              >
                <IconSwap state={showOmitted ? 'a' : 'b'} iconA={<Eye />} iconB={<EyeOff />} />
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {showOmitted ? t('production.view.hideOmitted') : t('production.view.showOmitted')}
              </TooltipContent>
            </Tooltip>
            <div aria-hidden="true" className="h-5 w-px shrink-0 bg-border" />
          </>
        )}
        <SceneRail
          items={railItems}
          activeSceneId={currentSceneId}
          onSelect={(sceneId) => {
            if (episodeId === undefined) return
            navigate({ name: 'production', episodeId, sceneId: sceneId as SceneId })
          }}
        />
      </div>
      {episodeId === undefined ? (
        <p className="px-6 py-10 text-sm text-muted-foreground">{t('production.view.noEpisode')}</p>
      ) : activeInputs.length === 0 ? (
        <p className="px-6 py-10 text-sm text-muted-foreground">
          {scenes.length === 0
            ? t('production.view.noScenes')
            : t('production.view.allOmitted')}
        </p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {currentInput && (
            <RollStrip
              key={currentInput.scene.sceneId}
              items={currentInput.rolls.map((roll, index) => {
                const legacySceneId = roll.id === currentInput.legacyRollId ? currentInput.scene.sceneId : undefined
                const version = previewForRoll(roll.id, legacySceneId)
                const videoAssetId = version?.videoAssetId ?? roll.videoSelectedAssetId
                return {
                  roll,
                  index: index + 1,
                  shots: rollShots.get(roll.id) ?? [],
                  ...(videoAssetId && {
                    preview: {
                      videoAssetId,
                      videoUrl: assetStore.url(videoAssetId),
                      ...(videoGen && { loadFrames: loadTimelineFrames }),
                      ...(version?.lastFrameAssetId && { stillUrl: assetStore.url(version.lastFrameAssetId) }),
                    },
                  }),
                }
              })}
              activeRollId={selectedRoll?.id ?? null}
              orderHistory={rollOrderHistory.current}
              session={session}
              settings={settings}
              fixedAspectRatio={fixedAspectRatio}
              artStyles={artStyles}
              providers={videoJobs.providers}
              defaultProvider={videoJobs.defaultProvider}
              onSelect={selectRoll}
              onAdd={() => addRoll()}
              onInsert={(targetRollId, edge) => addRoll({ targetRollId, edge })}
            />
          )}
          {currentRollModel === null ? (
            <ProductionEmptyState onAdd={() => addRoll()} />
          ) : (
            flowContext && (
              <div
                className="production-flow @container/flow relative min-h-0 flex-1"
                data-testid="production-flow"
                ref={setFlowContainerRef}
                onPointerMove={canvasMode.control.mode === 'pan' ? clearNearbyNode : updateNearbyNode}
                onPointerLeave={clearNearbyNode}
              >
                <ProductionFlowContext.Provider value={flowContext}>
                  <ReactFlow
                    key={viewportKey}
                    nodes={canvasNodes}
                    edges={rfEdges}
                    nodeTypes={nodeTypes}
                    onInit={(instance) => {
                      flowInstanceRef.current = instance
                    }}
                    onNodesChange={onNodesChange}
                    onNodeDragStop={onNodeDragStop}
                    onNodesDelete={onNodesDelete}
                    onBeforeDelete={async ({ nodes, edges }) => {
                      const deleting = new Set(nodes.map((node) => node.id))
                      const removable = nodes.filter((node) =>
                        node.selected === true ||
                        !node.parentId ||
                        !deleting.has(node.parentId),
                      )
                      const removableIds = new Set(removable.map((node) => node.id))
                      return {
                        nodes: removable,
                        edges: edges.filter((edge) =>
                          removableIds.has(edge.source) || removableIds.has(edge.target),
                        ),
                      }
                    }}
                    onConnect={onConnect}
                    onConnectStart={() => {
                      setConnecting(true)
                      setNearNodeId(null)
                    }}
                    onConnectEnd={() => setConnecting(false)}
                    onPaneContextMenu={onPaneContextMenu}
                    onNodeContextMenu={onNodeContextMenu}
                    onEdgeContextMenu={onEdgeContextMenu}
                    onSelectionContextMenu={onSelectionContextMenu}
                    onEdgesDelete={onEdgesDelete}
                    isValidConnection={isValidConnection}
                    {...canvasMode.flowProps}
                    zoomOnDoubleClick={inpaintNodeId === null && imageEditorNodeId === null}
                    deleteKeyCode={
                      inpaintNodeId === null && imageEditorNodeId === null
                        ? ['Delete', 'Backspace']
                        : null
                    }
                    connectionLineStyle={{
                      stroke: 'var(--canvas-edge)',
                      strokeWidth: 2,
                    }}
                    {...(initialViewport && { defaultViewport: initialViewport })}
                    onViewportChange={saveViewport}
                    fitView={initialViewport === undefined}
                    minZoom={0.2}
                    maxZoom={1.5}
                    proOptions={{ hideAttribution: true }}
                    colorMode={colorMode}
                  >
                    {/* 点阵调小到 1.5px、颜色走 --canvas-grid-dot:参照 Flora,
                        点阵只在画布上提供微弱的空间参照,不抢卡片视觉。 */}
                    <Background
                      variant={BackgroundVariant.Dots}
                      gap={24}
                      size={1.5}
                      color="var(--canvas-grid-dot)"
                      bgColor="transparent"
                    />
                    {inpaintNodeId === null ? <ProductionCanvasZoomControl /> : (
                      <InpaintBackdrop nodeId={`image:${inpaintNodeId}`} onClose={() => closeInpaint(inpaintNodeId)} />
                    )}
                    {nodeReveal && nodeReveal.rollId === activeRollId && (
                      <RevealCanvasCard nodeId={nodeReveal.nodeId} force={nodeReveal.force} onRevealed={clearNodeReveal} />
                    )}
                  </ReactFlow>
                  {inpaintNodeId === null && (
                    <ProductionToolbar
                      key={currentRollModel.roll.id}
                      control={canvasMode.control}
                      onPickStage={() => setStagePicker({ rollId: currentRollModel.roll.id })}
                      onAddImage={() => addImageNodeAt()}
                      onAddText={() => addTextNodeAt()}
                      onAddLabel={() => addLabelNodeAt()}
                      onAddField={() => addFieldNodeAt()}
                      onUploadMedia={uploadToolbarMedia}
                      onImportMedia={(entryId, assetId, name) => importToolbarMedia(currentRollModel.roll.id, entryId, assetId, name)}
                    />
                  )}
                  <CanvasContextMenu
                    open={contextMenu !== null}
                    anchor={
                      contextMenu === null
                        ? null
                        : { x: contextMenu.x, y: contextMenu.y }
                    }
                    label={t('production.canvas.menu')}
                    entries={menuEntries}
                    onOpenChange={(open) => {
                      if (!open) setContextMenu(null)
                    }}
                  />
                  {renameTarget && (
                    <SceneNameDialog
                      key={`${renameTarget.rollId}:${renameTarget.nodeId}`}
                      title={t('production.canvas.renameNode')}
                      nameLabel={renameTarget.nameLabel}
                      initialName={renameTarget.initialName}
                      submitLabel={t('common.save')}
                      onClose={() => setRenameTarget(null)}
                      onSubmit={commitRename}
                    />
                  )}
                  <EntityPickerMenu
                    picker={entityPicker}
                    onClose={() => setEntityPicker(null)}
                  />
                  {stagePicker && stagePicker.rollId === activeRollId && inpaintNodeId === null && (
                    <ProductionStagePicker
                      getPosition={() => stagePicker.position ?? positionInViewport('stage', stagePicker.rollId)}
                      onClose={() => setStagePicker(null)}
                      onSelect={(nodeId, existing) => {
                        revealNode(stagePicker.rollId, nodeId, existing)
                        setStagePicker(null)
                      }}
                    />
                  )}
                  <ProductionImageEditor
                    source={imageEditorNode}
                    sourcePosition={imageEditorTarget?.position}
                  />
                </ProductionFlowContext.Provider>
              </div>
            )
          )}
        </div>
      )}
    </div>
  )
}

function EntityPickerMenu({
  picker,
  onClose,
}: {
  picker: EntityPickerState | null
  onClose(): void
}) {
  const { t } = useTranslation()
  const groups = useProductionEntityGroups()
  const { addNode, references } = useProductionFlow()
  const anchor = useMemo(() => {
    if (!picker) return null
    return {
      getBoundingClientRect: () =>
        ({
          x: picker.x,
          y: picker.y,
          left: picker.x,
          top: picker.y,
          right: picker.x,
          bottom: picker.y,
          width: 0,
          height: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    }
  }, [picker])

  const group = picker
    ? groups.find((candidate) => candidate.kind === picker.kind)
    : undefined
  if (!picker || !group || !anchor) return null

  const Icon = group.icon
  const visibleNodeIds = new Set([
    ...references.characters.map((entity) => `character:${entity.id}`),
    ...references.props.map((entity) => `prop:${entity.id}`),
    ...references.sets.map((entity) => `set:${entity.id}`),
  ])

  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverContent
        anchor={anchor}
        positionMethod="fixed"
        side="bottom"
        align="start"
        sideOffset={4}
        aria-label={t('production.toolbar.addCardAria', { kind: group.label })}
        data-testid="production-entity-picker"
        className="w-80 p-2"
      >
        <div className="flex items-center gap-1.5 px-1 pb-1.5 text-[11px] font-medium text-muted-foreground">
          <Icon className="size-3.5" />
          <span>{group.label}</span>
        </div>
        <EntityPickerContent
          group={group}
          isVisible={(nodeId) => visibleNodeIds.has(nodeId)}
          autoFocus
          onAdd={(nodeId) => {
            addNode(nodeId, { x: picker.flowX, y: picker.flowY })
            onClose()
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
