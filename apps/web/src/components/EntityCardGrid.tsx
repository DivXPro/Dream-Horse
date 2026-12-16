import { useContext, useEffect, useRef, useState } from 'react'
import { parseDramaResourceRefPart, type ReplaceEntityImageCommand } from '@dreamloom/script-core'
import type { Icon as LucideIcon } from '@phosphor-icons/react'
import { UploadSimple as ImageUp, CircleNotch as Loader2, ArrowsClockwise as RefreshCw, ChatCircleDots, DotsThree, ImageSquare, PaintBrush, SlidersHorizontal, TShirt as Shirt, Sparkle as Sparkles, Trash as Trash2, UserCircleDashed } from '@phosphor-icons/react'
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ImageOverlayButton } from '@/components/ui/icon-tooltip'
import { ImageArea } from './ImageArea.js'
import type { ImagePreviewEdit, ImagePreviewItem } from './ImageArea.js'
import { EntityImageAdvancedDialog, type AdvancedImageSlot } from './EntityImageAdvancedDialog.js'
import { EntityImageHistory, hasImageHistory, type EntityCardImageHistory } from './EntityImageHistory.js'
import { EntityMultiViewImage, useSetImageView } from './EntityMultiViewImage.js'
import { useEntityImageInpaint, type EntityCardInpaintConfig } from './EntityImageInpaint.js'
import { ImageGenerationOverlay } from './ImageGenerationOverlay.js'
import type { RefImageState } from '../imagegen/useImageGenJobs.js'
import { isThreeViewImageBinding, type EntityImageBinding, type ImageGenJobDto } from '../imagegen/api.js'
import { useTranslation } from '../i18n/index.js'
import { openAgentPanel } from '../agent/prompt-request.js'
import { AppRuntimeContext } from '../runtime.js'

export type { EntityCardImageHistory } from './EntityImageHistory.js'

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
  /** Start a generation immediately; generation never waits for a confirmation. */
  onGenerate: () => void
  /** Retry a failed job through its originating generation chain. */
  onRetry?: () => void
  /** When set, the button renders disabled with this as the reason (title). */
  disabledHint?: string
}

export type EntityCardMultiView = {
  imageUrl?: string
  onGenerate?: () => void
  onUpload?: (file: File) => void | Promise<void>
  onDelete?: () => void
}

/** Character three-view sheet and styling note. */
export type EntityCardLook = {
  threeViewImageUrl?: string
  note?: string
  /**
   * 服化道描述直接编辑:输入停顿 debounce 后回调,失焦立即保存。
   * 缺省时服化道描述退回只读摘录。
   */
  onNoteChange?: (note: string) => void
  gen?: EntityCardGen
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
   * 'icon' (centered icon) for sets and props.
   */
  placeholderVariant?: 'gradient' | 'icon'
  /** Icon shown in the icon placeholder, defaulting to an image icon. */
  placeholderIcon?: LucideIcon
  imageUrl?: string
  previewImages?: readonly ImagePreviewItem[]
  collectionTitle?: string
  imageHistory?: Partial<Record<ReplaceEntityImageCommand['slot'], EntityCardImageHistory>>
  look?: EntityCardLook
  topView?: EntityCardMultiView
  stage?: React.ReactNode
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
  inpaint?: EntityCardInpaintConfig
  onEdit: (item: EntityCardItem) => void
  onUpload: (item: EntityCardItem, file: File) => void | Promise<void>
  /** Upload a three-view sheet. Required for the styling tab to render. */
  onUploadLook?: (item: EntityCardItem, file: File) => void | Promise<void>
  onDeleteLook?: (item: EntityCardItem) => void
  /** Delete the main image (角色形象 / 布景堪景图) in the 形象 tab. */
  onDeleteImage?: (item: EntityCardItem) => void
}

