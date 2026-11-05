import { useState } from 'react'
import { Handle, Position } from '@xyflow/react'
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Clapperboard,
  Ellipsis,
  FolderInput,
  Image as ImageIcon,
  Loader2,
  Palette,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  Settings2,
  Square,
  Trash2,
} from 'lucide-react'
import { createId, resolveInlineMentionText, ROLL_BUDGET_OPTIONS } from '@dreamloom/script-core'
import type { InlineMention, ProductionShot, Shot } from '@dreamloom/script-core'
import type { VideoGenModelModeDto } from '../videogen/api.js'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ImageArea } from '../components/ImageArea.js'
import { EntityCardById } from '../components/EntityMentionCard.js'
import { GenErrorAlert } from '../components/GenErrorAlert.js'
import { ShotDescriptionEditor } from '../components/ShotDescriptionEditor.js'
import { collectStoryboardReferences } from '../imagegen/references.js'
import {
  SEGMENT_MIN_SEC,
  firstFrameShot,
  missingShootPrerequisites,
  rollBudgetSec,
  rollDisplayName,
  rollTotalSec,
  videoDurationSec,
  videoTimeline,
} from './flow-model.js'
import { RollTimeline, segmentColor } from './roll-timeline.js'
import { useProductionFlow, type RollFlowModel } from './flow-context.js'
import { assembleSceneRollBrief } from '../videogen/brief.js'

/** 行内失败 Alert + 重试(与卡片/分镜卡统一的错误提示)。 */
function InlineGenError({ title, message, onRetry }: { title: string; message: string; onRetry(): void }) {
  return <GenErrorAlert title={title} message={message} onRetry={onRetry} />
}

/** 美术风格预设(影片级);空串表示「无风格」,不写入影片设置。 */
const ART_STYLE_PRESETS = ['无风格', '黑色电影', '复古胶片', '日系清新', '写实电影', '赛璐珞动画'] as const

const RESOLUTIONS = [
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
  { value: '4k', label: '4K' },
] as const

/** 画幅固定展示;是否可选完全由所选模型模式的 capabilities 决定。 */
const ASPECT_RATIOS = [
  { value: '16:9', direction: '横屏', Icon: RectangleHorizontal },
  { value: '9:16', direction: '竖屏', Icon: RectangleVertical },
  { value: '1:1', direction: '方形', Icon: Square },
  { value: '4:3', direction: '横屏', Icon: RectangleHorizontal },
  { value: '3:4', direction: '竖屏', Icon: RectangleVertical },
  { value: 'adaptive', direction: '自适应', Icon: RectangleHorizontal },
] as const

function NodeShell({
  title,
  tone,
  children,
  testId,
  header,
}: {
  title: string
  tone: 'roll' | 'location' | 'character' | 'shoot'
  children: React.ReactNode
  testId?: string
  header?: React.ReactNode
}) {
  return (
    <div
      data-testid={testId}
      className={cn(
        'w-72 rounded-xl bg-card shadow-sm ring-1 ring-foreground/10',
        (tone === 'shoot' || tone === 'roll') && 'w-96',
      )}
    >
      <div className="border-b border-border/60 px-3 py-2">
        {header ?? (
          <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">{title}</span>
        )}
      </div>
      <div className="flex flex-col gap-2 px-3 py-2.5">{children}</div>
    </div>
  )
}

const nodeChrome =
  'rounded-lg border border-border/60 bg-background/60 px-2.5 py-2 text-xs'

/** 分镜卡(胶卷节点内部,非独立 flow 节点):文本(可编辑、@角色/道具 mention)
 *  + 自己的分镜图 + 时长展示 + 移动到胶卷。 */
