import { useEffect, useRef, useState } from 'react'
import type { Icon as LucideIcon } from '@phosphor-icons/react'
import { UploadSimple as ImageUp, CircleNotch as Loader2, ArrowsClockwise as RefreshCw, TShirt as Shirt, Sparkle as Sparkles, Trash as Trash2, UserCircleDashed, Users } from '@phosphor-icons/react'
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
import { Card, CardContent, CardFooter } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { ImageArea } from './ImageArea.js'
import type { ImagePreviewItem } from './ImageArea.js'
import { EntityMultiViewImage } from './EntityMultiViewImage.js'
import { SetImagePlaceholder } from './SetImagePlaceholder.js'
import { DitherField } from './DitherField.js'
import type { RefImageState } from '../imagegen/useImageGenJobs.js'
import { isThreeViewImageBinding, type EntityImageBinding } from '../imagegen/api.js'
import { useTranslation } from '../i18n/index.js'

/** Icon-labelled stat shown under the card media (e.g. Clapperboard + "2场"). */
export type EntityCardStat = {
  icon: LucideIcon
  text: string
}

/**
 * AI 生图 facet: wires the card's 生图 button to an image-gen job chain.
 * Absent → the button renders as the disabled 「即将上线」 placeholder.
 */
export type EntityCardGen = {
  /** Current job state for this card (drives 生成中 / 失败重试). */
  state: RefImageState
  /** Start a generation (view opens its prompt dialog). */
  onGenerate: () => void
  /** Retry a failed job through its originating generation chain. */
  onRetry?: () => void
  /** When set, the button renders disabled with this as the reason (title). */
  disabledHint?: string
}

export type EntityCardMultiView = {
  imageUrl?: string
  onGenerate: () => void
  onUpload?: (file: File) => void | Promise<void>
  onDelete?: () => void
}

/**
 * 服化道 facet (Laper 卡片「高级」tab): 定妆照/参考图 + 服化道描述摘录.
 * Present only on character cards; when set (and the grid gets
 * `onUploadLook`), the card renders 形象/服化道 mini-tabs. `gen` wires the
 * 定妆照 生图 button (typically requires the avatar first). The 三视图 pair
 * (`threeViewImageUrl` + `threeViewGen` + `onThreeViewDelete`) is managed
 * from the media area: a 定妆照|三视图 switcher plus hover-only action
 * buttons (生成/重抽/删除三视图).
 */
export type EntityCardLook = {
  imageUrl?: string
  /** 三视图 asset 的 URL — 与 imageUrl(单人定妆照)配对展示。 */
  threeViewImageUrl?: string
  note?: string
  /**
   * 服化道描述直接编辑:输入停顿 debounce 后回调,失焦立即保存。
   * 缺省时服化道描述退回只读摘录。
   */
  onNoteChange?: (note: string) => void
  gen?: EntityCardGen
  /** 三视图生成/重抽(以当前定妆照为参考图);仅已有定妆照时提供。 */
  threeViewGen?: EntityCardGen
  /** 删除三视图(单人定妆照保留);仅已有三视图时提供。 */
  onThreeViewDelete?: () => void
}

/**
 * Entity-agnostic card descriptor consumed by EntityCardGrid. Views map their
 * own records (characters, sets) into this shape — the grid holds no
 * entity-specific knowledge.
 */
export type EntityCardItem = {
  id: string
  name: string
  /**
   * Secondary line overlaid with the name on the media block (character:
   * 男 · 28岁 · 修士). When absent (sets), the name renders in the card
   * body instead of on the media.
   */
  meta?: string
  /** Bio/description excerpt, clamped to three lines. */
  subtitle?: string
  stats: EntityCardStat[]
  placeholderColor?: string
  /**
   * Placeholder treatment when no image is uploaded: 'gradient' (default,
   * solid character color + person icon) for colored entities like characters;
   * 'dashed' (neutral dashed border + centered hint) for color-less entities
   * like sets.
   */
  placeholderVariant?: 'gradient' | 'dashed'
  imageUrl?: string
  previewImages?: readonly ImagePreviewItem[]
  look?: EntityCardLook
  topView?: EntityCardMultiView
  multiView?: EntityCardMultiView
  /** Main-image 生图 chain (角色形象 / 布景堪景图). */
  gen?: EntityCardGen
  /**
   * Explicitly suppress the main-image 生图 button (PropsView without an
   * imageGen config). Absent → the button still renders as the disabled
   * 「即将上线」 placeholder, preserving Characters/Sets behavior.
   */
  hideGen?: boolean
}

export type EntityCardGridProps = {
  items: EntityCardItem[]
  onEdit: (item: EntityCardItem) => void
  onUpload: (item: EntityCardItem, file: File) => void | Promise<void>
  /** Upload in the 服化道 tab (定妆照). Required for the tabs to render. */
  onUploadLook?: (item: EntityCardItem, file: File) => void | Promise<void>
  /** Delete the 定妆照 in the 服化道 tab. */
  onDeleteLook?: (item: EntityCardItem) => void
  /** Delete the main image (角色形象 / 布景堪景图) in the 形象 tab. */
  onDeleteImage?: (item: EntityCardItem) => void
}

