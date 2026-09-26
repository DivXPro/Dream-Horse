import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
  type NodeTypes,
  type OnNodesChange,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { ArchiveRestore, BarChart3 } from 'lucide-react'
import { useTheme } from 'next-themes'
import { createId } from '@dreamloom/script-core'
import type {
  Character,
  EpisodeId,
  ProductionRoll,
  ProductionSettings,
  ProductionShot,
  SceneId,
} from '@dreamloom/script-core'
import { Input } from '@/components/ui/input'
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
import { buildSceneFlow, missingShootPrerequisites } from '../production/flow-model.js'
import {
  ProductionFlowContext,
  type ProductionFlowContextValue,
  type RollFlowModel,
} from '../production/flow-context.js'
import {
  AddShotFlowNode,
  CharacterFlowNode,
  LocationFlowNode,
  ShootFlowNode,
  ShotFlowNode,
} from '../production/nodes.js'
import { RollStrip } from '../production/RollStrip.js'
import { SceneRail, type SceneRailItem } from '../production/SceneRail.js'

/**
 * 美术风格预设(影片级)。`__custom__` 选中时展开一个自由输入框,
 * 输入内容即 artStyle;空串视为「无」(不存进设置)。
 */
const ART_STYLE_NONE = '__none__'
const ART_STYLE_CUSTOM = '__custom__'
const ART_STYLE_PRESETS = ['黑色电影', '长镜头', '音乐MV'] as const

const RESOLUTION_DEFAULT = '__default__'
const RESOLUTIONS = ['480p', '720p', '1080p'] as const

const PRODUCTION_LEVELS = [
  { value: 'classic', label: '自媒体' },
  { value: 'ultra', label: '院线级' },
] as const

const nodeTypes: NodeTypes = {
  shot: ShotFlowNode,
  addShot: AddShotFlowNode,
  location: LocationFlowNode,
  character: CharacterFlowNode,
  shoot: ShootFlowNode,
}

/**
 * 制片主页(参考 Laper 三层结构):顶部场次 tabs → 胶卷卡条(每卷一卡,
 * 点击选中) → 当前选中卷的 flow 画布(参考列在左,分镜并列主列在中,
 * 开拍/成片节点在右)。胶卷手动管理(卡条末尾「+ 添加胶卷」),一卷 = 一次
 * 视频生成(Σ 分镜时长 ≤ 15s)。节点可拖动,位置随 CRDT 持久化。
 */
