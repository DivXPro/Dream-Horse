import { useEffect, useMemo, useRef, useState } from 'react'
import { BarChart3 } from 'lucide-react'
import type { Character, EpisodeId, ProductionSettings } from '@dreamloom/script-core'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { RollCard } from '../components/RollCard.js'
import type { RollImageGen, RollVideoGen } from '../components/RollCard.js'
import { useAppRuntime } from '../runtime.js'
import { useHashRoute } from '../router.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'
import { useVideoGenJobs } from '../videogen/useVideoGenJobs.js'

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

/**
 * 制片主页:Laper 式胶卷流水线。顶部是影片级设置(美术风格/清晰度/
 * 制作水平)与影片统计;主体是一条横向胶卷带,每场戏一卡 RollCard
 * (场景 → 文字分镜 → 分镜图定稿 → 开机拍摄),前一卷的尾帧是后一卷
 * 「尾帧接力」的素材。分镜定稿的自动应用遵循与角色链相同的所有权规则:
 * 空槽自由填入,替换仅限本视图发起的任务。
 */
export function ProductionView() {
  const { session, entityStore, assetStore, imageGen, videoGen } = useAppRuntime()
  const { route, navigate } = useHashRoute()
  const imageJobs = useImageGenJobs(imageGen ?? null)
  const videoJobs = useVideoGenJobs(videoGen ?? null)
  const { stateForRef } = imageJobs
  const { stateForScene } = videoJobs
  // 本视图发起的定稿任务(sceneId → jobId):只有它们可以替换已有定稿图。
  const startedStoryboardJobs = useRef(new Map<string, string>())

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

  // 每场的派生输入:镜头表 / 制片状态 / 地点 / 出场人物(mentions 并集)。
  const rollInputs = useMemo(
    () =>
      scenes.map((scene) => {
        const shots = session.getShotsByScene(scene.sceneId)
        const production = session.getSceneProduction(scene.sceneId)
        const location = scene.locationId
          ? (entityStore.getLocation(scene.locationId) ?? null)
          : null
        const seen = new Set<string>()
        const characters: Character[] = []
        for (const shot of shots) {
          for (const mention of shot.mentions ?? []) {
            if (seen.has(mention.characterId)) continue
            seen.add(mention.characterId)
            const character = entityStore.getCharacter(mention.characterId)
            if (character) characters.push(character)
          }
        }
        return { scene, shots, production, location, characters }
      }),
    [scenes, session, entityStore, version],
  )

  // 定稿自动应用:空槽自由填入;替换仅限 startedStoryboardJobs 里的任务。
  useEffect(() => {
    for (const scene of scenes) {
      const state = stateForRef(scene.sceneId)
      if (state.assetId === null) continue
      const production = session.getSceneProduction(scene.sceneId)
      const owned = startedStoryboardJobs.current.get(scene.sceneId) === state.succeededJobId
      if (production.storyboardAssetId === undefined || owned) {
        if (production.storyboardAssetId !== state.assetId) {
          session.patchSceneProduction(scene.sceneId, { storyboardAssetId: state.assetId })
        }
      }
    }
  }, [scenes, stateForRef, session])

  // 堪景图兜底:胶卷卡内联生成的堪景图,在地点仍是空槽时回填实体。
  const locations = useMemo(() => entityStore.getLocations(), [entityStore, version])
  useEffect(() => {
    for (const location of locations) {
      if (location.imageAssetId !== undefined) continue
      const state = stateForRef(location.id)
      if (state.assetId !== null) {
        entityStore.upsertLocation({ ...location, imageAssetId: state.assetId })
      }
    }
  }, [locations, stateForRef, entityStore])

  // 影片统计:胶卷数 / 镜头数 / 已定稿 / 已成片。
  const stats = useMemo(() => {
    let shotCount = 0
    let storyboarded = 0
    let filmed = 0
    for (const input of rollInputs) {
      shotCount += input.shots.length
      if (
        input.production.storyboardAssetId !== undefined ||
        stateForRef(input.scene.sceneId).assetId !== null
      ) {
        storyboarded += 1
      }
      if (stateForScene(input.scene.sceneId).versions.length > 0) filmed += 1
    }
    return { rolls: rollInputs.length, shots: shotCount, storyboarded, filmed }
  }, [rollInputs, stateForRef, stateForScene])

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

  // 传给胶卷卡的生图链:包一层 createJob 记录本视图发起的定稿任务。
  const rollImageGen = useMemo<RollImageGen | undefined>(
    () =>
      imageGen === undefined
        ? undefined
        : {
            stateForRef,
            createJob: async (body) => {
              const job = await imageJobs.createJob(body)
              if (body.targetAssetType === 'storyboard_shot') {
                startedStoryboardJobs.current.set(body.refId, job.id)
              }
              return job
            },
          },
    [imageGen, imageJobs.createJob, stateForRef],
  )
  const rollVideoGen = useMemo<RollVideoGen | undefined>(
    () =>
      videoGen === undefined
        ? undefined
        : { stateForScene, createJob: videoJobs.createJob },
    [videoGen, videoJobs.createJob, stateForScene],
  )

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
                    ['胶卷数', stats.rolls],
                    ['镜头数', stats.shots],
                    ['已定稿', stats.storyboarded],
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
      ) : rollInputs.length === 0 ? (
        <p className="px-6 py-10 text-sm text-muted-foreground">
          本集还没有场次,去剧本里写一场戏,这里会自动生成胶卷。
        </p>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <div className="flex items-start gap-4 px-6 py-5" data-testid="roll-strip">
            {rollInputs.map((input, index) => {
              const previous = index > 0 ? rollInputs[index - 1] : undefined
              const prevLastFrameAssetId = previous
                ? stateForScene(previous.scene.sceneId).latestLastFrameAssetId
                : null
              return (
                <RollCard
                  key={input.scene.sceneId}
                  index={index + 1}
                  scene={input.scene}
                  production={input.production}
                  shots={input.shots}
                  settings={settings}
                  location={input.location}
                  characters={input.characters}
                  video={stateForScene(input.scene.sceneId)}
                  prevLastFrameAssetId={prevLastFrameAssetId}
                  session={session}
                  entityStore={entityStore}
                  assetStore={assetStore}
                  imageGen={rollImageGen}
                  videoGen={rollVideoGen}
                />
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
