import { useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Clapperboard,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Plus,
  Trash2,
} from 'lucide-react'
import { createId } from '@dreamloom/script-core'
import type {
  AssetStore,
  Character,
  EntityStore,
  Location,
  ProductionSettings,
  SceneId,
  SceneProduction,
  SceneProjection,
  Shot,
  WorkspaceSession,
} from '@dreamloom/script-core'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import { ImageArea } from './ImageArea.js'
import { ImageGenDialog } from './ImageGenDialog.js'
import type { ImageBrief, ImageGenJobDto } from '../imagegen/api.js'
import type { RefImageState } from '../imagegen/useImageGenJobs.js'
import type { CreateVideoJobBody, VideoGenJobDto } from '../videogen/api.js'
import type { SceneVideoState } from '../videogen/useVideoGenJobs.js'
import { assembleRollBrief } from '../videogen/brief.js'

/** Everything the card needs to run the 分镜定稿 image-gen chain. */
export type RollImageGen = {
  stateForRef(refId: string): RefImageState
  createJob(body: {
    prompt: string
    mode?: 'text_to_image' | 'image_to_image'
    size?: { width: number; height: number }
    targetAssetType: 'storyboard_shot' | 'location_image'
    referenceAssetIds?: string[]
    refId: string
    brief?: ImageBrief
  }): Promise<ImageGenJobDto>
}

/** Everything the card needs to run the 开机拍摄 video-gen chain. */
export type RollVideoGen = {
  stateForScene(sceneId: string): SceneVideoState
  createJob(body: CreateVideoJobBody): Promise<VideoGenJobDto>
}

export type RollCardProps = {
  /** 1-based position in the episode (胶卷 N). */
  index: number
  scene: SceneProjection
  production: SceneProduction
  /** 文字分镜, already order-sorted. */
  shots: Shot[]
  settings: ProductionSettings
  location: Location | null
  /** Mentioned characters, deduped in first-occurrence order (出场人物). */
  characters: Character[]
  video: SceneVideoState
  /** 尾帧接力素材:the previous roll's newest last frame. */
  prevLastFrameAssetId: string | null
  session: WorkspaceSession
  entityStore: EntityStore
  assetStore: AssetStore
  imageGen?: RollImageGen | undefined
  videoGen?: RollVideoGen | undefined
}

/** 文字分镜时长合计(秒);未设时长的镜头记 0。 */
export function totalShotSec(shots: Shot[]): number {
  return shots.reduce((sum, shot) => sum + (shot.durationMs ?? 0) / 1000, 0)
}

/** 出场人物里还没有形象图的。 */
export function charactersMissingAvatar(characters: Character[]): Character[] {
  return characters.filter((character) => character.avatarAssetId === undefined)
}

/**
 * 开拍前置检查(Laper「还差几样才能开拍」)。顺序即展示顺序;
 * 返回空数组 = 可以开拍。
 */
export function missingPrerequisites(input: {
  scene: SceneProjection
  characters: Character[]
  shots: Shot[]
  production: SceneProduction
  budgetSec: number
}): string[] {
  const missing: string[] = []
  if (input.scene.locationId === null) missing.push('绑定场景地点')
  const missingAvatars = charactersMissingAvatar(input.characters)
  if (missingAvatars.length > 0) {
    missing.push(`出场人物缺形象图:${missingAvatars.map((character) => character.name).join('、')}`)
  }
  if (input.shots.length === 0) {
    missing.push('文字分镜为空')
  } else {
    const total = totalShotSec(input.shots)
    if (Math.abs(total - input.budgetSec) > 1e-9) {
      missing.push(`镜头时长合计 ${formatSec(total)}s,需正好 ${input.budgetSec}s`)
    }
  }
  if (input.production.storyboardAssetId === undefined) missing.push('分镜图未定稿')
  return missing
}