export function ProductionView() {
  const { session, entityStore, assetStore, imageGen, videoGen } = useAppRuntime()
  const { route, navigate } = useHashRoute()
  // 画布跟随应用主题(而非 OS):React Flow 的 colorMode 驱动其自带
  // chrome(Controls/MiniMap/背景点)的明暗;未挂载时回落 system。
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

  // 软删除分流:excludedFromProduction 的场次不进导航/统计/接力链,
  // 只出现在顶部「已移除」列表里等恢复。
  const activeInputs = useMemo(
    () => sceneInputs.filter((input) => input.production.excludedFromProduction !== true),
    [sceneInputs],
  )
  const removedInputs = useMemo(
    () => sceneInputs.filter((input) => input.production.excludedFromProduction === true),
    [sceneInputs],
  )

  // 当前场次:路由 sceneId 有效则用之,否则回落第一场并回写 URL。
  const currentInput = useMemo(() => {
    const requested = route.name === 'production' ? route.sceneId : undefined
    return (
      activeInputs.find((input) => input.scene.sceneId === requested) ?? activeInputs[0] ?? null
    )
  }, [activeInputs, route])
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
      activeInputs.flatMap((input) =>
        input.rolls.map((roll, index) => ({
          sceneId: input.scene.sceneId,
          roll,
          isFirstOfScene: index === 0,
        })),
      ),
    [activeInputs],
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

  // flow 节点/边(纯模型):只画当前选中卷。
  const flow = useMemo(() => {
    if (!currentInput || !currentRollModel) return { nodes: [], edges: [] }
    return buildSceneFlow({
      location: currentInput.location,
      characters: currentInput.characters,
      shots: currentRollModel.shots,
      overrides: currentInput.production.nodePositions,
    })
  }, [currentInput, currentRollModel])

  const [rfNodes, setRfNodes] = useState<Node[]>([])
  useEffect(() => {
    const nodes: Node[] = flow.nodes.map((node) => ({
      id: node.id,
      type: node.kind,
      position: { x: node.x, y: node.y },
      draggable: node.kind !== 'addShot',
      data:
        node.kind === 'shot'
          ? {
              shot: node.shot,
              index: (currentRollModel?.shots.findIndex((s) => s.id === node.shot!.id) ?? -1) + 1,
            }
          : node.kind === 'location'
            ? { locationId: node.id.slice('location:'.length) }
            : node.kind === 'character'
              ? { characterId: node.character!.id }
              : {},
    }))
    setRfNodes(nodes)
  }, [flow, currentRollModel])

  const rfEdges = useMemo<Edge[]>(
    () =>
      flow.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        type: 'bezier',
        ...(edge.kind === 'reference'
          ? { style: { strokeDasharray: '4 4', opacity: 0.45 } }
          : { markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 } }),
      })),
    [flow.edges],
  )

  // 拖动落盘:分镜写自己的 canvasX/Y,其余节点(开拍/参考)写
  // SceneProduction.nodePositions;添加节点不可拖。
  const onNodesChange = useCallback<OnNodesChange>((changes) => {
    setRfNodes((nodes) => applyNodeChanges(changes, nodes))
  }, [])
  const onNodeDragStop = useCallback(
    (_event: unknown, node: Node) => {
      if (!currentInput) return
      const position = { x: node.position.x, y: node.position.y }
      if (node.id.startsWith('shot:')) {
        const shotId = node.id.slice('shot:'.length)
        const shot = currentInput.shots.find((item) => item.id === shotId)
        if (shot) session.upsertProductionShot({ ...shot, ...position })
        return
      }
      if (node.id === 'addShot') return
      const latest = session.getSceneProduction(currentInput.scene.sceneId)
      session.patchSceneProduction(currentInput.scene.sceneId, {
        nodePositions: { ...(latest.nodePositions ?? {}), [node.id]: position },
      })
    },
    [currentInput, session],
  )

  // 导航项:就绪状态按各卷开拍前置检查聚合(无卷时按空卷计)。
  const railItems = useMemo<SceneRailItem[]>(
    () =>
      activeInputs.map((input) => {
        const locationBound = input.scene.locationId !== null && input.location !== null
        const issues =
          input.rolls.length === 0
            ? missingShootPrerequisites({ locationBound, characters: input.characters, shots: [] })
                .length
            : input.rolls.reduce(
                (sum, roll) =>
                  sum +
                  missingShootPrerequisites({
                    locationBound,
                    characters: input.characters,
                    shots: input.shots.filter((shot) => shot.rollId === roll.id),
                  }).length,
                0,
              )
        return {
          sceneId: input.scene.sceneId,
          title: input.scene.headingText,
          shotCount: input.shots.length,
          issues,
          filmed: stateForScene(input.scene.sceneId).versions.length > 0,
        }
      }),
    [activeInputs, stateForScene],
  )

  // 影片统计:场次数 / 制片分镜数 / 有图分镜 / 已成片(只算未移除的)。
  const stats = useMemo(() => {
    let shotCount = 0
    let imaged = 0
    let filmed = 0
    for (const input of activeInputs) {
      shotCount += input.shots.length
      imaged += input.shots.filter((shot) => shot.imageAssetId !== undefined).length
      if (stateForScene(input.scene.sceneId).versions.length > 0) filmed += 1
    }
    return { rolls: activeInputs.length, shots: shotCount, imaged, filmed }
  }, [activeInputs, stateForScene])

  const updateSettings = (patch: Partial<ProductionSettings>) => {
    const next: ProductionSettings = { ...settings, ...patch }
    // 空串等价于未设置,保持 CRDT 里的存储干净。
    if (next.artStyle === '') delete next.artStyle
    session.setProductionSettings(next)
  }

  const artStyleValue =
    settings.artStyle === undefined || settings.artStyle === ''
      ? ART_STYLE_NONE
      : (ART_STYLE_PRESETS as readonly string[]).includes(settings.artStyle)
        ? settings.artStyle
        : ART_STYLE_CUSTOM

  // 尾帧接力的全局序列与每卷视图见上方 rollSequence/rollVideo/currentRollModel。
  const flowContext = useMemo<ProductionFlowContextValue | null>(() => {
    if (!currentInput || !currentRollModel) return null
    return {
      session,
      entityStore,
      assetStore,
      settings,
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
          : { stateForRef, createJob: imageJobs.createJob },
      videoGen:
        videoGen === undefined
          ? undefined
          : { createJob: videoJobs.createJob },
    }
  }, [
    currentInput,
    currentRollModel,
    session,
    entityStore,
    assetStore,
    settings,
    stateForRef,
    imageGen,
    videoGen,
    imageJobs.createJob,
    videoJobs.createJob,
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
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-6 py-3">
        <h1 className="flex items-baseline gap-2 text-base font-semibold">
          制片
          <span className="text-sm font-normal text-muted-foreground">{scenes.length}</span>
        </h1>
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
          <Select
            value={artStyleValue}
            onValueChange={(value) => {
              if (value === null) return
              if (value === ART_STYLE_NONE || value === ART_STYLE_CUSTOM) {
                updateSettings({ artStyle: '' })
              } else {
                updateSettings({ artStyle: value })
              }
            }}
          >
            <SelectTrigger size="sm" aria-label="美术风格" className="w-28">
              <span className="flex flex-1 truncate text-left">
                {artStyleValue === ART_STYLE_NONE
                  ? '无风格'
                  : artStyleValue === ART_STYLE_CUSTOM
                    ? '自定义'
                    : artStyleValue}
              </span>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectItem value={ART_STYLE_NONE}>无</SelectItem>
              {ART_STYLE_PRESETS.map((preset) => (
                <SelectItem key={preset} value={preset}>
                  {preset}
                </SelectItem>
              ))}
              <SelectItem value={ART_STYLE_CUSTOM}>自定义…</SelectItem>
            </SelectContent>
          </Select>
          {artStyleValue === ART_STYLE_CUSTOM && (
            <Input
              aria-label="自定义美术风格"
              placeholder="输入风格…"
              className="h-7 w-32 text-xs"
              value={settings.artStyle ?? ''}
              onChange={(event) => updateSettings({ artStyle: event.target.value })}
            />
          )}
          <Select
            value={settings.resolution ?? RESOLUTION_DEFAULT}
            onValueChange={(value) => {
              if (value === null) return
              if (value === RESOLUTION_DEFAULT) {
                const next = { ...settings }
                delete next.resolution
                session.setProductionSettings(next)
              } else {
                updateSettings({ resolution: value as (typeof RESOLUTIONS)[number] })
              }
            }}
          >
            <SelectTrigger size="sm" aria-label="清晰度" className="w-24">
              <span className="flex flex-1 text-left">{settings.resolution ?? '清晰度'}</span>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectItem value={RESOLUTION_DEFAULT}>默认</SelectItem>
              {RESOLUTIONS.map((resolution) => (
                <SelectItem key={resolution} value={resolution}>
                  {resolution}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={settings.productionLevel ?? 'classic'}
            onValueChange={(value) => {
              if (value === null) return
              updateSettings({ productionLevel: value as 'classic' | 'ultra' })
            }}
          >
            <SelectTrigger size="sm" aria-label="制作水平" className="w-24">
              <span className="flex flex-1 text-left">
                {settings.productionLevel === 'ultra' ? '院线级' : '自媒体'}
              </span>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {PRODUCTION_LEVELS.map((level) => (
                <SelectItem key={level.value} value={level.value}>
                  {level.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {removedInputs.length > 0 && (
            <Popover>
              <PopoverTrigger
                render={
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`已移除的胶卷(${removedInputs.length})`}
                    data-testid="production-removed"
                  />
                }
              >
                <ArchiveRestore data-icon="inline-start" />
                已移除 {removedInputs.length}
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64">
                <PopoverTitle>已移除的胶卷</PopoverTitle>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  剧本正文不受影响,恢复后镜头与定稿原样回来。
                </p>
                <ol className="mt-2 flex flex-col gap-0.5" data-testid="production-removed-list">
                  {removedInputs.map((input) => (
                    <li
                      key={input.scene.sceneId}
                      className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs hover:bg-muted/40"
                    >
                      <span className="min-w-0 flex-1 truncate" title={input.scene.headingText}>
                        {input.scene.headingText}
                      </span>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() =>
                          session.patchSceneProduction(input.scene.sceneId, {
                            excludedFromProduction: false,
                          })
                        }
                      >
                        恢复
                      </Button>
                    </li>
                  ))}
                </ol>
              </PopoverContent>
            </Popover>
          )}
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
            : '所有场次都已移除,可在顶部「已移除」列表恢复。'}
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
            onRemove={(sceneId) =>
              session.patchSceneProduction(sceneId as SceneId, { excludedFromProduction: true })
            }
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
                    <Background variant={BackgroundVariant.Dots} gap={24} size={2} />
                    <MiniMap pannable zoomable className="!bg-background" />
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
