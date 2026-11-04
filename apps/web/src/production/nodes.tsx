import { useState } from 'react'
import { Handle, Position } from '@xyflow/react'
import {
  AlertTriangle,
  Check,
  Clapperboard,
  Ellipsis,
  FolderInput,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Package,
  Plus,
  Trash2,
  User,
} from 'lucide-react'
import { createId, resolveInlineMentionText, ROLL_BUDGET_OPTIONS } from '@dreamloom/script-core'
import type { InlineMention, ProductionShot, Shot } from '@dreamloom/script-core'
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
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ImageArea } from '../components/ImageArea.js'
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

/** 画幅比例选项;「默认」不存设置,拍摄时不携带 aspectRatio(服务端 adaptive)。 */
const ASPECT_RATIO_DEFAULT = '__default__'
const ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', 'adaptive'] as const

function NodeShell({
  title,
  tone,
  children,
  testId,
}: {
  title: string
  tone: 'roll' | 'location' | 'character' | 'shoot'
  children: React.ReactNode
  testId?: string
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
        <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">{title}</span>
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

/** 地点参考节点:堪景图(分镜图生成的参考素材)。 */
export function LocationFlowNode({ data }: { data: { locationId: string } }) {
  const flow = useProductionFlow()
  const { entityStore, assetStore, imageGen, settings } = flow
  const location = entityStore.getLocation(data.locationId) ?? null
  const imageState = imageGen?.stateForRef(data.locationId)
  if (!location) return null
  const imageAssetId = location.imageAssetId ?? imageState?.assetId ?? null

  /** 堪景图链:点击直接以场地名 + 美术风格为提示词出图,无弹窗。 */
  const generate = async () => {
    if (!imageGen) return
    await imageGen.createJob({
      prompt: `${location.name}场景堪景图${
        settings.artStyle !== undefined && settings.artStyle !== ''
          ? `,${settings.artStyle}风格`
          : ''
      }`,
      size: { width: 1024, height: 1024 },
      targetAssetType: 'location_image',
      refId: location.id,
      binding: { entity: 'location', entityId: location.id, field: 'imageAssetId' },
    })
  }

  return (
    <>
      <Handle type="source" position={Position.Right} className="opacity-0" />
      <NodeShell title="场景地点(参考)" tone="location" testId={`flow-location-${location.id}`}>
        <div className="flex items-center gap-2">
          {imageAssetId !== null ? (
            <img
              src={assetStore.url(imageAssetId)}
              alt={`${location.name}堪景图`}
              className="size-8 shrink-0 rounded-md object-cover"
            />
          ) : (
            <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted">
              <MapPin className="size-4 text-muted-foreground" />
            </span>
          )}
          <span className="min-w-0 flex-1 truncate text-xs font-medium">{location.name}</span>
        </div>
        {imageState?.failedJob && !imageState.activeJob && (
          <InlineGenError
            title="生图失败"
            message={imageState.failedJob.error?.message ?? '生图失败'}
            onRetry={() => void generate().catch(() => {})}
          />
        )}
        {location.imageAssetId === undefined && imageGen && (
          <Button
            variant="outline"
            size="xs"
            disabled={imageState?.activeJob != null}
            data-testid={`flow-location-gen-${location.id}`}
            onClick={() => void generate().catch(() => {})}
          >
            {imageState?.activeJob != null ? (
              <Loader2 data-icon="inline-start" className="animate-spin" />
            ) : (
              <ImageIcon data-icon="inline-start" />
            )}
            {imageState?.activeJob != null ? '生成中' : '生成堪景图'}
          </Button>
        )}
      </NodeShell>
    </>
  )
}

/** 出场人物参考节点:形象图(分镜图生成的参考素材)。 */
export function CharacterFlowNode({ data }: { data: { characterId: string } }) {
  const flow = useProductionFlow()
  const { entityStore, assetStore, imageGen } = flow
  const character = entityStore.getCharacter(data.characterId)
  const imageState = imageGen?.stateForRef(data.characterId)
  if (!character) return null
  const avatarAssetId = character.avatarAssetId

  /** 形象图链:点击直接以人物名为提示词出图,无弹窗。 */
  const generate = async () => {
    if (!imageGen) return
    await imageGen.createJob({
      prompt: `${character.name}人物形象图`,
      size: { width: 1024, height: 1024 },
      targetAssetType: 'character_avatar',
      refId: character.id,
      binding: { entity: 'character', entityId: character.id, field: 'avatarAssetId' },
    })
  }

  return (
    <>
      <Handle type="source" position={Position.Right} className="opacity-0" />
      <NodeShell
        title="出场人物(参考)"
        tone="character"
        testId={`flow-character-${character.id}`}
      >
        <div className="flex items-center gap-2">
          {avatarAssetId !== undefined ? (
            <img
              src={assetStore.url(avatarAssetId)}
              alt={`${character.name}形象图`}
              className="size-8 shrink-0 rounded-md object-cover"
            />
          ) : (
            <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted">
              <User className="size-4 text-muted-foreground" />
            </span>
          )}
          <span className="min-w-0 flex-1 truncate text-xs font-medium">{character.name}</span>
        </div>
        {imageState?.failedJob && !imageState.activeJob && (
          <InlineGenError
            title="生图失败"
            message={imageState.failedJob.error?.message ?? '生图失败'}
            onRetry={() => void generate().catch(() => {})}
          />
        )}
        {avatarAssetId === undefined && imageGen && (
          <Button
            variant="outline"
            size="xs"
            disabled={imageState?.activeJob != null}
            data-testid={`flow-character-gen-${character.id}`}
            onClick={() => void generate().catch(() => {})}
          >
            {imageState?.activeJob != null ? (
              <Loader2 data-icon="inline-start" className="animate-spin" />
            ) : (
              <ImageIcon data-icon="inline-start" />
            )}
            {imageState?.activeJob != null ? '生成中' : '生成形象图'}
          </Button>
        )}
      </NodeShell>
    </>
  )
}

const CONTINUITY_LABEL = { natural: '独立生成', lastFrame: '尾帧接力' } as const

/** 道具参考节点:道具图(分镜图/视频生成的参考素材)。 */
export function PropFlowNode({ data }: { data: { propId: string } }) {
  const flow = useProductionFlow()
  const { entityStore, assetStore, imageGen } = flow
  const prop = entityStore.getProp(data.propId)
  const imageState = imageGen?.stateForRef(data.propId)
  if (!prop) return null

  /** 道具图链:点击直接以道具名为提示词出图,无弹窗。 */
  const generate = async () => {
    if (!imageGen) return
    await imageGen.createJob({
      prompt: `${prop.name}道具图`,
      size: { width: 1024, height: 1024 },
      targetAssetType: 'prop_image',
      refId: prop.id,
      binding: { entity: 'prop', entityId: prop.id, field: 'imageAssetId' },
    })
  }

  return (
    <>
      <Handle type="source" position={Position.Right} className="opacity-0" />
      <NodeShell title="道具(参考)" tone="character" testId={`flow-prop-${prop.id}`}>
        <div className="flex items-center gap-2">
          {prop.imageAssetId !== undefined ? (
            <img
              src={assetStore.url(prop.imageAssetId)}
              alt={`${prop.name}道具图`}
              className="size-8 shrink-0 rounded-md object-cover"
            />
          ) : (
            <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted">
              <Package className="size-4 text-muted-foreground" />
            </span>
          )}
          <span className="min-w-0 flex-1 truncate text-xs font-medium">{prop.name}</span>
        </div>
        {imageState?.failedJob && !imageState.activeJob && (
          <InlineGenError
            title="生图失败"
            message={imageState.failedJob.error?.message ?? '生图失败'}
            onRetry={() => void generate().catch(() => {})}
          />
        )}
        {prop.imageAssetId === undefined && imageGen && (
          <Button
            variant="outline"
            size="xs"
            disabled={imageState?.activeJob != null}
            data-testid={`flow-prop-gen-${prop.id}`}
            onClick={() => void generate().catch(() => {})}
          >
            {imageState?.activeJob != null ? (
              <Loader2 data-icon="inline-start" className="animate-spin" />
            ) : (
              <ImageIcon data-icon="inline-start" />
            )}
            {imageState?.activeJob != null ? '生成中' : '生成道具图'}
          </Button>
        )}
      </NodeShell>
    </>
  )
}

/** 胶卷节点(当前选中卷):分镜卡列表 + 总时长预算 + 时间轴 + 添加分镜。 */
export function RollFlowNode() {
  const flow = useProductionFlow()
  const { session, scene, scriptShots, currentRoll } = flow
  const { roll, shots, index } = currentRoll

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
        title={rollDisplayName(roll, index)}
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

/** 拍摄节点(当前选中卷):就绪清单 + 拍摄设置(风格/画幅/清晰度/制作水平/
 *  接力/关键帧) + 开拍 + 成片播放与版本。分镜与时间轴在胶卷节点。 */
export function ShootFlowNode() {
  const flow = useProductionFlow()
  const { session, entityStore, assetStore, settings, updateSettings, scene, characters, location, currentRoll, videoGen } = flow
  const [shooting, setShooting] = useState(false)
  const [shootError, setShootError] = useState<string | null>(null)
  const [keyframeNotice, setKeyframeNotice] = useState(false)
  const [truncatedKept, setTruncatedKept] = useState<number | undefined>(undefined)
  const model = currentRoll
  const { roll, shots, video, prevLastFrameAssetId, isFirstRoll } = model

  const locationBound = scene.locationId !== null && location !== null
  const budgetSec = rollBudgetSec(roll)
  const missing = missingShootPrerequisites({ locationBound, characters, shots, budgetSec })
  const continuity = roll.continuity ?? 'natural'
  const keyframeMode = roll.keyframeMode ?? 'firstShot'
  const lastFrameAvailable = prevLastFrameAssetId !== null
  const canShoot = missing.length === 0

  const durationSec = videoDurationSec(shots, settings.budgetSec)
  const timeline = videoTimeline(shots, {
    keyframes: keyframeMode === 'manual',
    dictionary: entityStore,
  })

  const selectedVersion =
    video.versions.find((version) => version.videoAssetId === roll.videoSelectedAssetId) ??
    video.versions[0] ??
    null

  const patchRoll = (patch: Partial<Omit<typeof roll, 'id' | 'episodeId' | 'sceneId'>>) => {
    const latest = session.getProductionRoll(roll.id)
    if (latest) session.upsertProductionRoll({ ...latest, ...patch })
  }

  const artStyleValue =
    settings.artStyle === undefined || settings.artStyle === ''
      ? ART_STYLE_NONE
      : (ART_STYLE_PRESETS as readonly string[]).includes(settings.artStyle)
        ? settings.artStyle
        : ART_STYLE_CUSTOM

  const shoot = async () => {
    if (!videoGen || !canShoot || video.activeJob !== null) return
    const first = firstFrameShot(shots)
    const firstFrameAssetId =
      continuity === 'lastFrame' && prevLastFrameAssetId !== null
        ? prevLastFrameAssetId
        : first?.imageAssetId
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
        ...(settings.resolution !== undefined ? { resolution: settings.resolution } : {}),
        // 仅用户显式选择画幅时才发送;未选择保留服务端 adaptive 行为。
        ...(settings.aspectRatio !== undefined ? { aspectRatio: settings.aspectRatio } : {}),
        firstFrameAssetId,
        brief: assembleSceneRollBrief({ scene, characters, location, settings, timeline }),
        sceneId: scene.sceneId,
        rollId: roll.id,
        timeline,
        ...(settings.artStyle !== undefined && settings.artStyle !== ''
          ? { artStyle: settings.artStyle }
          : {}),
        ...(settings.productionLevel !== undefined
          ? { productionLevel: settings.productionLevel }
          : {}),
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
      <NodeShell title={`拍摄 · ${rollDisplayName(roll, model.index)}`} tone="shoot" testId={`flow-shoot-node-${roll.id}`}>
        {/* 拍摄设置:美术风格 / 画幅 / 清晰度 / 制作水平(接力与关键帧在下方)。 */}
        <div className="flex items-center gap-2 text-xs">
          <span className="shrink-0 text-muted-foreground">风格</span>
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
            <SelectTrigger
              size="sm"
              aria-label="美术风格"
              className="h-6 flex-1 text-xs"
              data-testid={`flow-shoot-art-style-${roll.id}`}
            >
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
        </div>
        {artStyleValue === ART_STYLE_CUSTOM && (
          <Input
            aria-label="自定义美术风格"
            placeholder="输入风格…"
            className="h-6 text-xs"
            value={settings.artStyle ?? ''}
            onChange={(event) => updateSettings({ artStyle: event.target.value })}
          />
        )}
        <div className="flex items-center gap-2 text-xs">
          <span className="shrink-0 text-muted-foreground">画幅</span>
          <Select
            value={settings.aspectRatio ?? ASPECT_RATIO_DEFAULT}
            onValueChange={(value) => {
              if (value === null) return
              if (value === ASPECT_RATIO_DEFAULT) {
                updateSettings({ aspectRatio: undefined })
              } else {
                updateSettings({ aspectRatio: value as (typeof ASPECT_RATIOS)[number] })
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="h-6 flex-1 text-xs"
              aria-label="画幅比例"
              data-testid={`flow-shoot-aspect-${roll.id}`}
            >
              <span className="flex flex-1 text-left">{settings.aspectRatio ?? '默认'}</span>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectItem value={ASPECT_RATIO_DEFAULT}>默认</SelectItem>
              {ASPECT_RATIOS.map((ratio) => (
                <SelectItem key={ratio} value={ratio}>
                  {ratio}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="shrink-0 text-muted-foreground">清晰度</span>
          <Select
            value={settings.resolution ?? RESOLUTION_DEFAULT}
            onValueChange={(value) => {
              if (value === null) return
              if (value === RESOLUTION_DEFAULT) {
                updateSettings({ resolution: undefined })
              } else {
                updateSettings({ resolution: value as (typeof RESOLUTIONS)[number] })
              }
            }}
          >
            <SelectTrigger size="sm" className="h-6 flex-1 text-xs" aria-label="清晰度">
              <span className="flex flex-1 text-left">{settings.resolution ?? '默认'}</span>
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
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="shrink-0 text-muted-foreground">制作水平</span>
          <Select
            value={settings.productionLevel ?? 'classic'}
            onValueChange={(value) => {
              if (value === null) return
              updateSettings({ productionLevel: value as 'classic' | 'ultra' })
            }}
          >
            <SelectTrigger size="sm" className="h-6 flex-1 text-xs" aria-label="制作水平">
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
        </div>
        {canShoot ? (
          <p
            className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400"
            data-testid={`flow-shoot-ready-${roll.id}`}
          >
            <Check className="size-3.5" />
            万事俱备,可以开拍
          </p>
        ) : (
          <div
            data-testid={`flow-shoot-missing-${roll.id}`}
            className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-400"
          >
            <p className="font-medium">还差几样才能开拍:</p>
            <ul className="mt-0.5 flex flex-col gap-0.5">
              {missing.map((item) => (
                <li key={item} className="flex items-start gap-1">
                  <AlertTriangle className="mt-0.5 size-3 shrink-0" />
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
              patchRoll({ continuity: value === 'lastFrame' ? 'lastFrame' : 'natural' })
            }
          >
            <SelectTrigger
              size="sm"
              className="h-6 flex-1 text-xs"
              aria-label="接力设置"
              data-testid={`flow-shoot-continuity-${roll.id}`}
            >
              <span className="flex flex-1 text-left">{CONTINUITY_LABEL[continuity]}</span>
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
        <div className="flex items-center gap-2 text-xs">
          <span className="shrink-0 text-muted-foreground">关键帧</span>
          <Select
            value={keyframeMode}
            onValueChange={(value) =>
              patchRoll({ keyframeMode: value === 'manual' ? 'manual' : 'firstShot' })
            }
          >
            <SelectTrigger
              size="sm"
              className="h-6 flex-1 text-xs"
              aria-label="关键帧模式"
              data-testid={`flow-shoot-keyframe-${roll.id}`}
            >
              <span className="flex flex-1 text-left">
                {keyframeMode === 'manual' ? '手动关键帧' : '首镜图'}
              </span>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectItem value="firstShot">首镜图</SelectItem>
              <SelectItem value="manual">手动关键帧</SelectItem>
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
            `时长 ${durationSec}s`,
          ].join(' · ')}
        </p>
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
            <span className="text-[11px] font-medium text-muted-foreground">
              历史版本({video.versions.length})
            </span>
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
          </div>
        )}
      </NodeShell>
    </>
  )
}