function bindingLabel(binding: EntityImageBinding | undefined) {
  if (binding?.entity === 'character') {
    if (binding.field === 'avatarAssetId') return 'entity.cardGrid.mainImage.portrait'
    return isThreeViewImageBinding(binding) ? 'entity.cardGrid.threeViewTab' : 'entity.cardGrid.stylingTab'
  }
  if (binding?.entity === 'set') {
    if (binding.field === 'topViewAssetId') return 'entity.multiView.topViewTab'
    if (binding.field === 'multiViewAssetId') return 'entity.multiView.multiViewTab'
    return 'entity.multiView.scoutTab'
  }
  return undefined
}

/** Hold an update indicator briefly, including when the new image is on a hidden tab. */
function useUpdatedMedia(item: EntityCardItem) {
  const main = item.imageUrl
  const styling = item.look?.imageUrl
  const three = item.look?.threeViewImageUrl
  const top = item.topView?.imageUrl
  const multi = item.multiView?.imageUrl
  const previous = useRef({ main, styling, three, top, multi })
  const [updated, setUpdated] = useState<
    'entity.cardGrid.stylingTab' | 'entity.cardGrid.threeViewTab'
    | 'entity.multiView.topViewTab' | 'entity.multiView.multiViewTab' | null | undefined
  >(null)
  useEffect(() => {
    const before = previous.current
    previous.current = { main, styling, three, top, multi }
    if (multi && multi !== before.multi) setUpdated('entity.multiView.multiViewTab')
    else if (top && top !== before.top) setUpdated('entity.multiView.topViewTab')
    else if (three && three !== before.three) setUpdated('entity.cardGrid.threeViewTab')
    else if (styling && styling !== before.styling) setUpdated('entity.cardGrid.stylingTab')
    else if (main && main !== before.main) setUpdated(undefined)
    else {
      setUpdated(null)
      return
    }
    const timer = setTimeout(() => setUpdated(null), 4000)
    return () => {
      clearTimeout(timer)
    }
  }, [main, styling, three, top, multi])
  return updated
}

/** 输入停顿多久后自动保存服化道描述。 */
const LOOK_NOTE_SAVE_DEBOUNCE_MS = 500

/**
 * 服化道描述框最小高度:让描述框占据原有第二排按钮的空间——描述框 122 + 单行页脚 48
 * = 形象 tab 的内容区 94 + 双行页脚 80,切换 tab 时卡片高度与按钮位置保持一致。
 */
const LOOK_NOTE_MIN_HEIGHT = 'min-h-[122px]'

/**
 * 服化道描述输入框:本地草稿 + 停顿自动保存(debounce)+ 失焦立即保存。
 * 外部值变化(如抽屉编辑同一字段)时回填草稿;提交仅在草稿与现值不同
 * 时发生,空串由调用方决定删除字段。
 */
function LookNoteEditor({
  note,
  testId,
  onNoteChange,
}: {
  note: string | undefined
  testId: string
  onNoteChange: (note: string) => void
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(note ?? '')
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const draftRef = useRef(draft)
  draftRef.current = draft

  // 外部值变化(初始载入 / 抽屉等处编辑)→ 回填草稿。
  useEffect(() => {
    setDraft(note ?? '')
  }, [note])

  // 卸载时清掉未触发的定时器(失焦 flush 已覆盖正常路径)。
  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current)
    },
    [],
  )

  const commit = (value: string) => {
    if (value === (note ?? '')) return
    onNoteChange(value)
  }
  const schedule = (value: string) => {
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      commit(value)
    }, LOOK_NOTE_SAVE_DEBOUNCE_MS)
  }

  return (
    <textarea
      data-testid={testId}
      aria-label={t('entity.cardGrid.lookNoteLabel')}
      className={cn(
        'nodrag w-full resize-none rounded-lg border border-border/60 bg-transparent p-2 text-[13px] leading-5 text-foreground placeholder:text-muted-foreground/50',
        LOOK_NOTE_MIN_HEIGHT,
      )}
      placeholder={t('entity.cardGrid.lookNotePlaceholder')}
      value={draft}
      onChange={(event) => {
        const value = event.target.value
        setDraft(value)
        schedule(value)
      }}
      onBlur={() => {
        if (timerRef.current !== null) {
          clearTimeout(timerRef.current)
          timerRef.current = null
        }
        commit(draftRef.current)
      }}
    />
  )
}

/** 生图 button: wired when the item carries a gen facet, placeholder otherwise.
 *  任务进行中,按钮背景渲染一条持续扫动的虚拟进度带(不反映真实百分比)。
 *  `busyTitle` 在生成未运行但被其他操作(上传)占用时禁用并给出原因。 */