function ShotCard({ shot, index }: { shot: ProductionShot; index: number }) {
  const flow = useProductionFlow()
  const { session, entityStore, assetStore, settings, location, characters, imageGen, scene, allRolls } = flow
  const imageState = imageGen?.stateForRef(shot.id)

  const commitText = (text: string, mentions: InlineMention[]) => {
    const latest = session.getProductionShot(shot.id)
    if (!latest) return
    if (
      latest.text === text &&
      JSON.stringify(latest.mentions ?? []) === JSON.stringify(mentions)
    ) {
      return
    }
    session.upsertProductionShot({ ...latest, text, mentions })
  }

  const durationSec = (shot.durationMs ?? 0) / 1000

  const remove = () => {
    session.deleteProductionShot(shot.id)
    toast.success(`已删除分镜 ${index}`)
  }

  const moveToRoll = (rollId: RollFlowModel['roll']['id']) => {
    session.moveProductionShotToRoll(shot.id, rollId)
  }

  /** 分镜图链:点击直接以分镜文本(mention 回填名字)为提示词出图,无弹窗。 */
  const generate = async () => {
    if (!imageGen) return
    const prompt = resolveInlineMentionText(shot.text, shot.mentions, entityStore, {
      missingCharacter: 'skip',
    })
    const { ids: referenceAssetIds, labels, note } = collectStoryboardReferences(
      location,
      characters,
      imageGen.maxReferences,
    )
    const job = await imageGen.createJob({
      prompt,
      ...(referenceAssetIds.length > 0 ? { mode: 'image_to_image' as const, referenceAssetIds } : {}),
      size: { width: 1920, height: 1080 },
      targetAssetType: 'production_shot',
      refId: shot.id,
      binding: { entity: 'productionShot', entityId: shot.id, sceneId: scene.sceneId },
      brief: {
        ...(settings.artStyle !== undefined && settings.artStyle !== ''
          ? { artStyle: settings.artStyle }
          : {}),
        ...(location ? { location: location.name } : {}),
        ...(characters.length > 0 ? { characters: characters.map((c) => c.name) } : {}),
        ...(labels.length > 0 ? { references: labels } : {}),
        ...(note !== undefined ? { note } : {}),
      },
    })
    // 同步 provider 立即成功:直接落槽;异步 provider 由 binding 回填监听写。
    const assetId = job.assetIds?.[0]
    if (job.status === 'succeeded' && assetId !== undefined) {
      const latest = session.getProductionShot(shot.id)
      if (latest && latest.imageAssetId !== assetId) {
        session.upsertProductionShot({ ...latest, imageAssetId: assetId })
      }
    }
  }

  return (
    <div
      data-testid={`flow-shot-${shot.id}`}
      className="flex flex-col gap-2 rounded-lg border border-border/60 bg-background/60 px-2.5 py-2"
    >
      <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
        分镜 {index}
      </span>
      {/* nodrag:在文本里划选/点 @ 弹窗不能触发节点拖拽。 */}
        <div className="nodrag flow-shot-editor rounded-md border border-border/60 px-2 py-1.5">
          <ShotDescriptionEditor
            description={shot.text}
            mentions={shot.mentions ?? []}
            dictionary={entityStore}
            onCommit={commitText}
          />
        </div>
        <div className="flex items-center gap-1.5">
          {/* 时长统一在开拍节点的 RollTimeline 设置,这里只读展示;色点与时间轴分段同色。 */}
          <span
            className={cn(
              'flex items-center gap-1 text-[11px] tabular-nums',
              durationSec < SEGMENT_MIN_SEC ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            <span className={cn('size-2 shrink-0 rounded-full', segmentColor(index - 1).dot)} />
            时长 {durationSec}s
          </span>
          <span className="flex-1" />
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`分镜 ${index} 更多操作`}
                  data-testid={`flow-shot-menu-${shot.id}`}
                />
              }
            >
              <Ellipsis />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuSub>
                <DropdownMenuSubTrigger
                  disabled={allRolls.filter((model) => model.roll.id !== shot.rollId).length === 0}
                >
                  <FolderInput />
                  移动到胶卷
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  {allRolls
                    .filter((model) => model.roll.id !== shot.rollId)
                    .map((model) => (
                      <DropdownMenuItem
                        key={model.roll.id}
                        data-testid={`flow-shot-move-${shot.id}-${model.roll.id}`}
                        onClick={() => moveToRoll(model.roll.id)}
                      >
                        {rollDisplayName(model.roll, model.index)}
                      </DropdownMenuItem>
                    ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`删除分镜 ${index}`}
            data-testid={`flow-shot-remove-${shot.id}`}
            onClick={remove}
          >
            <Trash2 />
          </Button>
        </div>
        <div className="relative">
          <ImageArea
            imageUrl={shot.imageAssetId !== undefined ? assetStore.url(shot.imageAssetId) : null}
            alt={`分镜 ${index} 分镜图`}
            placeholder="尚无分镜图"
            className="aspect-video w-full overflow-hidden rounded-lg border border-dashed border-border"
          />
          {imageState?.activeJob != null && (
            <div
              data-testid={`flow-shot-progress-${shot.id}`}
              className="absolute inset-0 grid place-items-center rounded-lg bg-background/70 text-xs text-muted-foreground"
            >
              分镜图生成中…
            </div>
          )}
        </div>
        {imageState?.failedJob && !imageState.activeJob && (
          <InlineGenError
            title="生图失败"
            message={imageState.failedJob.error?.message ?? '生图失败'}
            onRetry={() => void generate().catch(() => {})}
          />
        )}
        <div className="flex items-center gap-2">
          {imageGen ? (
            <Button
              variant="outline"
              size="xs"
              disabled={imageState?.activeJob != null}
              data-testid={`flow-shot-gen-${shot.id}`}
              onClick={() => void generate().catch(() => {})}
            >
              <ImageIcon data-icon="inline-start" />
              {shot.imageAssetId !== undefined ? '重新生成' : '生成分镜图'}
            </Button>
          ) : (
            <Button variant="outline" size="xs" disabled title="AI 生图即将上线">
              <ImageIcon data-icon="inline-start" />
              生成分镜图
            </Button>
          )}
        </div>
    </div>
  )
}

function EntityFlowNodeShell({
  testId,
  children,
}: {
  testId: string
  children: React.ReactNode
}) {
  return (
    <>
      <Handle type="source" position={Position.Right} className="opacity-0" />
      {/* 卡片主体可拖动;按钮、tab、输入区在卡片内部局部标记 nodrag。 */}
      <div data-testid={testId} className="w-72">
        {children}
      </div>
    </>
  )
}

/** 场景参考节点:与场景总览共用完整卡片、编辑抽屉及堪景图链。 */
export function LocationFlowNode({ data }: { data: { locationId: string } }) {
  const { entityStore, imageGen } = useProductionFlow()
  const location = entityStore.getLocation(data.locationId)
  if (!location) return null
  return (
    <EntityFlowNodeShell testId={`flow-location-${location.id}`}>
      <EntityCardById
        kind="location"
        locationId={location.id}
        name={location.name}
        {...(imageGen ? { imageJobs: imageGen } : {})}
      />
    </EntityFlowNodeShell>
  )
}

/** 人物参考节点:与人物总览共用完整卡片、服化道 tab 及编辑交互。 */
export function CharacterFlowNode({ data }: { data: { characterId: string } }) {
  const { entityStore, imageGen } = useProductionFlow()
  const character = entityStore.getCharacter(data.characterId)
  if (!character) return null
  return (
    <EntityFlowNodeShell testId={`flow-character-${character.id}`}>
      <EntityCardById
        characterId={character.id}
        name={character.name}
        {...(imageGen ? { imageJobs: imageGen } : {})}
      />
    </EntityFlowNodeShell>
  )
}

/** 道具参考节点:与道具总览共用完整卡片、设定图链及编辑交互。 */
export function PropFlowNode({ data }: { data: { propId: string } }) {
  const { entityStore, imageGen } = useProductionFlow()
  const prop = entityStore.getProp(data.propId)
  if (!prop) return null
  return (
    <EntityFlowNodeShell testId={`flow-prop-${prop.id}`}>
      <EntityCardById
        kind="prop"
        propId={prop.id}
        name={prop.name}
        {...(imageGen ? { imageJobs: imageGen } : {})}
      />
    </EntityFlowNodeShell>
  )
}

/** 胶卷节点(当前选中卷):分镜卡列表 + 总时长预算 + 时间轴 + 添加分镜。 */
export function RollFlowNode() {
  const flow = useProductionFlow()
  const { session, scene, scriptShots, currentRoll } = flow
  const { roll, shots } = currentRoll

  const budgetSec = rollBudgetSec(roll)
  const totalSec = rollTotalSec(shots)
  // 新分镜至少占 SEGMENT_MIN_SEC:剩余装不下一段时不能再新增(时长按整秒
  // 吸附,即现有分镜加总占满预算)。
  const rollFull = budgetSec - totalSec < SEGMENT_MIN_SEC - 1e-6

  const patchRoll = (patch: Partial<Omit<typeof roll, 'id' | 'episodeId' | 'sceneId'>>) => {
    const latest = session.getProductionRoll(roll.id)
    if (latest) session.upsertProductionRoll({ ...latest, ...patch })
  }

  /** 新增分镜(空白或引用剧本,sourceShotId 仅溯源):默认占 SEGMENT_MIN_SEC,
   *  时长轴立即生成对应段块,之后拖分界柄/末尾柄调整。 */
  const addShot = (text: string, sourceShotId?: Shot['id']) => {
    if (rollFull) return
    session.upsertProductionShot({
      id: createId('pshot') as ProductionShot['id'],
      episodeId: scene.episodeId,
      sceneId: scene.sceneId,
      rollId: roll.id,
      order: shots.length,
      text,
      durationMs: SEGMENT_MIN_SEC * 1000,
      ...(sourceShotId ? { sourceShotId } : {}),
      createdAt: Date.now(),
    })
  }

  return (
    <>
      <NodeShell
        title="画面分镜"
        tone="roll"
        testId={`flow-roll-node-${roll.id}`}
      >
        {shots.map((shot, shotIndex) => (
          <ShotCard key={shot.id} shot={shot} index={shotIndex + 1} />
        ))}
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-xs text-muted-foreground">总时长</span>
          <Tabs
            value={String(budgetSec)}
            onValueChange={(value) => {
              const next = Number(value)
              // 禁用项之外的兜底:小于现有 Σ 的预算一律拒绝。
              if (next >= totalSec - 1e-6) patchRoll({ budgetSec: next })
            }}
          >
            <TabsList className="h-7" aria-label="胶卷总时长">
              {ROLL_BUDGET_OPTIONS.map((option) => {
                const tooSmall = option < totalSec - 1e-6
                return (
                  <TabsTrigger
                    key={option}
                    value={String(option)}
                    disabled={tooSmall}
                    title={tooSmall ? `现有分镜已 ${totalSec}s,总时长不能比它小` : undefined}
                    className="px-2 text-xs tabular-nums"
                    data-testid={`flow-roll-budget-${roll.id}-${option}`}
                  >
                    {option}s
                  </TabsTrigger>
                )
              })}
            </TabsList>
          </Tabs>
        </div>
        <RollTimeline shots={shots} budgetSec={budgetSec} testId={`flow-timeline-${roll.id}`} />
        {/* 添加分镜收口在胶卷节点:新段立即上时长轴;占满预算后禁用。 */}
        <div className="flex items-center gap-1.5" data-testid="flow-add-shot">
          <Button
            variant="outline"
            size="xs"
            disabled={rollFull}
            title={
              rollFull ? `已达 ${budgetSec}s 总长上限,先缩短现有分镜或调大总时长` : undefined
            }
            onClick={() => addShot('')}
          >
            <Plus data-icon="inline-start" />
            空白分镜
          </Button>
          {scriptShots.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={rollFull}
                    data-testid={`flow-add-shot-script-${roll.id}`}
                  />
                }
              >
                引用剧本分镜
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {scriptShots.map((scriptShot, scriptIndex) => (
                  <DropdownMenuItem
                    key={scriptShot.id}
                    data-testid={`flow-add-shot-script-${roll.id}-${scriptShot.id}`}
                    onClick={() => addShot(scriptShot.description, scriptShot.id)}
                  >
                    {scriptIndex + 1}. {scriptShot.description || '(空)'}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {rollFull && (
            <span className="text-[10px] text-muted-foreground">
              已达 {budgetSec}s 总长上限,不能再新增分镜
            </span>
          )}
        </div>
      </NodeShell>
      <Handle type="source" position={Position.Right} className="opacity-0" />
    </>
  )
}

/** 拍摄节点(当前选中卷):就绪清单 + 独立风格/参数弹层 + 开拍 +
 *  成片播放与版本。尾帧接力与各段关键帧完全由分镜素材自动决定。 */
export function ShootFlowNode() {
  const flow = useProductionFlow()
  const { session, entityStore, assetStore, settings, updateSettings, scene, characters, location, currentRoll, videoGen } = flow
  const [shooting, setShooting] = useState(false)
  const [shootError, setShootError] = useState<string | null>(null)
  const [keyframeNotice, setKeyframeNotice] = useState(false)
  const [truncatedKept, setTruncatedKept] = useState<number | undefined>(undefined)
  const [expandedVersionRoll, setExpandedVersionRoll] = useState<string | null>(null)
  const model = currentRoll
  const { roll, shots, video, prevLastFrameAssetId } = model

  const locationBound = scene.locationId !== null && location !== null
  const budgetSec = rollBudgetSec(roll)
  const missing = missingShootPrerequisites({ locationBound, characters, shots, budgetSec })
  const canShoot = missing.length === 0
  const busy = video.activeJob !== null || shooting

  const provider =
    videoGen?.providers.find((item) => item.id === videoGen.defaultProvider) ??
    videoGen?.providers[0]
  const standardMode = provider?.modelModes.find((mode) => mode.id === 'standard')
  const proMode = provider?.modelModes.find((mode) => mode.id === 'pro')
  const selectedMode: VideoGenModelModeDto | undefined =
    settings.productionLevel === 'ultra' && proMode?.available === true ? proMode : standardMode
  const capabilities = selectedMode?.capabilities ?? provider?.capabilities
  const effectiveAspectRatio =
    settings.aspectRatio !== undefined && capabilities?.aspectRatios.includes(settings.aspectRatio)
      ? settings.aspectRatio
      : undefined
  const effectiveResolution =
    settings.resolution !== undefined && capabilities?.resolutions.includes(settings.resolution)
      ? settings.resolution
      : undefined

  const durationSec = videoDurationSec(shots, settings.budgetSec)
  const timeline = videoTimeline(shots, {
    keyframes: true,
    dictionary: entityStore,
  })

  const selectedVersion =
    video.versions.find((version) => version.videoAssetId === roll.videoSelectedAssetId) ??
    video.versions[0] ??
    null
  const selectedVersionNumber =
    selectedVersion === null
      ? null
      : video.versions.length -
        video.versions.findIndex((version) => version.videoAssetId === selectedVersion.videoAssetId)
  const versionsExpanded = expandedVersionRoll === roll.id

  const patchRoll = (patch: Partial<Omit<typeof roll, 'id' | 'episodeId' | 'sceneId'>>) => {
    const latest = session.getProductionRoll(roll.id)
    if (latest) session.upsertProductionRoll({ ...latest, ...patch })
  }

  const shoot = async () => {
    if (!videoGen || !canShoot || video.activeJob !== null) return
    const first = firstFrameShot(shots)
    const firstFrameAssetId = prevLastFrameAssetId ?? first?.imageAssetId
    if (firstFrameAssetId === undefined) return
    setShootError(null)
    setShooting(true)
    try {
      const job = await videoGen.createJob({
        prompt: `${scene.headingText},${durationSec}s,${
          settings.artStyle !== undefined && settings.artStyle !== ''
            ? `${settings.artStyle}风格`
            : '按分镜拍摄'
        }`,
        mode: 'image_to_video',
        durationSec,
        ...(effectiveResolution !== undefined ? { resolution: effectiveResolution } : {}),
        // 仅提交所选模型支持的画幅;旧设置失效时保留服务端 adaptive 行为。
        ...(effectiveAspectRatio !== undefined ? { aspectRatio: effectiveAspectRatio } : {}),
        firstFrameAssetId,
        brief: assembleSceneRollBrief({ scene, characters, location, settings, timeline }),
        sceneId: scene.sceneId,
        rollId: roll.id,
        timeline,
        ...(settings.artStyle !== undefined && settings.artStyle !== ''
          ? { artStyle: settings.artStyle }
          : {}),
        ...(selectedMode?.id === 'pro' ? { productionLevel: 'ultra' as const } : {}),
        // Kling 4 / Omni: let the server promote brief materials to references.
        autoReferences: true,
      })
      // 服务端降级/截断明示。
      setKeyframeNotice(job.request.keyframeDegraded === true)
      setTruncatedKept(job.request.keyframesTruncated === true ? job.request.keyframesKept : undefined)
    } catch (error) {
      setShootError(error instanceof Error ? error.message : String(error))
    } finally {
      setShooting(false)
    }
  }

  const removeVersion = (videoAssetId: string) => {
    if (roll.videoSelectedAssetId === videoAssetId) {
      const next = video.versions.find((version) => version.videoAssetId !== videoAssetId)
      patchRoll(
        next !== undefined ? { videoSelectedAssetId: next.videoAssetId } : { videoSelectedAssetId: '' },
      )
    }
  }

  return (
    <>
      <Handle type="target" position={Position.Left} className="opacity-0" />
      <NodeShell
        title="拍摄"
        tone="shoot"
        testId={`flow-shoot-node-${roll.id}`}
        header={
          <div className="flex items-center gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Clapperboard className="size-3.5 text-primary" />
                拍摄
              </div>
              <p className="mt-0.5 truncate text-[11px] font-normal text-muted-foreground">
                {rollDisplayName(roll, model.index)} · {rollTotalSec(shots)}s / {budgetSec}s
              </p>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1">
              {busy ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
                  <Loader2 className="size-3 animate-spin" />
                  生成中
                </span>
              ) : selectedVersion !== null ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                  <Check className="size-3" />
                  已成片
                </span>
              ) : canShoot ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-600 dark:text-emerald-400"
                  data-testid={`flow-shoot-ready-${roll.id}`}
                >
                  <Check className="size-3" />
                  可开拍
                </span>
              ) : (
                <Popover>
                  <PopoverTrigger
                    openOnHover
                    delay={150}
                    closeDelay={100}
                    render={
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-700 outline-none hover:bg-amber-500/20 focus-visible:ring-2 focus-visible:ring-ring/50 dark:text-amber-400"
                        aria-label={`查看开拍缺失 ${missing.length} 项`}
                        data-testid={`flow-shoot-status-${roll.id}`}
                      />
                    }
                  >
                    <AlertTriangle className="size-3" />
                    缺 {missing.length} 项
                  </PopoverTrigger>
                  <PopoverContent side="top" align="end" sideOffset={8} className="w-64 p-3 text-xs">
                    <div
                      data-testid={`flow-shoot-missing-${roll.id}`}
                      className="text-amber-700 dark:text-amber-400"
                    >
                      <p className="font-medium">还差几样才能开拍:</p>
                      <ul className="mt-1.5 flex flex-col gap-1">
                        {missing.map((item) => (
                          <li key={item} className="flex items-start gap-1.5">
                            <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                            {item}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </PopoverContent>
                </Popover>
              )}
              <Popover>
                <PopoverTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="画面风格"
                      title="画面风格"
                      data-testid={`flow-shoot-style-${roll.id}`}
                    />
                  }
                >
                  <Palette />
                </PopoverTrigger>
                <PopoverContent align="end" sideOffset={8} className="w-[25rem] p-3">
                  <PopoverTitle className="mb-2 text-xs font-medium">画面风格</PopoverTitle>
                  <div className="grid grid-cols-2 gap-2">
                    {ART_STYLE_PRESETS.map((preset) => {
                      const selected =
                        preset === '无风格'
                          ? settings.artStyle === undefined || settings.artStyle === ''
                          : settings.artStyle === preset
                      return (
                        <button
                          key={preset}
                          type="button"
                          aria-pressed={selected}
                          data-testid={`flow-shoot-style-${roll.id}-${preset}`}
                          className={cn(
                            'overflow-hidden rounded-lg border bg-background text-left outline-none transition-colors hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring/50',
                            selected ? 'border-primary ring-1 ring-primary/30' : 'border-border/60',
                          )}
                          onClick={() =>
                            updateSettings({ artStyle: preset === '无风格' ? '' : preset })
                          }
                        >
                          <span
                            data-testid={`flow-style-thumb-${roll.id}-${preset}`}
                            aria-hidden="true"
                            className="block aspect-video w-full bg-muted/40"
                          />
                          <span className="flex items-center justify-between gap-2 px-2.5 py-2 text-xs">
                            {preset}
                            {selected && <Check className="size-3.5 shrink-0 text-primary" />}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </PopoverContent>
              </Popover>
              <Popover>
                <PopoverTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="生成参数"
                      title="生成参数"
                      data-testid={`flow-shoot-settings-${roll.id}`}
                    />
                  }
                >
                  <Settings2 />
                </PopoverTrigger>
                <PopoverContent align="end" sideOffset={8} className="w-80 p-3">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <PopoverTitle className="text-xs font-medium">生成参数</PopoverTitle>
                    {selectedMode?.model && (
                      <span className="max-w-44 truncate text-[10px] text-muted-foreground" title={selectedMode.model}>
                        {selectedMode.model}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-col gap-3">
                    <section>
                      <h4 className="mb-1.5 text-[11px] text-muted-foreground">画幅比例</h4>
                      <div className="grid grid-cols-3 gap-1.5">
                        {ASPECT_RATIOS.map(({ value, direction, Icon }) => {
                          const disabled = !capabilities?.aspectRatios.includes(value)
                          return (
                            <button
                              key={value}
                              type="button"
                              disabled={disabled}
                              aria-label={`${direction} ${value}`}
                              aria-pressed={effectiveAspectRatio === value}
                              title={disabled ? '所选模型不支持此画幅' : undefined}
                              data-testid={`flow-shoot-aspect-${roll.id}-${value}`}
                              className={cn(
                                'flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-35',
                                effectiveAspectRatio === value
                                  ? 'border-primary bg-primary/10 text-primary'
                                  : 'border-border/60 hover:bg-muted/50',
                              )}
                              onClick={() => updateSettings({ aspectRatio: value })}
                            >
                              <Icon className="size-3.5" />
                              {value}
                            </button>
                          )
                        })}
                      </div>
                    </section>
                    <section>
                      <h4 className="mb-1.5 text-[11px] text-muted-foreground">分辨率</h4>
                      <div className="grid grid-cols-3 gap-1.5">
                        {RESOLUTIONS.map(({ value, label }) => {
                          const disabled = !capabilities?.resolutions.includes(value)
                          return (
                            <button
                              key={value}
                              type="button"
                              disabled={disabled}
                              aria-pressed={effectiveResolution === value}
                              title={disabled ? '所选模型不支持此分辨率' : undefined}
                              data-testid={`flow-shoot-resolution-${roll.id}-${value}`}
                              className={cn(
                                'rounded-md border px-2 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-35',
                                effectiveResolution === value
                                  ? 'border-primary bg-primary/10 text-primary'
                                  : 'border-border/60 hover:bg-muted/50',
                              )}
                              onClick={() => updateSettings({ resolution: value })}
                            >
                              {label}
                            </button>
                          )
                        })}
                      </div>
                    </section>
                    <section>
                      <h4 className="mb-1.5 text-[11px] text-muted-foreground">模型模式</h4>
                      <div className="flex flex-col gap-1.5">
                        {[standardMode, proMode].map((mode) => {
                          if (!mode) return null
                          const selected = selectedMode?.id === mode.id
                          return (
                            <button
                              key={mode.id}
                              type="button"
                              disabled={!mode.available}
                              aria-pressed={selected}
                              data-testid={`flow-shoot-model-${roll.id}-${mode.id}`}
                              className={cn(
                                'flex items-start gap-2 rounded-md border px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
                                selected
                                  ? 'border-primary bg-primary/10'
                                  : 'border-border/60 hover:bg-muted/50',
                              )}
                              onClick={() =>
                                updateSettings({
                                  productionLevel: mode.id === 'pro' ? 'ultra' : 'classic',
                                })
                              }
                            >
                              <span
                                className={cn(
                                  'mt-1 size-2.5 shrink-0 rounded-full border',
                                  selected ? 'border-primary bg-primary' : 'border-muted-foreground/50',
                                )}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center justify-between gap-2 text-xs font-medium">
                                  {mode.label}
                                  {!mode.available && (
                                    <span className="text-[10px] font-normal text-muted-foreground">未配置</span>
                                  )}
                                </span>
                                <span className="mt-0.5 block break-all text-[10px] text-muted-foreground">
                                  {mode.model ?? (mode.id === 'pro' ? '未配置 Pro 模型' : 'Provider 默认模型')}
                                </span>
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </section>
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-1.5" aria-label="拍摄设置摘要">
          <div className="flex items-center gap-2 text-[10px]">
            <span className="w-7 shrink-0 text-muted-foreground">风格</span>
            <span className="rounded-md border border-border/60 bg-muted/30 px-1.5 py-0.5 text-muted-foreground">
              {settings.artStyle !== undefined && settings.artStyle !== ''
                ? settings.artStyle
                : '无风格'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1 text-[10px]">
            <span className="mr-1 w-7 shrink-0 text-muted-foreground">参数</span>
            <span className="rounded-md border border-border/60 bg-muted/30 px-1.5 py-0.5 text-muted-foreground">
              {effectiveAspectRatio ?? '默认画幅'}
            </span>
            <span className="rounded-md border border-border/60 bg-muted/30 px-1.5 py-0.5 text-muted-foreground">
              {effectiveResolution === '4k' ? '4K' : (effectiveResolution ?? '默认分辨率')}
            </span>
            <span className="rounded-md border border-border/60 bg-muted/30 px-1.5 py-0.5 text-muted-foreground">
              {selectedMode?.label ?? 'Standard'}
            </span>
          </div>
        </div>
        {videoGen ? (
          <Button
            size="sm"
            disabled={!canShoot || video.activeJob !== null || shooting}
            data-testid={`flow-shoot-${roll.id}`}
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
          <Button
            size="sm"
            disabled
            title="视频生成未配置"
            data-testid={`flow-shoot-${roll.id}`}
          >
            <Clapperboard data-icon="inline-start" />
            开机拍摄
          </Button>
        )}
        {shootError !== null && (
          <p data-testid={`flow-shoot-error-${roll.id}`} className="text-xs text-destructive">
            {shootError}
          </p>
        )}
        {keyframeNotice && (
          <p
            data-testid={`flow-shoot-keyframe-notice-${roll.id}`}
            className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-400"
          >
            当前模型不支持多关键帧拼接,已按首帧 + 文本时间轴生成
          </p>
        )}
        {truncatedKept !== undefined && (
          <p
            data-testid={`flow-shoot-keyframes-truncated-${roll.id}`}
            className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-400"
          >
            关键帧超过模型上限,已保留前 {Math.max(truncatedKept - 1, 0)} 张与最后一张
          </p>
        )}
        {video.failedJob && !video.activeJob && (
          <InlineGenError
            title="拍摄失败"
            message={video.failedJob.error?.message ?? '拍摄失败'}
            onRetry={() => void shoot()}
          />
        )}
        {selectedVersion !== null && (
          <video
            key={selectedVersion.videoAssetId}
            data-testid={`flow-video-${roll.id}`}
            controls
            preload="metadata"
            src={assetStore.url(selectedVersion.videoAssetId)}
            className="w-full rounded-lg ring-1 ring-foreground/10"
          />
        )}
        {video.versions.length > 0 && (
          <div className="flex flex-col gap-1">
            <button
              type="button"
              className="flex items-center gap-1 self-start text-[11px] text-muted-foreground hover:text-foreground"
              aria-expanded={versionsExpanded}
              onClick={() => setExpandedVersionRoll(versionsExpanded ? null : roll.id)}
            >
              <ChevronRight
                className={cn('size-3 transition-transform', versionsExpanded && 'rotate-90')}
              />
              <span>历史版本({video.versions.length})</span>
              {selectedVersionNumber !== null && <span>· 当前 V{selectedVersionNumber}</span>}
            </button>
            {versionsExpanded && (
              <ol className="flex flex-col gap-0.5" data-testid={`flow-versions-${roll.id}`}>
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
                      data-testid={`flow-version-select-${version.jobId}`}
                      onClick={() =>
                        patchRoll({ videoSelectedAssetId: version.videoAssetId })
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
                      data-testid={`flow-version-remove-${version.jobId}`}
                      onClick={() => removeVersion(version.videoAssetId)}
                    >
                      <Trash2 />
                    </Button>
                  </li>
                )
              })}
              </ol>
            )}
          </div>
        )}
      </NodeShell>
    </>
  )
}