function bindingLabel(binding: EntityImageBinding | undefined) {
  if (binding?.entity === 'character') {
    if (binding.field === 'avatarAssetId') return 'entity.cardGrid.mainImage.portrait'
    return 'entity.cardGrid.stylingTab'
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
  const three = item.look?.threeViewImageUrl
  const top = item.topView?.imageUrl
  const previous = useRef({ main, three, top })
  const [updated, setUpdated] = useState<
    'entity.cardGrid.stylingTab'
    | 'entity.multiView.topViewTab' | null | undefined
  >(null)
  useEffect(() => {
    const before = previous.current
    previous.current = { main, three, top }
    if (top && top !== before.top) setUpdated('entity.multiView.topViewTab')
    else if (three && three !== before.three) setUpdated('entity.cardGrid.stylingTab')
    else if (main && main !== before.main) setUpdated(undefined)
    else {
      setUpdated(null)
      return
    }
    const timer = setTimeout(() => setUpdated(null), 4000)
    return () => {
      clearTimeout(timer)
    }
  }, [main, three, top])
  return updated
}

/** 输入停顿多久后自动保存服化道描述。 */
const LOOK_NOTE_SAVE_DEBOUNCE_MS = 500

const LOOK_NOTE_MIN_HEIGHT = 'min-h-[82px]'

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
        'nodrag w-full resize-none rounded-lg border border-border/60 bg-transparent outline-none focus:border-ring p-2 text-[13px] leading-5 text-foreground placeholder:text-muted-foreground/50',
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
 *  `busyTitle` 在生成未运行但被其他操作(上传)占用时禁用并给出原因。 */
function GenButton({
  gen,
  label,
  actionLabel,
  className,
  testId,
  busyTitle,
}: {
  gen?: EntityCardGen | undefined
  label: string
  actionLabel?: string | undefined
  className?: string
  testId: string
  busyTitle?: string | undefined
}) {
  const { t } = useTranslation()
  const activeJob = gen?.state.activeJob
  const running = activeJob != null
  const busy = busyTitle !== undefined
  const disabled = gen === undefined || running || busy || gen.disabledHint !== undefined
  const title =
    gen === undefined
      ? t('entity.cardGrid.genComingSoon')
      : running
        ? undefined
        : busy
          ? busyTitle
          : gen.disabledHint ?? actionLabel
  return (
    <Button
      variant={running ? 'secondary' : 'accent'}
      size="xs"
      className={cn(running && 'disabled:pointer-events-auto disabled:cursor-not-allowed disabled:bg-secondary disabled:opacity-100', className)}
      disabled={disabled}
      aria-busy={running}
      aria-label={running ? undefined : actionLabel}
      {...(title !== undefined ? { title } : {})}
      data-testid={testId}
      onClick={gen !== undefined && !disabled ? gen.onGenerate : undefined}
    >
      {!running && <Sparkles data-icon="inline-start" />}
      {running ? t(`generationQueue.status.${activeJob.status}`) : label}
      {running && (
        <span aria-hidden="true" className="dl-gen-dots">
          <span /><span /><span />
        </span>
      )}
    </Button>
  )
}

/** 生图失败用模态 Alert 提示;关闭只忽略当前任务,新失败仍会再次弹出。 */
function GenError({ gen, testId, retryAdvanced }: {
  gen: EntityCardGen
  testId: string
  retryAdvanced(job: ImageGenJobDto): boolean
}) {
  const { t } = useTranslation()
  const [dismissedJobId, setDismissedJobId] = useState<string | null>(null)
  const failedJob = gen.state.failedJob
  const open = failedJob !== null && failedJob.request?.mode !== 'edit' && gen.state.activeJob === null && dismissedJobId !== failedJob.id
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
              if (!failedJob || !retryAdvanced(failedJob)) retry()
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
  overlayImageDetails = false,
  inpaint,
  onEdit,
  onUpload,
  onUploadLook,
  onDeleteLook,
  onDeleteImage,
}: {
  item: EntityCardItem
  overlayImageDetails?: boolean
  inpaint?: EntityCardInpaintConfig
  onEdit: (item: EntityCardItem) => void
  onUpload: (item: EntityCardItem, file: File) => void
  onUploadLook?: EntityCardGridProps['onUploadLook']
  onDeleteLook?: EntityCardGridProps['onDeleteLook']
  /** 形象 tab 主图删除回调(服化道 tab 用 onDeleteLook)。 */
  onDeleteImage?: (item: EntityCardItem) => void
}) {
  const { t } = useTranslation()
  const runtime = useContext(AppRuntimeContext)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const lookInputRef = useRef<HTMLInputElement>(null)
  const topViewInputRef = useRef<HTMLInputElement>(null)
  const hasLook = item.look !== undefined && onUploadLook !== undefined
  const hasStage = item.stage !== undefined
  const hasCardTabs = hasLook || hasStage
  const characterCard = hasLook
  const showSetViews = hasStage || item.topView !== undefined || hasImageHistory(item.imageHistory?.set_top_view)
  const setCard = inpaint?.kind === 'set' || showSetViews
  const compactActions = characterCard || setCard || inpaint?.kind === 'prop'
  const reference = runtime && inpaint ? parseDramaResourceRefPart({
    type: 'data-resource-ref',
    data: {
      role: 'context',
      groupId: 'entity-cards',
      ref: {
        v: 1,
        kind: inpaint.kind,
        id: item.id,
        dramaId: runtime.dramaId,
        snapshot: { label: (item.name.trim() || item.id).slice(0, 300) },
      },
    },
  }) : null
  const { view: selectedSetView, selectView: selectSetView } = useSetImageView(item.imageUrl, item.topView)
  const setView = showSetViews ? selectedSetView : 'main'
  const setViewFacet = setView === 'top' ? item.topView : undefined
  const [tab, setTab] = useState<'main' | 'look' | 'stage'>('main')
  const lookActive = hasLook && tab === 'look'
  const stageActive = hasStage && tab === 'stage'
  const cardTabs: [typeof tab, string][] = [
    ['main', t(hasLook ? 'entity.cardGrid.mainTab' : 'entity.setStage.infoTab')],
    hasLook ? ['look', t('entity.cardGrid.lookTab')] : ['stage', t('entity.setStage.tab')],
  ]
  const activeSlot = lookActive ? 'three_view' : setView === 'top' ? 'top' : 'main'
  // 上传与生图互斥:卡内任一链在跑/在传时,另一侧禁用。
  const [uploading, setUploading] = useState<null | 'main' | 'look' | 'topView'>(null)
  const failedBinding = item.gen?.state.failedJob?.request.binding
  const mainGen = item.gen && failedBinding?.entity === 'set' && failedBinding.field === 'multiViewAssetId'
    ? { ...item.gen, state: { ...item.gen.state, failedJob: null, externalFailure: false } }
    : item.gen
  const activeJob = item.gen?.state.activeJob ?? item.look?.gen?.state.activeJob
  const genRunning = activeJob != null
  const uploadRunning = uploading !== null
  const busy = genRunning || uploadRunning
  const busyTitle = activeJob
    ? t(`generationQueue.status.${activeJob.status}`)
    : uploadRunning ? t('entity.cardGrid.uploading') : undefined
  const genBusyTitle = uploadRunning ? t('entity.cardGrid.uploadRunningGenBlocked') : busyTitle
  const imageActionState = { disabled: busy, title: busyTitle, tooltip: busyTitle }
  const advancedButton = useRef<HTMLButtonElement>(null)
  const imageEdit = useEntityImageInpaint(item.id, inpaint, busyTitle, compactActions ? advancedButton : undefined)
  const { renderButton: renderInpaint, dialog: inpaintDialog } = imageEdit
  const [advanced, setAdvanced] = useState<{ slot: AdvancedImageSlot; retryJob?: ImageGenJobDto }>()
  const [deleteTarget, setDeleteTarget] = useState<AdvancedImageSlot>()
  const retryAdvanced = (job: ImageGenJobDto) => {
    const binding = job.request?.binding
    if (!inpaint || !job.request?.entityGeneration || !binding) return false
    if (binding.entity === 'set' && binding.field === 'multiViewAssetId') return false
    const slot = binding.entity === 'set'
      ? binding.field === 'topViewAssetId' ? 'top' : 'main'
      : isThreeViewImageBinding(binding) ? 'three_view' : 'main'
    setAdvanced({ slot, retryJob: job })
    return true
  }
  const advancedAction = inpaint && item.gen && (
    <Button
      ref={advancedButton}
      variant="outline"
      size="xs"
      disabled={busy}
      title={busyTitle}
      onClick={() => setAdvanced({ slot: lookActive ? 'three_view' : 'main' })}
    >
      <SlidersHorizontal data-icon="inline-start" />
      {t('entity.cardGrid.advancedImage')}
    </Button>
  )

  const runUpload = async (which: 'main' | 'look' | 'topView', file: File) => {
    if (busy) return
    setUploading(which)
    try {
      if (which === 'main') await onUpload(item, file)
      else if (which === 'look') await onUploadLook?.(item, file)
      else await item.topView?.onUpload?.(file)
    } catch {
      // 失败也复位按钮;错误呈现由视图层负责。
    } finally {
      setUploading(null)
    }
  }
  const { onGenerate: generateSetView } = setViewFacet ?? {}
  const activeGen = stageActive ? undefined : lookActive ? item.look?.gen
    : setView === 'main' ? mainGen
      : mainGen && (generateSetView
        ? { ...mainGen, onGenerate: generateSetView }
        : { ...mainGen, disabledHint: t('script.mentionCard.needScoutFirst') })
  const failedGen = [activeGen, item.look?.gen, mainGen].find(
    (gen) => gen?.state.externalFailure && gen.state.failedJob?.request?.mode !== 'edit',
  )
  const externalFailure = !genRunning ? failedGen?.state.failedJob : null
  const statusSlot = bindingLabel((activeJob ?? externalFailure)?.request?.binding)
  const updatedMedia = useUpdatedMedia(item)
  const mediaStatus = activeJob
    ? [statusSlot ? t(statusSlot) : undefined, t(`generationQueue.status.${activeJob.status}`)].filter(Boolean).join(' · ')
    : updatedMedia !== null && !externalFailure && !uploadRunning
      ? [updatedMedia ? t(updatedMedia) : undefined, t('generationQueue.status.succeeded')].filter(Boolean).join(' · ')
      : undefined
  const previewEdit: ImagePreviewEdit | undefined = inpaint && {
    resolve: imageEdit.resolvePreviewEdit,
    references: imageEdit.resolvePreviewReferences,
    modelSelection: imageEdit.modelSelection,
    modelControl: imageEdit.renderModel,
    modelAvailable: imageEdit.modelAvailable,
    maskSupported: imageEdit.maskSupported,
    busy,
    status: mediaStatus,
  }
  const lookImageUrl = item.look?.threeViewImageUrl
  const lookImageAlt = t('script.mentionCard.stylingAlt', { name: item.name })
  const hasImage = (lookActive ? lookImageUrl : setView === 'main' ? item.imageUrl : setViewFacet?.imageUrl) !== undefined
  const mainImageLabel = t(inpaint?.kind === 'prop' ? 'entity.cardGrid.propImageTarget'
    : item.placeholderVariant === 'icon' ? 'entity.cardGrid.mainImage.scout' : 'entity.cardGrid.mainImage.portrait')
  const setImageLabel = t(setView === 'top' ? 'entity.multiView.topViewTab' : 'entity.multiView.scoutTab')
  const uploadLabel = setCard ? t('entity.multiView.uploadView', { label: setImageLabel })
    : lookActive ? t('entity.cardGrid.uploadStylingNamed', { name: item.name })
      : inpaint?.kind === 'prop' ? t('entity.cardGrid.upload')
      : t('entity.cardGrid.uploadPortrait', { name: item.name })
  const deleteLabel = setCard ? t('entity.multiView.deleteView', { label: setImageLabel })
    : lookActive ? t('entity.cardGrid.deleteStylingNamed', { name: item.name })
      : t('entity.cardGrid.deleteMainImage', { label: mainImageLabel })
  const uploadInput = lookActive ? lookInputRef : setView === 'top' ? topViewInputRef : fileInputRef
  const canUpload = setView === 'main' || setViewFacet?.onUpload !== undefined
  const canDelete = hasImage && (lookActive ? onDeleteLook !== undefined
    : setView === 'main' ? onDeleteImage !== undefined : setViewFacet?.onDelete !== undefined)
  const canOpenAdvanced = inpaint !== undefined && item.gen !== undefined
  const inpaintAction = compactActions ? imageEdit.menuAction(activeSlot) : undefined
  const mainHoverActionButtons = (() => {
    if (compactActions || item.imageUrl === undefined) return undefined
    const canReRoll = mainGen !== undefined && mainGen.disabledHint === undefined
    const inpaintButton = renderInpaint('main')
    if (!inpaintButton && onDeleteImage === undefined && !canReRoll) return undefined
    return (
      <>
        {inpaintButton}
        {canReRoll && (
          <ImageOverlayButton
            label={t('entity.cardGrid.rerollMainImage', { label: mainImageLabel })}
            data-testid={`regen-image-${item.id}`}
            {...imageActionState}
            onClick={() => mainGen!.onGenerate()}
          >
            <RefreshCw />
          </ImageOverlayButton>
        )}
        {onDeleteImage !== undefined && (
          <ImageOverlayButton
            tone="destructive"
            label={t('entity.cardGrid.deleteMainImage', { label: mainImageLabel })}
            data-testid={`delete-image-${item.id}`}
            {...imageActionState}
            onClick={() => onDeleteImage(item)}
          >
            <Trash2 />
          </ImageOverlayButton>
        )}
      </>
    )
  })()
  const mainHoverActions = mainHoverActionButtons !== undefined ? (
    <div className="image-card-actions nodrag absolute right-2 bottom-2 z-10 flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
      {mainHoverActionButtons}
    </div>
  ) : undefined
  // Laper 式双色渐变:角色色 → 加深 68%,底部足够深,白字无需黑纱。
  const gradientColor = item.placeholderColor ?? '#64748b'
  const gradient = `linear-gradient(${gradientColor} 0%, color-mix(in srgb, ${gradientColor} 68%, black) 100%)`
  const PlaceholderIcon = item.placeholderIcon ?? ImageSquare

  const historySlot = lookActive
    ? 'character_three_view'
    : item.imageHistory?.prop ? 'prop'
      : item.imageHistory?.set_scout ? 'set_scout' : 'character_avatar'
  const showNameOnImage = overlayImageDetails || item.placeholderVariant !== 'icon'
  const imageClassName = cn('absolute inset-0', overlayImageDetails && 'entity-image-edge-shade')
  const renderMediaOverlay = (hasActiveImage: boolean) => (
    <>
      <ImageGenerationOverlay
        busy={busy}
        status={mediaStatus}
        statusTestId="media-job-status"
      />
      {showNameOnImage && (
        <>
          {/* 上传的照片明暗不可控,底部轻压暗保证白字可读;渐变占位本身够深 */}
          {hasActiveImage && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/45 to-transparent" />
          )}
          {/* 纯文本,不拦截指针:hover/点击留给图片与浮层按钮 */}
          <div className={cn(
            'pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-0.5 p-3.5',
            hasActiveImage || item.placeholderVariant !== 'icon' ? 'text-white' : 'text-foreground',
            overlayImageDetails && hasActiveImage && !compactActions &&
              'group-hover/image-actions:opacity-0 motion-safe:transition-opacity motion-safe:duration-150 motion-safe:ease-out',
          )}>
            <span className="truncate text-base font-semibold">{item.name}</span>
            {item.meta !== undefined && item.placeholderVariant !== 'icon' && !lookActive && (
              <span className="truncate text-xs text-white/80">{item.meta}</span>
            )}
          </div>
        </>
      )}
    </>
  )

  return (
    <div
      className={cn(
        'flex flex-col',
        // 有 tab 时:外壳统一承担圆角/描边/阴影,内部无任何分割线
        hasCardTabs &&
          'overflow-hidden rounded-3xl bg-card text-sm text-card-foreground shadow-sm ring-1 ring-foreground/10 transition-shadow hover:shadow-md',
      )}
      data-testid={`entity-card-${item.id}`}
    >
      {/* 卡片 tab 撑满卡宽，选中项与卡身无缝。未选中项的描边拆三件:
          before 画分隔线+底边直线段(距外角 12px 处收笔,避免横线穿出圆角),
          after 在外下角画向下弯的肘形弧接续。
          弧线下方/底边线以下必须是卡身色,否则按钮的 bg-muted/40 会从透明
          伪元素透出(中间角)或显式铺满(after)形成漏色;故按钮叠一层径向渐变
          把角盒内弧线外侧补成 var(--card),after 底色也用 card。
          外下角的灰色底块垫在 after 白色内弧之下,避免圆角外侧透出卡身白色。 */}
      {hasCardTabs && (
        <div role="tablist" aria-label={t('entity.cardGrid.cardTabs', { name: item.name })} className="nodrag flex">
          {cardTabs.map(([value, label]) => (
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
          hasCardTabs
            ? 'rounded-none shadow-none ring-0'
            : 'rounded-3xl shadow-sm transition-shadow hover:shadow-md',
          stageActive && 'flex-1',
        )}
      >
        <div className="p-2">
          <div
            data-busy={busy}
            className={cn(
              'dl-entity-card-media relative w-full rounded-2xl',
              'data-[busy=true]:[&_.image-hover-action]:invisible data-[busy=true]:[&_.image-card-actions]:invisible',
              showSetViews ? 'aspect-video' : 'aspect-square',
            )}
          >
            {stageActive ? item.stage : !lookActive && showSetViews ? (
              <EntityMultiViewImage
                entityId={item.id}
                name={item.name}
                mainImageUrl={item.imageUrl}
                imageClassName={imageClassName}
                renderOverlay={renderMediaOverlay}
                topView={item.topView}
                view={setView}
                selectView={selectSetView}
                {...(previewEdit && { previewEdit })}
                history={item.imageHistory}
              />
            ) : (
              <EntityImageHistory history={item.imageHistory?.[historySlot]} slot={historySlot} alt={lookActive ? lookImageAlt : item.name}>
                {lookActive ? (
                  lookImageUrl !== undefined ? (
                    <ImageArea
                      imageUrl={lookImageUrl}
                      alt={lookImageAlt}
                      className={imageClassName}
                      {...(item.previewImages !== undefined
                        ? { previewImages: item.previewImages }
                        : {})}
                      {...(previewEdit && { previewEdit: { ...previewEdit, activeRole: 'three_view' } })}
                      {...(item.collectionTitle !== undefined ? { collectionTitle: item.collectionTitle } : {})}
                    />
                  ) : (
                    <div
                      data-placeholder-variant="gradient"
                      className="flex h-full w-full flex-col items-center justify-center gap-1.5"
                      style={{ background: gradient }}
                    >
                      <Shirt className="size-10 text-white/50" />
                      <span className="text-xs text-white/70">
                        {t('entity.cardGrid.noStylingImage')}
                      </span>
                    </div>
                  )
                ) : item.imageUrl !== undefined ? (
                  <ImageArea
                    imageUrl={item.imageUrl}
                    alt={item.name}
                    className={imageClassName}
                    {...(item.previewImages !== undefined
                      ? { previewImages: item.previewImages }
                      : {})}
                    {...(previewEdit && { previewEdit: { ...previewEdit, activeRole: inpaint?.kind === 'character' ? 'frontal' : 'main' } })}
                    {...(item.collectionTitle !== undefined ? { collectionTitle: item.collectionTitle } : {})}
                    {...(mainHoverActions !== undefined ? { actions: mainHoverActions } : {})}
                  />
                ) : item.placeholderVariant === 'icon' ? (
                  <div
                    data-placeholder-variant="icon"
                    className="grid h-full w-full place-items-center"
                  >
                    <PlaceholderIcon aria-hidden="true" weight="duotone" className="size-12 text-muted-foreground/70" />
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
                {renderMediaOverlay(hasImage)}
              </EntityImageHistory>
            )}
          </div>
        </div>
        <CardContent className="flex flex-1 flex-col gap-2 pt-1">
          {!stageActive && externalFailure && failedGen && (
            <div className="flex items-center justify-between gap-2" role="status">
              <p
                className="min-w-0 truncate text-xs text-destructive"
                title={externalFailure.error?.message}
              >
                {statusSlot ? `${t(statusSlot)} · ` : ''}{externalFailure.error?.message ?? t('entity.cardGrid.genFailedTitle')}
              </p>
              <Button size="xs" variant="ghost" onClick={() => {
                if (!retryAdvanced(externalFailure)) (failedGen.onRetry ?? failedGen.onGenerate)()
              }}>
                {t('common.retry')}
              </Button>
            </div>
          )}
          {(stageActive || !showNameOnImage) && (
            <div className="truncate text-sm font-semibold">{item.name}</div>
          )}
          {stageActive ? null : lookActive ? (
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
        {stageActive && reference && (
          <CardFooter className="nodrag">
            <Button variant="outline" size="xs" className="w-full" onClick={() => openAgentPanel(reference)}>
              <ChatCircleDots data-icon="inline-start" />
              {t('stage.editor.referenceInChat')}
            </Button>
          </CardFooter>
        )}
        {!stageActive && <CardFooter
          className={cn('nodrag items-start gap-2', !compactActions && 'min-h-20')}
        >
          {compactActions ? (
            <div className="flex w-full gap-2">
              {!lookActive && (
                <Button variant="outline" size="xs" className="min-w-0 flex-1" onClick={() => onEdit(item)}>
                  {t('common.edit')}
                </Button>
              )}
              {!item.hideGen && <GenButton
                gen={activeGen}
                label={setCard && setView === 'top'
                  ? t(hasImage ? 'entity.multiView.ariaRegenView' : 'entity.multiView.ariaGenerateView', { label: setImageLabel })
                  : t('entity.cardGrid.generateAction')}
                actionLabel={setCard ? t(hasImage ? 'entity.multiView.ariaRegenView' : 'entity.multiView.ariaGenerateView', { label: setImageLabel }) : undefined}
                className="min-w-0 flex-1"
                testId={`${lookActive ? 'gen-look' : setView === 'main' ? 'gen-image' : `gen-${setView}-view`}-${item.id}`}
                busyTitle={genBusyTitle}
              />}
              {(reference || canOpenAdvanced || canUpload || inpaintAction || canDelete) && <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button ref={advancedButton} variant="outline" size="xs" className="w-7 px-0" aria-label={t('entity.listTable.actions')} />}
                >
                  <DotsThree weight="bold" className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-max" data-dl-mention-aux="">
                  {reference && (
                    <DropdownMenuItem onClick={() => openAgentPanel(reference)}>
                      <ChatCircleDots />
                      {t('stage.editor.referenceInChat')}
                    </DropdownMenuItem>
                  )}
                  {canOpenAdvanced && (
                    <DropdownMenuItem disabled={busy} onClick={() => setAdvanced({ slot: activeSlot })}>
                      <SlidersHorizontal />
                      {t('entity.cardGrid.advancedImage')}
                    </DropdownMenuItem>
                  )}
                  {canUpload && (
                    <DropdownMenuItem
                      aria-label={uploadLabel}
                      disabled={busy}
                      title={genRunning ? t('entity.cardGrid.genRunningUploadBlocked') : busyTitle}
                      onClick={() => uploadInput.current?.click()}
                    >
                      {uploading ? <Loader2 className="animate-spin" /> : <ImageUp />}
                      {uploading ? t('entity.cardGrid.uploading') : t('entity.cardGrid.upload')}
                    </DropdownMenuItem>
                  )}
                  {inpaintAction && (
                    <DropdownMenuItem disabled={inpaintAction.disabled} title={inpaintAction.title} onClick={inpaintAction.onClick}>
                      <PaintBrush />
                      {t('production.nodes.inpaint')}
                    </DropdownMenuItem>
                  )}
                  {canDelete && (
                    <DropdownMenuItem
                      aria-label={deleteLabel}
                      variant="destructive"
                      disabled={busy}
                      onClick={() => setDeleteTarget(activeSlot)}
                    >
                      <Trash2 />
                      {t('common.delete')}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>}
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
                <div className="flex gap-2">
                  <GenButton
                    gen={item.gen}
                    label={t('entity.cardGrid.generateImage')}
                    className="min-w-0 flex-1"
                    testId={`gen-image-${item.id}`}
                    busyTitle={genBusyTitle}
                  />
                  {advancedAction}
                </div>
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
        </CardFooter>}
      </Card>
      {/* 生图失败弹窗跟随当前 tab 的生成链(形象/定妆照/堪景图)。 */}
      <AlertDialog open={deleteTarget !== undefined} onOpenChange={(open) => { if (!open) setDeleteTarget(undefined) }}>
        <AlertDialogContent data-dl-mention-aux="" finalFocus={() => advancedButton.current ?? false}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('entity.cardGrid.confirmDeleteImage')}</AlertDialogTitle>
            <AlertDialogDescription>
              {setCard && deleteTarget === 'main' && item.topView?.imageUrl
                ? t('entity.cardGrid.deleteScoutTitle')
                : t('entity.cardGrid.confirmDeleteImageDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={() => {
              if (deleteTarget === 'three_view') onDeleteLook?.(item)
              else if (deleteTarget === 'main') onDeleteImage?.(item)
              else if (deleteTarget === 'top') item.topView?.onDelete?.()
              setDeleteTarget(undefined)
            }}>
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {inpaintDialog}
      {advanced && inpaint && (
        <EntityImageAdvancedDialog
          entityId={item.id}
          name={item.name}
          config={inpaint}
          initialSlot={advanced.slot}
          trigger={advancedButton.current}
          {...(advanced.retryJob ? { retryJob: advanced.retryJob } : {})}
          busy={busy}
          resolveEditor={imageEdit.resolveEditor}
          onClose={() => setAdvanced(undefined)}
        />
      )}
      {activeGen !== undefined && !activeGen.state.externalFailure && (
        <GenError gen={activeGen} testId={`entity-card-gen-error-${item.id}`} retryAdvanced={retryAdvanced} />
      )}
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
  inpaint,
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
          overlayImageDetails
          {...(inpaint !== undefined ? { inpaint } : {})}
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
