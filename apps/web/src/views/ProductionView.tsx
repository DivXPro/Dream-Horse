import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  type Edge,
  type Node,
  type NodeTypes,
  type OnNodesChange,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { BarChart3, EyeOff } from 'lucide-react'
import { useTheme } from 'next-themes'
import { createId } from '@dreamloom/script-core'
import type {
  Character,
  EpisodeId,
  ProductionRoll,
  ProductionSettings,
  ProductionShot,
  Prop,
  SceneId,
} from '@dreamloom/script-core'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { useAppRuntime } from '../runtime.js'
import { useHashRoute } from '../router.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'
import { useVideoGenJobs } from '../videogen/useVideoGenJobs.js'
import { buildSceneFlow } from '../production/flow-model.js'
import {
  ProductionFlowContext,
  type ProductionFlowContextValue,
  type RollFlowModel,
} from '../production/flow-context.js'
import {
  CharacterFlowNode,
  LocationFlowNode,
  PropFlowNode,
  RollFlowNode,
  ShootFlowNode,
} from '../production/nodes.js'
import { RollStrip } from '../production/RollStrip.js'
import { SceneRail, type SceneRailItem } from '../production/SceneRail.js'

const nodeTypes: NodeTypes = {
  roll: RollFlowNode,
  location: LocationFlowNode,
  character: CharacterFlowNode,
  prop: PropFlowNode,
  shoot: ShootFlowNode,
}

/**
 * 制片主页(三层结构):顶部场次 tabs → 胶卷卡条(每卷一卡,点击选中) →
 * 当前选中卷的 flow 画布(素材参考列在左:场地/人物/道具;胶卷节点居中:
 * 分镜卡 + 时间轴;拍摄节点在右:拍摄设置 + 开拍 + 成片,全部输入汇入它)。
 * 胶卷手动管理(卡条末尾「+ 添加胶卷」),一卷 = 一次视频生成
 * (Σ 分镜时长 ≤ 15s)。节点可拖动,位置随 CRDT 持久化。
 */