/** 秒数显示:整数不带小数点,否则一位小数。 */
function formatSec(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

/** 分镜定稿提示词预填(可改);结构化材料另走 brief 字段。 */
function storyboardPrompt(scene: SceneProjection, shots: Shot[]): string {
  const parts = [`${scene.headingText} 分镜定稿图`]
  if (shots.length > 0) {
    parts.push(
      `包含 ${shots.length} 个镜头:${shots
        .map((shot, index) => `${index + 1}.${shot.description}`)
        .join(';')}`,
    )
  }
  return parts.join(',')
}

/** 分镜定稿参考图:堪景图 + 各出场人物的形象图/定妆照(按出场顺序)。 */
function storyboardReferenceIds(location: Location | null, characters: Character[]): string[] {
  const ids: string[] = []
  if (location?.imageAssetId !== undefined) ids.push(location.imageAssetId)
  for (const character of characters) {
    if (character.avatarAssetId !== undefined) ids.push(character.avatarAssetId)
    if (character.stylingAssetId !== undefined) ids.push(character.stylingAssetId)
  }
  return ids
}

/** 分镜定稿 brief:美术风格 → 场景 → 角色 → 各镜一行(服务端 composer 装配)。 */
function storyboardBrief(
  settings: ProductionSettings,
  location: Location | null,
  characters: Character[],
  shots: Shot[],
): ImageBrief {
  return {
    ...(settings.artStyle !== undefined && settings.artStyle !== ''
      ? { artStyle: settings.artStyle }
      : {}),
    ...(location ? { location: location.name } : {}),
    ...(characters.length > 0 ? { characters: characters.map((character) => character.name) } : {}),
    ...(shots.length > 0
      ? {
          shots: shots.map(
            (shot) => `${shot.description}(${formatSec((shot.durationMs ?? 0) / 1000)}s)`,
          ),
        }
      : {}),
  }
}

/** 视频任务的用户提示行(时间轴本身走 timeline/brief 字段)。 */
function rollVideoPrompt(scene: SceneProjection, settings: ProductionSettings): string {
  return `${scene.headingText},${settings.budgetSec}s,${shotsLineSuffix(settings)}`
}
function shotsLineSuffix(settings: ProductionSettings): string {
  return settings.artStyle !== undefined && settings.artStyle !== ''
    ? `${settings.artStyle}风格`
    : '按分镜拍摄'
}

const CONTINUITY_LABEL = { natural: '独立生成', lastFrame: '尾帧接力' } as const

function StepTitle({ index, title }: { index: number; title: string }) {
  return (
    <div className="flex items-center gap-1.5 text-xs font-medium">
      <span className="grid size-4 place-items-center rounded-full bg-primary/10 text-[10px] text-primary">
        {index}
      </span>
      {title}
    </div>
  )
}

/** 行内生图失败条 + 重试(同卡片 GenError 的观感)。 */
function InlineGenError({ failedJob, onRetry }: { failedJob: ImageGenJobDto; onRetry(): void }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
      <span className="line-clamp-2 flex-1">{failedJob.error?.message ?? '生图失败'}</span>
      <Button variant="ghost" size="xs" onClick={onRetry}>
        重试
      </Button>
    </div>
  )
}

/**
 * 一条胶卷(一场戏)的制片流水线卡:步骤1 场景 → 步骤2 文字分镜 →
 * 步骤3 分镜图定稿 → 步骤4 开机拍摄,底部是成片播放与历史版本。
 * 时长预算是硬约束:Σ镜头时长 ≠ 预算时整条标红并禁拍(「多一秒少一秒都不行」)。
 * 所有写入都过 session/entityStore(CRDT),生成走注入的 imageGen/videoGen 链。
 */