function GenButton({
  gen,
  label,
  className,
  testId,
  busyTitle,
}: {
  gen?: EntityCardGen | undefined
  label: string
  className?: string
  testId: string
  busyTitle?: string
}) {
  const { t } = useTranslation()
  const running = gen?.state.activeJob != null
  const busy = busyTitle !== undefined
  const disabled = gen === undefined || running || busy || gen.disabledHint !== undefined
  const title =
    gen === undefined
      ? t('entity.cardGrid.genComingSoon')
      : running
        ? undefined
        : busy
          ? busyTitle
          : gen.disabledHint
  return (
    <Button
      variant="outline"
      size="xs"
      className={cn('relative overflow-hidden', className)}
      disabled={disabled}
      {...(title !== undefined ? { title } : {})}
      data-testid={testId}
      onClick={gen !== undefined && !disabled ? gen.onGenerate : undefined}
    >
      {running && (
        <span
          aria-hidden
          data-testid="gen-progress"
          className="absolute inset-y-0 left-0 w-1/3 animate-[dl-gen-progress_1.4s_linear_infinite] bg-primary/20"
        />
      )}
      <span className="relative z-10 inline-flex items-center gap-1">
        {running ? (
          <Loader2 data-icon="inline-start" className="animate-spin" />
        ) : (
          <Sparkles data-icon="inline-start" />
        )}
        {running ? t(`generationQueue.status.${gen!.state.activeJob!.status}`) : label}
      </span>
    </Button>
  )
}