export function ProductionView() {
  const { session, entityStore, assetStore, imageGen, videoGen } = useAppRuntime()
  const { route, navigate } = useHashRoute()
  // 画布跟随应用主题(而非 OS):React Flow 的 colorMode 驱动其自带
  // chrome(Controls/背景点)的明暗;未挂载时回落 system。
  const { resolvedTheme } = useTheme()
  const colorMode = resolvedTheme === 'dark' || resolvedTheme === 'light' ? resolvedTheme : 'system'
  const imageJobs = useImageGenJobs(imageGen ?? null)
  const videoJobs = useVideoGenJobs(videoGen ?? null)
  const { stateForRef } = imageJobs
  const { stateForScene, stateForRoll } = videoJobs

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

  // 默认取第一集(同 ScriptView);路由里的 episodeId 失效时回落。
  const episodeIds = useMemo(() => session.getEpisodeIds(), [session, version])
  const episodeId = useMemo(() => {
    const requested = route.name === 'production' ? route.episodeId : undefined
    return (requested && (episodeIds as string[]).includes(requested)
      ? requested
      : episodeIds[0]) as EpisodeId | undefined
  }, [episodeIds, route])

  const projection = useMemo(
    () => (episodeId ? session.getEpisodeProjection(entityStore, episodeId) : null),
    [session, entityStore, episodeId, version],
  )
  const scenes = useMemo(() => projection?.scenes ?? [], [projection])

  const settings = useMemo(() => session.getProductionSettings(), [session, version])

  // 每场的派生输入:制片胶卷 / 制片分镜 / 剧本分镜 / 制片状态 / 地点 / 出场人物
  // (剧本分镜 mentions 并集,按出场顺序去重)。
  const sceneInputs = useMemo(
    () =>
      scenes.map((scene) => {
        const rolls = session.getProductionRollsByScene(scene.sceneId)
        const shots = session.getProductionShotsByScene(scene.sceneId)
        const scriptShots = session.getShotsByScene(scene.sceneId)
        const production = session.getSceneProduction(scene.sceneId)
        const location = scene.locationId
          ? (entityStore.getLocation(scene.locationId) ?? null)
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
        return { scene, rolls, shots, scriptShots, production, location, characters }
      }),
    [scenes, session, entityStore, version],
  )

  // 场次分流:导航默认隐藏剧本里标为 OMITTED 的场,顶部「已省略」开关可
  // 临时显示(置灰);OMITTED 场始终不进接力链与统计。
  const activeInputs = sceneInputs
  const [showOmitted, setShowOmitted] = useState(false)
  const railInputs = useMemo(
    () =>
      showOmitted
        ? activeInputs
        : activeInputs.filter((input) => input.scene.status !== 'omitted'),
    [activeInputs, showOmitted],
  )
  const sequenceInputs = useMemo(
    () => activeInputs.filter((input) => input.scene.status !== 'omitted'),
    [activeInputs],
  )
  const omittedCount = activeInputs.length - sequenceInputs.length

  // 当前场次:路由 sceneId 有效则用之,否则回落第一场并回写 URL。
  const currentInput = useMemo(() => {
    const requested = route.name === 'production' ? route.sceneId : undefined
    return (
      railInputs.find((input) => input.scene.sceneId === requested) ?? railInputs[0] ?? null
    )
  }, [railInputs, route])
  const currentSceneId = currentInput?.scene.sceneId ?? null
  useEffect(() => {
    if (
      currentSceneId !== null &&
      episodeId !== undefined &&
      (route.name !== 'production' || route.sceneId !== currentSceneId)
    ) {
      navigate({ name: 'production', episodeId, sceneId: currentSceneId })
    }
  }, [currentSceneId, episodeId, route, navigate])

  // 全剧胶卷全局序列(场 order, 卷 order):尾帧接力在卷间与跨场次传递。
  const rollSequence = useMemo(
    () =>
      sequenceInputs.flatMap((input) =>
        input.rolls.map((roll, index) => ({
          sceneId: input.scene.sceneId,
          roll,
          isFirstOfScene: index === 0,
        })),
      ),
    [sequenceInputs],
  )

  // 每卷的视频视图:新 job 按 rollId 分组;无 rollId 的旧 job 归到该场第一卷。
  const rollVideo = useMemo(() => {
    const map = new Map<string, ReturnType<typeof stateForRoll>>()
    for (const item of rollSequence) {
      map.set(
        item.roll.id,
        stateForRoll(item.roll.id, item.isFirstOfScene ? item.sceneId : undefined),
      )
    }
    return map
  }, [rollSequence, stateForRoll])

  // 本场各卷的分镜(卷内 order 排序);防御:rollId 缺失或指向不存在卷的
  // 分镜并入第一卷展示。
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
    const firstRoll = currentInput.rolls[0]
    if (orphans.length > 0 && firstRoll) {
      byRoll.set(firstRoll.id, [...(byRoll.get(firstRoll.id) ?? []), ...orphans])
    }
    return byRoll
  }, [currentInput])

  // 选中卷:画布内状态,不入路由;切场/删卷后回落到该场第一卷。
  const [selectedRollId, setSelectedRollId] = useState<string | null>(null)
  useEffect(() => {
    setSelectedRollId(null)
  }, [currentSceneId])
  const selectedRoll =
    currentInput?.rolls.find((roll) => roll.id === selectedRollId) ??
    currentInput?.rolls[0] ??
    null

  // 当前卷的画布数据(含接力上下文)。
  const currentRollModel = useMemo<RollFlowModel | null>(() => {
    if (!currentInput || !selectedRoll) return null
    const index = currentInput.rolls.findIndex((roll) => roll.id === selectedRoll.id)
    const globalIndex = rollSequence.findIndex((item) => item.roll.id === selectedRoll.id)
    const prev = globalIndex > 0 ? rollSequence[globalIndex - 1]! : null
    return {
      roll: selectedRoll,
      index: index + 1,
      shots: rollShots.get(selectedRoll.id) ?? [],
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
  }, [currentInput, selectedRoll, rollSequence, rollVideo, rollShots])

  // 当前卷 @到的道具(参考素材列):mentions 并集,按出场顺序去重。
  const currentProps = useMemo(() => {
    if (!currentRollModel) return []
    const seen = new Set<string>()
    const props: Prop[] = []
    for (const shot of currentRollModel.shots) {
      for (const mention of shot.mentions ?? []) {
        if (!('propId' in mention) || seen.has(mention.propId)) continue
        seen.add(mention.propId)
        const prop = entityStore.getProp(mention.propId)
        if (prop) props.push(prop)
      }
    }
    return props
  }, [currentRollModel, entityStore, version])

  // flow 节点/边(纯模型):只画当前选中卷。
  const flow = useMemo(() => {
    if (!currentInput || !currentRollModel) return { nodes: [], edges: [] }
    return buildSceneFlow({
      location: currentInput.location,
      characters: currentInput.characters,
      props: currentProps,
      shots: currentRollModel.shots,
      overrides: currentInput.production.nodePositions,
    })
  }, [currentInput, currentRollModel, currentProps])

  const [rfNodes, setRfNodes] = useState<Node[]>([])
  useEffect(() => {
    const nodes: Node[] = flow.nodes.map((node) => ({
      id: node.id,
      type: node.kind,
      position: { x: node.x, y: node.y },
      data:
        node.kind === 'location'
          ? { locationId: node.id.slice('location:'.length) }
          : node.kind === 'character'
            ? { characterId: node.character!.id }
            : node.kind === 'prop'
              ? { propId: node.prop!.id }
              : {},
    }))
    setRfNodes(nodes)
  }, [flow])

  const rfEdges = useMemo<Edge[]>(
    () =>
      flow.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        type: 'bezier',
        style: {
          // 连线颜色走主题 token(--canvas-edge),不再吃 React Flow 默认值。
          stroke: 'var(--canvas-edge)',
          strokeWidth: 2,
          ...(edge.kind === 'reference' ? { opacity: 0.45 } : {}),
        },
      })),
    [flow.edges],
  )

  // 拖动落盘:所有节点(胶卷/拍摄/素材)都写 SceneProduction.nodePositions。
  const onNodesChange = useCallback<OnNodesChange>((changes) => {
    setRfNodes((nodes) => applyNodeChanges(changes, nodes))
  }, [])
  const onNodeDragStop = useCallback(
    (_event: unknown, node: Node) => {
      if (!currentInput) return
      const position = { x: node.position.x, y: node.position.y }
      const latest = session.getSceneProduction(currentInput.scene.sceneId)
      session.patchSceneProduction(currentInput.scene.sceneId, {
        nodePositions: { ...(latest.nodePositions ?? {}), [node.id]: position },
      })
    },
    [currentInput, session],
  )

  // 导航项:序号/场名/分镜数;就绪状态不在这里展示(见开拍节点就绪清单)。
  const railItems = useMemo<SceneRailItem[]>(
    () =>
      railInputs.map((input) => ({
        sceneId: input.scene.sceneId,
        title: input.scene.headingText,
        shotCount: input.shots.length,
        omitted: input.scene.status === 'omitted',
      })),
    [railInputs],
  )

  // 影片统计:场次数 / 制片分镜数 / 有图分镜 / 已成片(OMITTED 场不计)。
  const stats = useMemo(() => {
    let shotCount = 0
    let imaged = 0
    let filmed = 0
    for (const input of sequenceInputs) {
      shotCount += input.shots.length
      imaged += input.shots.filter((shot) => shot.imageAssetId !== undefined).length
      if (stateForScene(input.scene.sceneId).versions.length > 0) filmed += 1
    }
    return { rolls: sequenceInputs.length, shots: shotCount, imaged, filmed }
  }, [sequenceInputs, stateForScene])

  const updateSettings = useCallback(
    (patch: Partial<ProductionSettings>) => {
      const latest = session.getProductionSettings()
      const next: ProductionSettings = { ...latest, ...patch }
      // 空串/undefined 等价于未设置,保持 CRDT 里的存储干净。
      if (next.artStyle === '') delete next.artStyle
      if (next.aspectRatio === undefined) delete next.aspectRatio
      if (next.resolution === undefined) delete next.resolution
      session.setProductionSettings(next)
    },
    [session],
  )

  // 尾帧接力的全局序列与每卷视图见上方 rollSequence/rollVideo/currentRollModel。
  const flowContext = useMemo<ProductionFlowContextValue | null>(() => {
    if (!currentInput || !currentRollModel) return null
    return {
      session,
      entityStore,
      assetStore,
      settings,
      updateSettings,
      scene: currentInput.scene,
      location: currentInput.location,
      characters: currentInput.characters,
      allRolls: currentInput.rolls.map((roll, index) => ({ roll, index: index + 1 })),
      currentRoll: currentRollModel,
      scriptShots: currentInput.scriptShots,
      production: currentInput.production,
      imageGen:
        imageGen === undefined
          ? undefined
          : { stateForRef, createJob: imageJobs.createJob, maxReferences: imageJobs.maxReferences },
      videoGen:
        videoGen === undefined
          ? undefined
          : { createJob: videoJobs.createJob, providers: videoJobs.providers, defaultProvider: videoJobs.defaultProvider },
    }
  }, [
    currentInput,
    currentRollModel,
    session,
    entityStore,
    assetStore,
    settings,
    updateSettings,
    stateForRef,
    imageGen,
    videoGen,
    imageJobs.createJob,
    imageJobs.maxReferences,
    videoJobs.createJob,
    videoJobs.providers,
    videoJobs.defaultProvider,
  ])

  // 胶卷手动管理:在当前场次末尾追加一卷(空卷允许存在),并选中新卷。
  const addRoll = () => {
    if (!currentInput || episodeId === undefined) return
    const id = createId('proll') as ProductionRoll['id']
    session.upsertProductionRoll({
      id,
      episodeId,
      sceneId: currentInput.scene.sceneId,
      order: currentInput.rolls.length,
      createdAt: Date.now(),
    })
    setSelectedRollId(id)
  }

  return (
    <div className="flex h-full flex-col" data-testid="production-view">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-sidebar px-6 py-3 backdrop-blur-xl">
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {episodeId !== undefined && (
            <Select
              value={episodeId}
              onValueChange={(value) => {
                if (value === null) return
                navigate({ name: 'production', episodeId: value })
              }}
            >
              <SelectTrigger size="sm" aria-label="选择剧集" className="w-28">
                <span className="flex flex-1 truncate text-left">
                  {session.getEpisodeTitle(episodeId) ?? '未命名'}
                </span>
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {episodeIds.map((id) => (
                  <SelectItem key={id} value={id}>
                    {session.getEpisodeTitle(id) ?? id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {/* 拍摄设置(风格/画幅/清晰度/制作水平)收口在画布拍摄节点上。 */}
          <Button
            variant="outline"
            size="sm"
            aria-pressed={showOmitted}
            aria-label={`已省略 (${omittedCount})`}
            data-testid="production-show-omitted"
            disabled={omittedCount === 0}
            onClick={() => setShowOmitted((value) => !value)}
          >
            <EyeOff data-icon="inline-start" />
            已省略 {omittedCount}
          </Button>
          <Popover>
            <PopoverTrigger
              render={
                <Button variant="outline" size="sm" aria-label="影片统计" data-testid="production-stats" />
              }
            >
              <BarChart3 data-icon="inline-start" />
              统计
            </PopoverTrigger>
            <PopoverContent align="end" className="w-48">
              <PopoverTitle>影片统计</PopoverTitle>
              <dl className="mt-2 flex flex-col gap-1 text-xs">
                {(
                  [
                    ['场次数', stats.rolls],
                    ['制片分镜', stats.shots],
                    ['有图分镜', stats.imaged],
                    ['已成片', stats.filmed],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="flex items-center justify-between">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-medium" data-testid={`production-stat-${label}`}>
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </PopoverContent>
          </Popover>
        </div>
      </div>
      {episodeId === undefined ? (
        <p className="px-6 py-10 text-sm text-muted-foreground">还没有剧集,去写作页新建一集。</p>
      ) : activeInputs.length === 0 ? (
        <p className="px-6 py-10 text-sm text-muted-foreground">
          {scenes.length === 0
            ? '本集还没有场次,去剧本里写一场戏,这里会自动生成胶卷。'
            : '本集的场次都在剧本里标为 OMITTED,打开顶部「已省略」开关即可查看。'}
        </p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <SceneRail
            items={railItems}
            activeSceneId={currentSceneId}
            onSelect={(sceneId) => {
              if (episodeId === undefined) return
              navigate({ name: 'production', episodeId, sceneId: sceneId as SceneId })
            }}
          />
          {currentInput && (
            <RollStrip
              items={currentInput.rolls.map((roll, index) => ({
                roll,
                index: index + 1,
                shots: rollShots.get(roll.id) ?? [],
              }))}
              activeRollId={selectedRoll?.id ?? null}
              session={session}
              onSelect={setSelectedRollId}
              onAdd={addRoll}
            />
          )}
          {currentRollModel === null ? (
            <p
              className="px-6 py-10 text-sm text-muted-foreground"
              data-testid="production-no-roll"
            >
              本场还没有胶卷,点上方「+ 添加胶卷」新建一卷。
            </p>
          ) : (
            flowContext && (
              <div className="min-h-0 flex-1" data-testid="production-flow">
                <ProductionFlowContext.Provider value={flowContext}>
                  <ReactFlow
                    nodes={rfNodes}
                    edges={rfEdges}
                    nodeTypes={nodeTypes}
                    onNodesChange={onNodesChange}
                    onNodeDragStop={onNodeDragStop}
                    fitView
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
                    <Controls showInteractive={false} />
                  </ReactFlow>
                </ProductionFlowContext.Provider>
              </div>
            )
          )}
        </div>
      )}
    </div>
  )
}