export function RollCard({
  index,
  scene,
  production,
  shots,
  settings,
  location,
  characters,
  video,
  prevLastFrameAssetId,
  session,
  entityStore,
  assetStore,
  imageGen,
  videoGen,
}: RollCardProps) {
  const budgetSec = settings.budgetSec
  const totalSec = totalShotSec(shots)
  // 空分镜由前置清单单独报告;预算条只在有镜头时判等。
  const budgetMismatch = shots.length > 0 && Math.abs(totalSec - budgetSec) > 1e-9
  const missing = missingPrerequisites({ scene, characters, shots, production, budgetSec })
  const canShoot = missing.length === 0 && !budgetMismatch

  const continuity = production.continuity ?? 'natural'
  const isFirstRoll = index === 1
  const lastFrameAvailable = prevLastFrameAssetId !== null

  const storyboardState = imageGen ? imageGen.stateForRef(scene.sceneId) : null
  const storyboardAssetId = production.storyboardAssetId ?? storyboardState?.assetId ?? null
  const locationState = imageGen && location ? imageGen.stateForRef(location.id) : null
  const locationImageAssetId = location?.imageAssetId ?? locationState?.assetId ?? null

  const [genOpen, setGenOpen] = useState<'storyboard' | 'location' | null>(null)
  const [shooting, setShooting] = useState(false)
  const [shootError, setShootError] = useState<string | null>(null)
  // 定稿自动应用的所有权:只有本卡发起的定稿任务可以替换已有定稿图。
  const startedStoryboardJob = useRef<string | null>(null)

  const selectedVersion =
    video.versions.find((version) => version.videoAssetId === production.videoSelectedAssetId) ??
    video.versions[0] ??
    null

  const patchProduction = (patch: Partial<Omit<SceneProduction, 'sceneId'>>) =>
    session.patchSceneProduction(scene.sceneId, patch)

  const addShot = () => {
    session.upsertShot({
      id: createId('shot'),
      episodeId: scene.episodeId,
      sceneId: scene.sceneId,
      order: shots.length,
      description: '',
      durationMs: 1000,
      createdAt: Date.now(),
    })
  }

  const setShotDuration = (shot: Shot, raw: string) => {
    const seconds = Number(raw)
    if (!Number.isFinite(seconds) || seconds < 0) return
    session.upsertShot({ ...shot, durationMs: Math.round(seconds * 1000) })
  }

  const submitStoryboardGen = async (prompt: string) => {
    if (!imageGen) return
    const referenceAssetIds = storyboardReferenceIds(location, characters)
    const job = await imageGen.createJob({
      prompt,
      ...(referenceAssetIds.length > 0 ? { mode: 'image_to_image' as const, referenceAssetIds } : {}),
      size: { width: 1920, height: 1080 },
      targetAssetType: 'storyboard_shot',
      refId: scene.sceneId,
      brief: storyboardBrief(settings, location, characters, shots),
    })
    startedStoryboardJob.current = job.id
    // 定稿槽为空时立即补上;已有定稿则等任务成功后按所有权规则替换。
    if (production.storyboardAssetId === undefined && job.status === 'succeeded') {
      const assetId = job.assetIds?.[0]
      if (assetId !== undefined) patchProduction({ storyboardAssetId: assetId })
    }
  }

  const submitLocationGen = async (prompt: string) => {
    if (!imageGen || !location) return
    await imageGen.createJob({
      prompt,
      size: { width: 1024, height: 1024 },
      targetAssetType: 'location_image',
      refId: location.id,
    })
  }

  const shoot = async () => {
    if (!videoGen || !canShoot || video.activeJob !== null) return
    setShootError(null)
    setShooting(true)
    try {
      const storyboardAsset = production.storyboardAssetId ?? storyboardState?.assetId
      if (storyboardAsset === null || storyboardAsset === undefined) return
      const firstFrameAssetId =
        continuity === 'lastFrame' && prevLastFrameAssetId !== null
          ? prevLastFrameAssetId
          : storyboardAsset
      const timeline = shots.map((shot) => ({
        text: shot.description,
        durationSec: (shot.durationMs ?? 0) / 1000,
        shotId: shot.id,
      }))
      await videoGen.createJob({
        prompt: rollVideoPrompt(scene, settings),
        mode: 'image_to_video',
        durationSec: budgetSec,
        ...(settings.resolution !== undefined ? { resolution: settings.resolution } : {}),
        firstFrameAssetId,
        brief: assembleRollBrief(scene, shots, entityStore, settings),
        sceneId: scene.sceneId,
        timeline,
        ...(settings.artStyle !== undefined && settings.artStyle !== ''
          ? { artStyle: settings.artStyle }
          : {}),
        ...(settings.productionLevel !== undefined
          ? { productionLevel: settings.productionLevel }
          : {}),
      })
    } catch (error) {
      setShootError(error instanceof Error ? error.message : String(error))
    } finally {
      setShooting(false)
    }
  }

  const removeVersion = (videoAssetId: string) => {
    if (production.videoSelectedAssetId === videoAssetId) {
      const next = video.versions.find((version) => version.videoAssetId !== videoAssetId)
      patchProduction(
        next !== undefined ? { videoSelectedAssetId: next.videoAssetId } : { videoSelectedAssetId: '' },
      )
    }
  }

  return (
    <section
      data-testid={`roll-card-${scene.sceneId}`}
      className="w-[22rem] shrink-0 snap-start overflow-hidden rounded-2xl bg-card shadow-sm ring-1 ring-foreground/10"
    >
      {/* 头:胶卷 N + 场次标题 + 时长预算条 */}
      <header className="border-b border-border/60 px-4 pb-3 pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
            胶卷 {index}
          </span>
          <span
            data-testid={`roll-budget-${scene.sceneId}`}
            className={cn(
              'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
              budgetMismatch
                ? 'bg-destructive/10 text-destructive'
                : totalSec > 0
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'bg-muted text-muted-foreground',
            )}
            title={`各镜头时长之和需正好等于预算 ${budgetSec}s`}
          >
            {budgetMismatch && <AlertTriangle className="size-3" />}
            {formatSec(totalSec)} / {budgetSec}s
          </span>
        </div>
        <h2 className="mt-1 truncate text-sm font-semibold" title={scene.headingText}>
          {scene.headingText}
        </h2>
        <div
          className="mt-2 h-1 overflow-hidden rounded-full bg-muted"
          aria-hidden={budgetMismatch || undefined}
        >
          <div
            className={cn('h-full', budgetMismatch ? 'bg-destructive' : 'bg-emerald-500')}
            style={{ width: `${Math.min(100, (totalSec / budgetSec) * 100)}%` }}
          />
        </div>
      </header>

      <div className="flex flex-col gap-4 px-4 py-3.5">
        {/* 步骤1 场景 */}
        <div className="flex flex-col gap-1.5">
          <StepTitle index={1} title="场景" />
          {scene.locationId === null ? (
            <p className="rounded-lg border border-dashed border-border px-2.5 py-2 text-xs text-muted-foreground">
              未绑定地点,去剧本场次头绑定
            </p>
          ) : location ? (
            <div
              className="flex items-center gap-2 rounded-lg border border-border/60 px-2 py-1.5"
              data-testid={`roll-location-${scene.sceneId}`}
            >
              {locationImageAssetId !== null ? (
                <img
                  src={assetStore.url(locationImageAssetId)}
                  alt={`${location.name}堪景图`}
                  className="size-8 shrink-0 rounded-md object-cover"
                />
              ) : (
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted">
                  <MapPin className="size-4 text-muted-foreground" />
                </span>
              )}
              <span className="min-w-0 flex-1 truncate text-xs font-medium">{location.name}</span>
              {location.imageAssetId === undefined && imageGen && (
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={locationState?.activeJob != null}
                  data-testid={`roll-location-gen-${scene.sceneId}`}
                  onClick={() => setGenOpen('location')}
                >
                  {locationState?.activeJob != null ? (
                    <Loader2 data-icon="inline-start" className="animate-spin" />
                  ) : (
                    <ImageIcon data-icon="inline-start" />
                  )}
                  {locationState?.activeJob != null ? '生成中' : '生成堪景图'}
                </Button>
              )}
            </div>
          ) : (
            <p className="rounded-lg border border-dashed border-border px-2.5 py-2 text-xs text-muted-foreground">
              地点已删除,去剧本场次头重新绑定
            </p>
          )}
          {locationState?.failedJob && !locationState.activeJob && (
            <InlineGenError
              failedJob={locationState.failedJob}
              onRetry={() => setGenOpen('location')}
            />
          )}
        </div>

        {/* 步骤2 文字分镜 */}
        <div className="flex flex-col gap-1.5">
          <StepTitle index={2} title="文字分镜" />
          {shots.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-2.5 py-2 text-xs text-muted-foreground">
              还没有镜头
            </p>
          ) : (
            <ol className="flex flex-col gap-1" data-testid={`roll-shots-${scene.sceneId}`}>
              {shots.map((shot, shotIndex) => (
                <li
                  key={shot.id}
                  data-testid={`roll-shot-${shot.id}`}
                  className="flex items-center gap-1.5 rounded-md px-1 py-0.5 text-xs hover:bg-muted/40"
                >
                  <span className="w-5 shrink-0 text-right font-mono text-[11px] text-muted-foreground">
                    {shotIndex + 1}.
                  </span>
                  <Input
                    type="number"
                    min={0}
                    step={0.5}
                    aria-label={`镜头 ${shotIndex + 1} 时长(秒)`}
                    className="h-6 w-14 shrink-0 px-1.5 text-right text-xs"
                    value={(shot.durationMs ?? 0) / 1000}
                    onChange={(event) => setShotDuration(shot, event.target.value)}
                  />
                  <span className="shrink-0 text-[11px] text-muted-foreground">s</span>
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate',
                      shot.description === '' && 'italic text-muted-foreground',
                    )}
                    title={shot.description}
                  >
                    {shot.description === '' ? '未描述' : shot.description}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`删除镜头 ${shotIndex + 1}`}
                    onClick={() => session.deleteShot(shot.id)}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ol>
          )}
          <Button
            variant="outline"
            size="xs"
            className="self-start"
            data-testid={`roll-add-shot-${scene.sceneId}`}
            onClick={addShot}
          >
            <Plus data-icon="inline-start" />
            添加镜头
          </Button>
        </div>

        {/* 步骤3 分镜图定稿 */}
        <div className="flex flex-col gap-1.5">
          <StepTitle index={3} title="分镜图定稿" />
          <div className="relative">
            <ImageArea
              imageUrl={storyboardAssetId !== null ? assetStore.url(storyboardAssetId) : null}
              alt={`${scene.headingText}分镜定稿`}
              placeholder="尚无定稿图"
              className="aspect-video w-full overflow-hidden rounded-lg border border-dashed border-border"
            />
            {storyboardState?.activeJob != null && (
              <div
                data-testid={`roll-storyboard-progress-${scene.sceneId}`}
                className="absolute inset-0 grid place-items-center rounded-lg bg-background/70 text-xs text-muted-foreground"
              >
                定稿生成中…
              </div>
            )}
          </div>
          {storyboardState?.failedJob && !storyboardState.activeJob && (
            <InlineGenError
              failedJob={storyboardState.failedJob}
              onRetry={() => setGenOpen('storyboard')}
            />
          )}
          <div className="flex items-center gap-2">
            {imageGen ? (
              <Button
                variant="outline"
                size="xs"
                disabled={storyboardState?.activeJob != null}
                data-testid={`roll-storyboard-gen-${scene.sceneId}`}
                onClick={() => setGenOpen('storyboard')}
              >
                <ImageIcon data-icon="inline-start" />
                {storyboardAssetId !== null ? '重新定稿' : '分镜定稿'}
              </Button>
            ) : (
              <Button variant="outline" size="xs" disabled title="AI 生图即将上线">
                <ImageIcon data-icon="inline-start" />
                分镜定稿
              </Button>
            )}
            {storyboardAssetId !== null && production.storyboardAssetId !== undefined && (
              <Button
                variant="ghost"
                size="xs"
                aria-label="清除定稿"
                onClick={() => patchProduction({ storyboardAssetId: '' })}
              >
                <Trash2 data-icon="inline-start" />
                清除
              </Button>
            )}
          </div>
        </div>

        {/* 步骤4 开机拍摄 */}
        <div className="flex flex-col gap-1.5">
          <StepTitle index={4} title="开机拍摄" />
          {canShoot ? (
            <p
              className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400"
              data-testid={`roll-ready-${scene.sceneId}`}
            >
              <Check className="size-3.5" />
              万事俱备,可以开拍
            </p>
          ) : (
            <div
              data-testid={`roll-missing-${scene.sceneId}`}
              className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-400"
            >
              <p className="font-medium">还差几样才能开拍:</p>
              <ul className="mt-0.5 flex flex-col gap-0.5">
                {missing.map((item) => (
                  <li key={item} className="flex items-start gap-1">
                    <ChevronRight className="mt-0.5 size-3 shrink-0" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex items-center gap-2 text-xs">
            <span className="shrink-0 text-muted-foreground">接力</span>
            <Select
              value={continuity}
              onValueChange={(value) =>
                patchProduction({ continuity: value === 'lastFrame' ? 'lastFrame' : 'natural' })
              }
            >
              <SelectTrigger
                size="sm"
                className="h-6 flex-1 text-xs"
                aria-label="接力设置"
                data-testid={`roll-continuity-${scene.sceneId}`}
              ><span className="flex flex-1 text-left">{CONTINUITY_LABEL[continuity]}</span>
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectItem value="natural">独立生成</SelectItem>
                <SelectItem
                  value="lastFrame"
                  disabled={isFirstRoll || !lastFrameAvailable}
                  title={
                    isFirstRoll
                      ? '首卷没有上一卷尾帧'
                      : !lastFrameAvailable
                        ? '上一卷还没有成片尾帧'
                        : undefined
                  }
                >
                  尾帧接力
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {[
              settings.artStyle !== undefined && settings.artStyle !== ''
                ? settings.artStyle
                : '默认风格',
              settings.resolution ?? '默认清晰度',
              settings.productionLevel === 'ultra' ? '院线级' : '自媒体',
              `预算 ${budgetSec}s`,
            ].join(' · ')}
          </p>
          {videoGen ? (
            <Button
              className="mt-0.5"
              size="sm"
              disabled={!canShoot || video.activeJob !== null || shooting}
              data-testid={`roll-shoot-${scene.sceneId}`}
              onClick={() => void shoot()}
            >
              {video.activeJob !== null || shooting ? (
                <Loader2 data-icon="inline-start" className="animate-spin" />
              ) : (
                <Clapperboard data-icon="inline-start" />
              )}
              {video.activeJob !== null || shooting
                ? '拍摄中…'
                : video.versions.length > 0
                  ? '重新拍摄'
                  : '开机拍摄'}
            </Button>
          ) : (
            <Button className="mt-0.5" size="sm" disabled title="视频生成未配置">
              <Clapperboard data-icon="inline-start" />
              开机拍摄
            </Button>
          )}
          {shootError !== null && (
            <p
              data-testid={`roll-shoot-error-${scene.sceneId}`}
              className="text-xs text-destructive"
            >
              {shootError}
            </p>
          )}
          {video.failedJob && !video.activeJob && (
            <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
              <span className="line-clamp-2 flex-1">
                {video.failedJob.error?.message ?? '拍摄失败'}
              </span>
              <Button variant="ghost" size="xs" onClick={() => void shoot()}>
                重试
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* 成片:选中版本播放 + 历史版本 */}
      {(selectedVersion !== null || video.versions.length > 0) && (
        <footer className="border-t border-border/60 px-4 py-3">
          {selectedVersion !== null && (
            <video
              key={selectedVersion.videoAssetId}
              data-testid={`roll-video-${scene.sceneId}`}
              controls
              preload="metadata"
              src={assetStore.url(selectedVersion.videoAssetId)}
              className="w-full rounded-lg ring-1 ring-foreground/10"
            />
          )}
          {video.versions.length > 0 && (
            <div className="mt-2 flex flex-col gap-1">
              <span className="text-[11px] font-medium text-muted-foreground">
                历史版本({video.versions.length})
              </span>
              <ol className="flex flex-col gap-0.5" data-testid={`roll-versions-${scene.sceneId}`}>
                {video.versions.map((version, versionIndex) => {
                  const selected = version.videoAssetId === selectedVersion?.videoAssetId
                  return (
                    <li
                      key={version.jobId}
                      className={cn(
                        'flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs',
                        selected ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/40',
                      )}
                    >
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                        aria-current={selected ? 'true' : undefined}
                        data-testid={`roll-version-select-${version.jobId}`}
                        onClick={() =>
                          patchProduction({ videoSelectedAssetId: version.videoAssetId })
                        }
                      >
                        <span className="shrink-0 font-medium">V{video.versions.length - versionIndex}</span>
                        <span className="min-w-0 flex-1 truncate text-muted-foreground">
                          {new Date(version.createdAt).toLocaleString()}
                        </span>
                        {selected && <Check className="size-3.5 shrink-0" />}
                      </button>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`取消选中 V${video.versions.length - versionIndex}`}
                        title="服务端任务删除尚未实现,这里仅取消选中"
                        data-testid={`roll-version-remove-${version.jobId}`}
                        onClick={() => removeVersion(version.videoAssetId)}
                      >
                        <Trash2 />
                      </Button>
                    </li>
                  )
                })}
              </ol>
            </div>
          )}
        </footer>
      )}

      {genOpen === 'storyboard' && (
        <ImageGenDialog
          open
          onOpenChange={(open) => {
            if (!open) setGenOpen(null)
          }}
          title={`生成「${scene.headingText}」分镜定稿`}
          description="以堪景图与出场人物形象/定妆照为参考,整卷共用这一张首帧。"
          defaultPrompt={storyboardPrompt(scene, shots)}
          submitLabel="生成定稿"
          onSubmit={submitStoryboardGen}
        />
      )}
      {genOpen === 'location' && location && (
        <ImageGenDialog
          open
          onOpenChange={(open) => {
            if (!open) setGenOpen(null)
          }}
          title={`生成${location.name}堪景图`}
          defaultPrompt={`${location.name}场景堪景图${
            settings.artStyle !== undefined && settings.artStyle !== ''
              ? `,${settings.artStyle}风格`
              : ''
          }`}
          onSubmit={submitLocationGen}
        />
      )}
      {/* 尾帧接力状态提示(仅尾帧模式且拿到了上一卷尾帧时展示) */}
      {continuity === 'lastFrame' && lastFrameAvailable && (
        <span className="sr-only" data-testid={`roll-relay-${scene.sceneId}`}>
          以胶卷 {index - 1} 尾帧为首帧
        </span>
      )}
    </section>
  )
}