/** 生图失败用模态 Alert 提示;关闭只忽略当前任务,新失败仍会再次弹出。 */
function GenError({ gen, testId }: { gen: EntityCardGen; testId: string }) {
  const { t } = useTranslation()
  const [dismissedJobId, setDismissedJobId] = useState<string | null>(null)
  const failedJob = gen.state.failedJob
  const open = failedJob !== null && gen.state.activeJob === null && dismissedJobId !== failedJob.id
  const dismiss = () => {
    if (failedJob) setDismissedJobId(failedJob.id)
  }
  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) dismiss()
      }}
    >
      <AlertDialogContent data-testid={testId}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('entity.cardGrid.genFailedTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {failedJob?.error?.message ?? t('entity.cardGrid.genFailedFallback')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.close')}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              const retry = gen.onRetry ?? gen.onGenerate
              dismiss()
              retry()
            }}
          >
            {t('common.retry')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function EntityCard({
  item,
  onEdit,
  onUpload,
  onUploadLook,
  onDeleteLook,
  onDeleteImage,
}: {
  item: EntityCardItem
  onEdit: (item: EntityCardItem) => void
  onUpload: (item: EntityCardItem, file: File) => void
  onUploadLook?: (item: EntityCardItem, file: File) => void
  onDeleteLook?: (item: EntityCardItem) => void
  /** 形象 tab 主图删除回调(服化道 tab 用 onDeleteLook)。 */
  onDeleteImage?: (item: EntityCardItem) => void
}) {
  const { t } = useTranslation()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const lookInputRef = useRef<HTMLInputElement>(null)
  const multiViewInputRef = useRef<HTMLInputElement>(null)
  const topViewInputRef = useRef<HTMLInputElement>(null)
  const hasLook = item.look !== undefined && onUploadLook !== undefined
  const [tab, setTab] = useState<'main' | 'look'>('main')
  const lookActive = hasLook && tab === 'look'
  // 上传与生图互斥:卡内任一链在跑/在传时,另一侧禁用。
  const [uploading, setUploading] = useState<null | 'main' | 'look' | 'topView' | 'multiView'>(null)
  const activeJob = item.gen?.state.activeJob ?? item.look?.gen?.state.activeJob ?? item.look?.threeViewGen?.state.activeJob
  const genRunning = activeJob != null
  const uploadRunning = uploading !== null

  const runUpload = async (which: 'main' | 'look' | 'topView' | 'multiView', file: File) => {
    if (uploadRunning || genRunning) return
    setUploading(which)
    try {
      if (which === 'main') await onUpload(item, file)
      else if (which === 'look') await onUploadLook?.(item, file)
      else if (which === 'topView') await item.topView?.onUpload?.(file)
      else await item.multiView?.onUpload?.(file)
    } catch {
      // 失败也复位按钮;错误呈现由视图层负责。
    } finally {
      setUploading(null)
    }
  }
  /** The active tab's 生图链 (look tab: 定妆照; main tab: 形象/堪景图). */
  const activeGen = lookActive ? item.look?.gen : item.gen
  const failedGen = [activeGen, item.look?.gen, item.gen].find((gen) => gen?.state.externalFailure)
  const externalFailure = !genRunning ? failedGen?.state.failedJob : null
  const statusSlot = bindingLabel((activeJob ?? externalFailure)?.request?.binding)
  const updatedMedia = useUpdatedMedia(item)
  // 配对展示:三视图与单人定妆照并存;三视图生成完成(从无到有)后自动
  // 切到三视图,被删除时退回单人定妆照。
  const hasThreeView = item.look?.threeViewImageUrl !== undefined
  const [lookView, setLookView] = useState<'styling' | 'threeView'>('styling')
  const selectedLookView = useRef(false)
  const previousHasThreeView = useRef(hasThreeView)
  useEffect(() => {
    if (!selectedLookView.current || (previousHasThreeView.current && !hasThreeView)) {
      setLookView(hasThreeView ? 'threeView' : 'styling')
    }
    previousHasThreeView.current = hasThreeView
  }, [hasThreeView])
  const lookImageUrl =
    lookView === 'threeView' ? item.look?.threeViewImageUrl : item.look?.imageUrl
  const lookImageAlt = t(
    lookView === 'threeView' && hasThreeView
      ? 'script.mentionCard.threeViewAlt'
      : 'script.mentionCard.stylingAlt',
    { name: item.name },
  )
  const hasImage = (lookActive ? lookImageUrl : item.imageUrl) !== undefined
  // 三视图生成/重抽需二次确认(重抽会替换现有三视图)。
  const [threeViewConfirm, setThreeViewConfirm] = useState(false)
  // 配对切换 pill(左上,hover 显现):与总览/关系图谱同一 Tabs 组件(自带
  // 滑动高亮 pill),样式维持黑底半透;经 ImageArea 的 badge 槽渲染。服化道
  // 内两个视图常驻渲染但仅 hover 显现,三视图未生成时也可切入查看占位与生成入口。
  const lookViewSwitcher =
    lookActive && (item.look?.imageUrl !== undefined || hasThreeView) ? (
      <Tabs
        value={lookView}
        onValueChange={(value) => {
          selectedLookView.current = true
          setLookView(value as 'styling' | 'threeView')
        }}
      >
        <TabsList
          aria-label={t('entity.cardGrid.lookViewTabs', { name: item.name })}
          className="nodrag absolute top-2 left-2 z-10 rounded-full bg-black/45 p-0.5 text-white opacity-0 backdrop-blur-sm transition-opacity group-data-horizontal/tabs:h-6 focus-within:opacity-100 group-hover:opacity-100"
        >
          {(
            [
              ['styling', t('entity.cardGrid.stylingTab')],
              ['threeView', t('entity.cardGrid.threeViewTab')],
            ] as const
          ).map(([value, label]) => (
            <TabsTrigger
              key={value}
              value={value}
              onClick={() => { selectedLookView.current = true }}
              aria-label={label}
              data-testid={`look-view-${value}-${item.id}`}
              className="rounded-full px-1.5 py-0 text-[10px] leading-none text-white/80 hover:text-white data-active:text-black"
            >
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    ) : undefined
  // 服化道 hover 操作组(媒体区右下,hover 显现,纯图标钮):重抽目标跟随
  // 当前显示的图——定妆照视图重抽/删除定妆照,三视图视图重抽/删除三视图。
  // 三视图尚未生成时,定妆照视图额外保留「生成三视图」入口。生成或上传
  // 进行中不渲染——busy 遮罩盖住媒体区,操作无意义。z-10 叠在底部名字层
  // 之上,否则名字层(整行 inset-x-0)会挡住点击;right/bottom-2 与左上
  // 切换 pill 及右上预览钮保持相同的 8px 内距。
  const viewingThreeView = lookView === 'threeView'
  const lookHoverActions = (() => {
    const look = item.look
    if (!lookActive || look === undefined || (look.imageUrl === undefined && !hasThreeView)) {
      return undefined
    }
    if (genRunning || uploadRunning) return undefined
    const stylingGen = look.gen
    const threeViewGen = look.threeViewGen
    const canReRollStyling = stylingGen !== undefined && stylingGen.disabledHint === undefined
    const canThreeView = threeViewGen !== undefined
    const showThreeViewDelete =
      viewingThreeView && hasThreeView && look.onThreeViewDelete !== undefined
    const showStylingDelete =
      !viewingThreeView && look.imageUrl !== undefined && onDeleteLook !== undefined
    if (!showThreeViewDelete && !showStylingDelete && !canReRollStyling && !canThreeView) {
      return undefined
    }
    return (
      <div className="nodrag absolute right-2 bottom-2 z-10 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
        {showThreeViewDelete && (
          <IconTooltipButton
            label={t('entity.cardGrid.deleteThreeView')}
            className="bg-black/50! text-white hover:bg-black/50! hover:text-white/60!"
            data-testid={`delete-three-view-${item.id}`}
            onClick={look.onThreeViewDelete}
          >
            <Trash2 />
          </IconTooltipButton>
        )}
        {showStylingDelete && (
          <IconTooltipButton
            label={t('entity.cardGrid.deleteStyling')}
            className="bg-black/50! text-white hover:bg-black/50! hover:text-white/60!"
            data-testid={`delete-styling-${item.id}`}
            onClick={() => onDeleteLook?.(item)}
          >
            <Trash2 />
          </IconTooltipButton>
        )}
        {viewingThreeView ? (
          canThreeView && (
            <IconTooltipButton
              label={t(
                hasThreeView
                  ? 'entity.cardGrid.rerollThreeView'
                  : 'entity.cardGrid.generateThreeView',
              )}
              className="bg-black/50! text-white hover:bg-black/50! hover:text-white/60!"
              data-testid={`gen-three-view-${item.id}`}
              onClick={() => setThreeViewConfirm(true)}
            >
              {hasThreeView ? <RefreshCw /> : <Users />}
            </IconTooltipButton>
          )
        ) : (
          <>
            {canReRollStyling && (
              <IconTooltipButton
                label={t('entity.cardGrid.rerollStyling')}
                className="bg-black/50! text-white hover:bg-black/50! hover:text-white/60!"
                data-testid={`regen-styling-${item.id}`}
                onClick={() => stylingGen.onGenerate()}
              >
                <RefreshCw />
              </IconTooltipButton>
            )}
            {!hasThreeView && canThreeView && (
              <IconTooltipButton
                label={t('entity.cardGrid.generateThreeView')}
                className="bg-black/50! text-white hover:bg-black/50! hover:text-white/60!"
                data-testid={`gen-three-view-${item.id}`}
                onClick={() => setThreeViewConfirm(true)}
              >
                <Users />
              </IconTooltipButton>
            )}
          </>
        )}
      </div>
    )
  })()
  // 形象/堪景图 hover 按钮。多视角卡片在主图视图复用同一组按钮。
  const isSetCard = item.placeholderVariant === 'dashed'
  const mainImageLabel = t(
    isSetCard ? 'entity.cardGrid.mainImage.scout' : 'entity.cardGrid.mainImage.portrait',
  )
  const mainHoverActionButtons = (() => {
    if (lookActive || item.imageUrl === undefined) return undefined
    if (genRunning || uploadRunning) return undefined
    const mainGen = item.gen
    const canReRoll = mainGen !== undefined && mainGen.disabledHint === undefined
    if (onDeleteImage === undefined && !canReRoll) return undefined
    return (
      <>
        {onDeleteImage !== undefined && (
          <IconTooltipButton
            label={t('entity.cardGrid.deleteMainImage', { label: mainImageLabel })}
            className="bg-black/50! text-white hover:bg-black/50! hover:text-white/60!"
            data-testid={`delete-image-${item.id}`}
            onClick={() => onDeleteImage(item)}
          >
            <Trash2 />
          </IconTooltipButton>
        )}
        {canReRoll && (
          <IconTooltipButton
            label={t('entity.cardGrid.rerollMainImage', { label: mainImageLabel })}
            className="bg-black/50! text-white hover:bg-black/50! hover:text-white/60!"
            data-testid={`regen-image-${item.id}`}
            onClick={() => mainGen!.onGenerate()}
          >
            <RefreshCw />
          </IconTooltipButton>
        )}
      </>
    )
  })()
  const mainHoverActions = mainHoverActionButtons !== undefined ? (
    <div className="nodrag absolute right-2 bottom-2 z-10 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
      {mainHoverActionButtons}
    </div>
  ) : undefined
  // Laper 式双色渐变:角色色 → 加深 68%,底部足够深,白字无需黑纱。
  const gradientColor = item.placeholderColor ?? '#64748b'
  const gradient = `linear-gradient(${gradientColor} 0%, color-mix(in srgb, ${gradientColor} 68%, black) 100%)`

  return (
    <div
      className={cn(
        'flex flex-col',
        // 有 tab 时:外壳统一承担圆角/描边/阴影,内部无任何分割线
        hasLook &&
          'overflow-hidden rounded-3xl bg-card text-sm text-card-foreground shadow-sm ring-1 ring-foreground/10 transition-shadow hover:shadow-md',
      )}
      data-testid={`entity-card-${item.id}`}
    >
      {/* 形象/服化道 tab:撑满卡宽;选中项与卡身无缝。未选中项的描边拆三件:
          before 画分隔线+底边直线段(距外角 12px 处收笔,避免横线穿出圆角),
          after 在外下角画向下弯的肘形弧接续。
          弧线下方/底边线以下必须是卡身色,否则按钮的 bg-muted/40 会从透明
          伪元素透出(中间角)或显式铺满(after)形成漏色;故按钮叠一层径向渐变
          把角盒内弧线外侧补成 var(--card),after 底色也用 card。
          外下角的灰色底块垫在 after 白色内弧之下,避免圆角外侧透出卡身白色。 */}
      {hasLook && (
        <div role="tablist" aria-label={t('entity.cardGrid.cardTabs', { name: item.name })} className="nodrag flex">
          {(
            [
              ['main', t('entity.cardGrid.mainTab')],
              ['look', t('entity.cardGrid.lookTab')],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              data-card-tab={value}
              onClick={() => setTab(value)}
              className={cn(
                'group/tab flex flex-1 items-center justify-center gap-1.5 py-2 text-xs font-medium transition-colors',
                tab === value
                  ? 'bg-card text-foreground'
                  : cn(
                      'relative bg-muted/40 text-muted-foreground after:absolute after:top-full after:-mt-px after:h-3 after:w-3 after:border-t after:border-border/60 after:bg-card before:absolute before:inset-y-0 before:border-b before:border-border/60 hover:bg-muted/70 hover:text-foreground',
                      value === 'main'
                        ? // 分隔线在右侧(border-r 顺 rounded-br 弯入底边线),外角在左;
                          // 角盒在右下角,渐变圆心对盒左上角
                          cn(
                            'before:right-0 before:left-3 before:rounded-br-xl before:border-r after:left-0 after:rounded-tl-xl after:border-l',
                            '[background-image:radial-gradient(circle_at_0%_0%,transparent_0_12.5px,var(--card)_13px)] [background-size:14px_14px] [background-position:right_bottom] [background-repeat:no-repeat]',
                          )
                        : // 分隔线在左侧(border-l 顺 rounded-bl 弯入底边线),外角在右;
                          // 角盒在左下角,渐变圆心对盒右上角
                          cn(
                            'before:right-3 before:left-0 before:rounded-bl-xl before:border-l after:right-0 after:rounded-tr-xl after:border-r',
                            '[background-image:radial-gradient(circle_at_100%_0%,transparent_0_12.5px,var(--card)_13px)] [background-size:14px_14px] [background-position:left_bottom] [background-repeat:no-repeat]',
                          ),
                    ),
              )}
            >
              {tab !== value && (
                <span
                  aria-hidden
                  className={cn(
                    'pointer-events-none absolute top-full -mt-px h-3 w-3 bg-muted/40 transition-colors group-hover/tab:bg-muted/70',
                    value === 'main' ? 'left-0' : 'right-0',
                  )}
                />
              )}
              {label}
            </button>
          ))}
        </div>
      )}
      <Card
        size="sm"
        className={cn(
          'gap-0 pt-0',
          hasLook
            ? 'rounded-none shadow-none ring-0'
            : 'rounded-3xl shadow-sm transition-shadow hover:shadow-md',
        )}
      >
        {/* 媒体区内嵌(Laper):四周留白 + 正方形 + rounded-2xl */}
        <div className="p-2">
          <div className="relative aspect-square w-full overflow-hidden rounded-2xl">
            {lookActive ? (
              lookView === 'threeView' || lookImageUrl !== undefined ? (
                /* 与分镜卡片同一 ImageArea:hover 出现预览钮,FLIP 全屏 lightbox;
                   配对切换 pill 常驻(badge 槽),三视图未生成时显示占位。 */
                <ImageArea
                  imageUrl={lookImageUrl ?? null}
                  alt={lookImageAlt}
                  className="absolute inset-0"
                  {...(lookView === 'threeView'
                    ? { placeholder: t('entity.cardGrid.threeViewEmpty') }
                    : {})}
                  {...(item.previewImages !== undefined
                    ? { previewImages: item.previewImages }
                    : {})}
                  {...(lookViewSwitcher !== undefined ? { badge: lookViewSwitcher } : {})}
                  {...(lookHoverActions !== undefined ? { actions: lookHoverActions } : {})}
                />
              ) : (
                <div
                  data-placeholder-variant="gradient"
                  className="flex h-full w-full flex-col items-center justify-center gap-1.5"
                  style={{ background: gradient }}
                >
                  <Shirt className="size-10 text-white/50" />
                  <span className="text-xs text-white/70">{t('entity.cardGrid.noStylingImage')}</span>
                </div>
              )
            ) : item.imageUrl !== undefined ? (
              item.multiView !== undefined ? (
                <EntityMultiViewImage
                  entityId={item.id}
                  name={item.name}
                  mainImageUrl={item.imageUrl}
                  topView={item.topView ?? { onGenerate: item.multiView.onGenerate }}
                  multiView={item.multiView}
                  busy={genRunning || uploadRunning}
                  mainActions={mainHoverActionButtons}
                  {...(item.topView?.onUpload !== undefined
                    ? { onUploadTop: () => topViewInputRef.current?.click() }
                    : {})}
                  {...(item.multiView.onUpload !== undefined
                    ? { onUploadMulti: () => multiViewInputRef.current?.click() }
                    : {})}
                />
              ) : (
                <ImageArea
                  imageUrl={item.imageUrl}
                  alt={item.name}
                  className="absolute inset-0"
                  {...(item.previewImages !== undefined
                    ? { previewImages: item.previewImages }
                    : {})}
                  {...(mainHoverActions !== undefined ? { actions: mainHoverActions } : {})}
                />
              )
            ) : item.placeholderVariant === 'dashed' ? (
              <div
                data-placeholder-variant="dashed"
                className="relative h-full w-full overflow-hidden rounded-xl border-2 border-dashed border-border bg-muted/40"
              >
                <SetImagePlaceholder />
              </div>
            ) : (
              <div
                data-placeholder-variant="gradient"
                className="flex h-full w-full items-center justify-center"
                style={{ background: gradient }}
              >
                <UserCircleDashed className="size-12 text-white/50" />
              </div>
            )}
            {/* 名字叠在色块/图片上(角色);虚线占位(布景)的名字在卡身 */}
            {/* 生成/上传中:beui.dev image-generation 同款 dither 点阵占位
                (见 DitherField),底层旧图 backdrop 失焦。wrapper 常驻、
                data-busy 翻转 + opacity 过渡 → 完成时遮罩淡出、图片锐利
                显现(beui 的 blur-to-sharp reveal);DOM 序在内容之后、
                名字之前 → 名字不被遮盖。 */}
            <div
              data-testid="media-busy"
              data-busy={genRunning || uploadRunning ? 'true' : 'false'}
              aria-hidden
              className={cn(
                'pointer-events-none absolute inset-0 overflow-hidden rounded-2xl transition-opacity duration-500 ease-out',
                genRunning || uploadRunning ? 'opacity-100' : 'opacity-0',
              )}
            >
              <div className="dl-media-busy-surface absolute inset-0 bg-muted/85" />
              {(genRunning || uploadRunning) && (
                <DitherField className="absolute inset-0 h-full w-full text-foreground/70" />
              )}
            </div>
            {(activeJob || (updatedMedia !== null && !externalFailure)) && (
              <div
                role="status"
                data-testid="media-job-status"
                className="pointer-events-none absolute inset-x-2 top-2 z-10 mx-auto flex w-fit max-w-full items-center gap-1.5 rounded-full bg-background/90 px-2.5 py-1 text-xs text-foreground shadow-sm"
              >
                {activeJob && <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />}
                <span className="truncate">
                  {activeJob
                    ? [statusSlot ? t(statusSlot) : undefined, t(`generationQueue.status.${activeJob.status}`)].filter(Boolean).join(' · ')
                    : [updatedMedia ? t(updatedMedia) : undefined, t('generationQueue.status.succeeded')].filter(Boolean).join(' · ')}
                </span>
              </div>
            )}
            {item.placeholderVariant !== 'dashed' && (
              <>
                {/* 上传的照片明暗不可控,底部轻压暗保证白字可读;渐变占位本身够深 */}
                {hasImage && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/45 to-transparent" />
                )}
                {/* 纯文本,不拦截指针:hover/点击留给图片与浮层按钮 */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-0.5 p-3.5">
                  <span className="truncate text-base font-semibold text-white">{item.name}</span>
                  {item.meta !== undefined && !lookActive && (
                    <span className="truncate text-xs text-white/80">{item.meta}</span>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
        <CardContent className="flex flex-1 flex-col gap-2 pt-1">
          {externalFailure && failedGen && (
            <div className="flex items-center justify-between gap-2" role="status">
              <p
                className="min-w-0 truncate text-xs text-destructive"
                title={externalFailure.error?.message}
              >
                {statusSlot ? `${t(statusSlot)} · ` : ''}{externalFailure.error?.message ?? t('entity.cardGrid.genFailedTitle')}
              </p>
              <Button size="xs" variant="ghost" onClick={failedGen.onRetry ?? failedGen.onGenerate}>
                {t('common.retry')}
              </Button>
            </div>
          )}
          {item.placeholderVariant === 'dashed' && (
            <div className="truncate text-sm font-semibold">{item.name}</div>
          )}
          {lookActive ? (
            <div className="flex flex-col gap-1">
              {item.look?.onNoteChange !== undefined ? (
                <LookNoteEditor
                  note={item.look.note}
                  testId={`entity-card-look-note-${item.id}`}
                  onNoteChange={item.look.onNoteChange}
                />
              ) : (
                <p
                  data-testid={`entity-card-look-note-${item.id}`}
                  className={cn(
                    'line-clamp-3 rounded-lg border border-border/60 p-2 text-[13px] leading-5 text-muted-foreground',
                    LOOK_NOTE_MIN_HEIGHT,
                  )}
                >
                  {item.look?.note !== undefined && item.look.note !== ''
                    ? item.look.note
                    : t('entity.cardGrid.lookNoteFallback')}
                </p>
              )}
            </div>
          ) : (
            <>
              {/* 统计徽章(Laper):带边框的小 pill */}
              <div className="flex items-center gap-1.5">
                {item.stats.map((stat, index) => (
                  <span
                    key={`${stat.text}-${index}`}
                    className="inline-flex items-center gap-1 rounded-full border border-border/60 px-1.5 py-0.5 text-[11px] text-muted-foreground"
                  >
                    <stat.icon className="size-3" />
                    {stat.text}
                  </span>
                ))}
              </div>
              {item.subtitle !== undefined && (
                <p className="line-clamp-3 min-h-15 text-[13px] leading-5 text-muted-foreground">
                  {item.subtitle}
                </p>
              )}
            </>
          )}
        </CardContent>
        <CardFooter
          className={cn('nodrag items-start gap-2', lookActive ? undefined : 'min-h-20')}
        >
          {lookActive ? (
            <div className="flex w-full gap-2">
              {/* 服化道 tab:仅图片操作——无定妆照「上传」,有定妆照「上传/删除」,
                  与生图按钮横向同排、均分卡宽。生图运行中上传类按钮禁用(互斥)。 */}
              {item.look?.imageUrl !== undefined ? (
                <>
                  <Button
                    variant="outline"
                    size="xs"
                    className="flex-1"
                    aria-label={t('entity.cardGrid.uploadStylingNamed', { name: item.name })}
                    disabled={genRunning || uploading === 'look'}
                    {...(genRunning ? { title: t('entity.cardGrid.genRunningUploadBlocked') } : {})}
                    onClick={() => lookInputRef.current?.click()}
                  >
                    {uploading === 'look' ? (
                      <Loader2 data-icon="inline-start" className="animate-spin" />
                    ) : (
                      <ImageUp data-icon="inline-start" />
                    )}
                    {uploading === 'look' ? t('entity.cardGrid.uploading') : t('entity.cardGrid.upload')}
                  </Button>
                  {onDeleteLook !== undefined && (
                    <Button
                      variant="outline"
                      size="xs"
                      className="flex-1"
                      aria-label={t('entity.cardGrid.deleteStylingNamed', { name: item.name })}
                      onClick={() => onDeleteLook(item)}
                    >
                      <Trash2 data-icon="inline-start" />
                      {t('common.delete')}
                    </Button>
                  )}
                </>
              ) : (
                <Button
                  variant="outline"
                  size="xs"
                  className="flex-1"
                  aria-label={t('entity.cardGrid.uploadStylingNamed', { name: item.name })}
                  disabled={genRunning || uploading === 'look'}
                  {...(genRunning ? { title: t('entity.cardGrid.genRunningUploadBlocked') } : {})}
                  onClick={() => lookInputRef.current?.click()}
                >
                  {uploading === 'look' ? (
                    <Loader2 data-icon="inline-start" className="animate-spin" />
                  ) : (
                    <ImageUp data-icon="inline-start" />
                  )}
                  {uploading === 'look' ? t('entity.cardGrid.uploading') : t('entity.cardGrid.upload')}
                </Button>
              )}
              <GenButton
                gen={item.look?.gen}
                label={t('entity.cardGrid.generateImage')}
                className="flex-1"
                testId={`gen-look-${item.id}`}
                {...(uploadRunning ? { busyTitle: t('entity.cardGrid.uploadRunningGenBlocked') } : {})}
              />
            </div>
          ) : (
            <div className="flex w-full flex-col gap-2">
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="xs"
                  className="flex-1"
                  onClick={() => onEdit(item)}
                >
                  {t('common.edit')}
                </Button>
                <Button
                  variant="outline"
                  size="xs"
                  className="flex-1"
                  aria-label={t('entity.cardGrid.uploadPortrait', { name: item.name })}
                  disabled={genRunning || uploading === 'main'}
                  {...(genRunning ? { title: t('entity.cardGrid.genRunningUploadBlocked') } : {})}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {uploading === 'main' ? (
                    <Loader2 data-icon="inline-start" className="animate-spin" />
                  ) : (
                    <ImageUp data-icon="inline-start" />
                  )}
                  {uploading === 'main' ? t('entity.cardGrid.uploading') : t('entity.cardGrid.upload')}
                </Button>
              </div>
              {!item.hideGen && (
                <GenButton
                  gen={item.gen}
                  label={t('entity.cardGrid.generateImage')}
                  className="w-full"
                  testId={`gen-image-${item.id}`}
                  {...(uploadRunning ? { busyTitle: t('entity.cardGrid.uploadRunningGenBlocked') } : {})}
                />
              )}
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            data-testid={`avatar-input-${item.id}`}
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) void runUpload('main', file)
              event.target.value = ''
            }}
          />
          {item.topView?.onUpload !== undefined && (
            <input
              ref={topViewInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              data-testid={`top-view-input-${item.id}`}
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void runUpload('topView', file)
                event.target.value = ''
              }}
            />
          )}
          {item.multiView?.onUpload !== undefined && (
            <input
              ref={multiViewInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              data-testid={`multi-view-input-${item.id}`}
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void runUpload('multiView', file)
                event.target.value = ''
              }}
            />
          )}
          {hasLook && (
            <input
              ref={lookInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              data-testid={`styling-input-${item.id}`}
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void runUpload('look', file)
                event.target.value = ''
              }}
            />
          )}
        </CardFooter>
      </Card>
      {/* 生图失败弹窗跟随当前 tab 的生成链(形象/定妆照/堪景图)。 */}
      {activeGen !== undefined && !activeGen.state.externalFailure && (
        <GenError gen={activeGen} testId={`entity-card-gen-error-${item.id}`} />
      )}
      {/* 三视图生成/重抽的二次确认:生成消耗一次生图调用;重抽会替换现有
          三视图(旧图回收)。 */}
      <AlertDialog open={threeViewConfirm} onOpenChange={setThreeViewConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {hasThreeView
                ? t('entity.cardGrid.confirmThreeViewRegen')
                : t('entity.cardGrid.confirmThreeViewGenerate')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {hasThreeView
                ? t('entity.cardGrid.threeViewRegenDetail')
                : t('entity.cardGrid.threeViewGenerateDetail')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              data-testid={`confirm-three-view-${item.id}`}
              onClick={() => {
                setThreeViewConfirm(false)
                item.look?.threeViewGen?.onGenerate()
              }}
            >
              {hasThreeView ? t('entity.cardGrid.confirmReroll') : t('entity.cardGrid.generate')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/**
 * Shared entity card grid (Tasks 13 + 15), restyled after Laper's 角色总览:
 * full-bleed media block with the name/meta overlaid in white, icon-labelled
 * stat row, three-line excerpt, and paired outline actions. Character cards
 * additionally carry Laper's 画像/高级 pattern as 形象/服化道 mini-tabs (the
 * look facet). All behavior is driven by the item descriptors and the
 * callbacks.
 */
export function EntityCardGrid({
  items,
  onEdit,
  onUpload,
  onUploadLook,
  onDeleteLook,
  onDeleteImage,
}: EntityCardGridProps) {
  return (
    <div
      className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-5"
      data-testid="entity-grid"
    >
      {items.map((item) => (
        <EntityCard
          key={item.id}
          item={item}
          onEdit={onEdit}
          onUpload={onUpload}
          {...(onUploadLook !== undefined ? { onUploadLook } : {})}
          {...(onDeleteLook !== undefined ? { onDeleteLook } : {})}
          {...(onDeleteImage !== undefined ? { onDeleteImage } : {})}
        />
      ))}
    </div>
  )
}
