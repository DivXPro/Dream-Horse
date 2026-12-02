import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { BookmarkSimple, CaretLeft as ChevronLeft, CaretRight as ChevronRight, DownloadSimple as Download, ArrowsOut as Expand, ImageBroken as ImageOff, PencilSimple, X } from '@phosphor-icons/react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { buttonVariants } from '@/components/ui/button'
import { Dialog, DialogPortal } from '@/components/ui/dialog'
import { IconTooltipButton, IconTooltipLink, ImageOverlayButton } from '@/components/ui/icon-tooltip'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'
import type { ImageReferenceTarget } from '../imagegen/reference-catalog.js'
import { dramaImageSource, type MediaRole } from '../media-library/api.js'
import { CollectMediaDialog, type MediaCollection } from '../media-library/CollectMediaDialog.js'
import { ImageInpaintCanvas } from '../production/ImageInpaintCanvas.js'
import { ImageGenerationOverlay } from './ImageGenerationOverlay.js'
import { useImageEditReferences } from './ImageEditReferences.js'
import { ImageInpaintControls, useImageInpaint, type ImageInpaintSubmission } from './ImageInpaintControls.js'

export type ImagePreviewItem = { url: string; alt: string; role?: MediaRole }
type SubmitPreviewEdit = (input: ImageInpaintSubmission & { width: number; height: number; referenceAssetIds?: string[] }) => Promise<void>
export type ImagePreviewEdit = {
  activeRole?: MediaRole
  busy: boolean
  status?: string | undefined
  resolve(image: ImagePreviewItem): SubmitPreviewEdit | undefined
  references?(image: ImagePreviewItem): { target: ImageReferenceTarget; maxReferences: number } | undefined
}

/**
 * 预览浮层里的控件底色。遮罩恒为黑色,所以这里用白色透明层而不是 `background`
 * 主题 token:暗色主题下 `--background` 本身接近纯黑,`bg-background/10` 叠在
 * 黑底上几乎看不见按钮轮廓。`/20` 是静止态,悬停再提一档。
 */
const previewControlClass = 'bg-white/20 text-white hover:bg-white/35 hover:text-white'

/**
 * 预览里的左右切换按钮。圆角只负责视觉:方形的 `after` 覆盖层把整个 48px
 * 按钮都变成命中区——否则圆角外侧的点击会穿过按钮落到背景遮罩上,把预览关掉;
 * 禁用态保留指针事件(`disabled:pointer-events-auto`),否则同理穿透并误关。
 *
 * 垂直居中用 `inset-y-0 my-auto` 而不是 `-translate-y-1/2`:Button 的基础样式
 * 在 `:active` 时会改写 `translate`(下沉 1px),和居中用的 translate 抢同一个
 * 属性,按下的瞬间按钮会整个掉下来半截。居中交给外边距后,`translate` 只剩
 * 这一条按压规则,再归零就没有位移了。
 */
const navButtonClass = (side: 'left' | 'right') =>
  cn(
    'absolute bottom-4 z-10 rounded-full sm:inset-y-0 sm:my-auto',
    previewControlClass,
    'disabled:pointer-events-auto',
    'active:not-aria-[haspopup]:translate-y-0',
    "after:absolute after:-inset-px after:content-['']",
    side === 'left' ? 'left-4' : 'right-4',
  )

export type ImageAreaProps = {
  ref?: React.Ref<{ openPreview(): void }>
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  alt: string
  /** Optional ordered gallery used only by the lightbox. */
  previewImages?: readonly ImagePreviewItem[]
  previewEdit?: ImagePreviewEdit
  /** Identifies a related set, rather than a reel of alternate image versions. */
  collectionTitle?: string
  showPreviewButton?: boolean
  /** Placeholder hint text; falls back to a built-in per-locale default. */
  placeholder?: string
  className?: string
  /** Whole-area click. */
  onClick?(): void
  /** Top-left overlay (e.g. the shot number badge). */
  badge?: React.ReactNode
  /** Bottom-left overlay actions (e.g. an upload button). */
  actions?: React.ReactNode
  /** Observe the decoded dimensions of the card image. */
  onImageLoad?(event: React.SyntheticEvent<HTMLImageElement>): void
}

/**
 * Generic image area: placeholder when empty, cover image when set, optional
 * overlay slots for a badge and action buttons. With an image present, a
 * hover-only preview icon button opens the image in a full-screen lightbox
 * that FLIP-animates out of the card image's on-screen rect (the backdrop,
 * the 关闭 button, or Escape closes; the preview never counts as an area
 * click). Download and close buttons sit beside the previewed image, with
 * gallery arrows on either side. The lightbox portals to document.body so it
 * escapes the canvas's transformed plane. Used by the shot cards today; built
 * for any image+placeholder UI.
 */
export function ImageArea({
  ref,
  imageUrl,
  alt,
  placeholder,
  className,
  onClick,
  badge,
  actions,
  onImageLoad,
  previewImages,
  previewEdit,
  collectionTitle,
  showPreviewButton = true,
}: ImageAreaProps) {
  const { t } = useTranslation()
  const placeholderText = placeholder ?? t('media.imageArea.placeholder')
  const gallery: readonly ImagePreviewItem[] = previewImages?.length
    ? previewImages
    : [{ url: imageUrl ?? '', alt }]
  const [selection, setSelection] = useState<ImagePreviewItem | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewPopup, setPreviewPopup] = useState<HTMLDivElement | null>(null)
  const [closing, setClosing] = useState(false)
  const [collection, setCollection] = useState<MediaCollection | null>(null)
  const [editTarget, setEditTarget] = useState<{ image: ImagePreviewItem; submit: SubmitPreviewEdit } | null>(null)
  const [discard, setDiscard] = useState<'preview' | 'close' | null>(null)
  const editing = editTarget !== null
  const editor = useImageInpaint(editing)
  const editorId = useId()
  const previewBusy = previewEdit?.busy === true
  const editReferences = editTarget ? previewEdit?.references?.(editTarget.image) : undefined
  const references = useImageEditReferences(editReferences?.target ?? null, editReferences?.maxReferences ?? 1, editor.submitting || previewBusy || closing)
  const actionsLocked = editing || previewBusy || editor.submitting
  const imageRef = useRef<HTMLImageElement>(null)
  const overlayImgRef = useRef<HTMLDivElement>(null)
  const previewImageRef = useRef<HTMLImageElement>(null)
  const railRef = useRef<HTMLDivElement>(null)
  const modeRects = useRef<{ element: HTMLElement; rect: DOMRect }[]>([])
  const modeAnimations = useRef<Animation[]>([])
  const originRectRef = useRef<DOMRect | null>(null)
  const previewTrigger = useRef<HTMLElement | null>(null)
  const restorePreviewFocus = useRef(false)
  const galleryRef = useRef(gallery)
  galleryRef.current = gallery
  const cardUrlRef = useRef(imageUrl)
  cardUrlRef.current = imageUrl

  // Entity galleries keep the same slot when its image is replaced.
  const resolveGalleryIndex = (items: readonly ImagePreviewItem[], selectedImage: ImagePreviewItem | null) => {
    if (selectedImage) {
      if (previewEdit && selectedImage.role) {
        const slot = items.findIndex((item) => item.role === selectedImage.role)
        if (slot >= 0) return slot
      }
      const selected = items.findIndex((item) => item.url === selectedImage.url)
      if (selected >= 0) return selected
    }
    const cardUrl = cardUrlRef.current
    if (cardUrl) {
      const card = items.findIndex((item) => item.url === cardUrl)
      if (card >= 0) return card
    }
    return 0
  }

  const previewIndex = resolveGalleryIndex(gallery, selection)
  const currentPreview = editTarget?.image ?? gallery[previewIndex] ?? gallery[0]!
  const submitPreviewEdit = previewOpen ? previewEdit?.resolve(currentPreview) : undefined
  const source = previewOpen ? dramaImageSource(currentPreview.url) : null
  const openCollection = () => {
    if (!source) return
    const members = new Map<string, { assetId: string; role?: MediaRole }>()
    if (collectionTitle) {
      for (const item of gallery) {
        const member = dramaImageSource(item.url)
        if (member?.dramaId === source.dramaId && !members.has(member.assetId)) {
          members.set(member.assetId, { assetId: member.assetId, ...(item.role ? { role: item.role } : {}) })
        }
      }
    }
    setCollection({
      dramaId: source.dramaId,
      current: {
        assetId: source.assetId,
        title: currentPreview.alt.trim() || alt.trim() || t('media.library.untitled'),
        ...(currentPreview.role ? { role: currentPreview.role } : {}),
      },
      ...(collectionTitle && members.size > 1
        ? { set: { title: collectionTitle, members: Array.from(members.values()) } }
        : {}),
    })
  }
  const hasGallery = gallery.length > 1

  const openPreview = (trigger?: HTMLElement) => {
    if (!imageUrl || previewOpen) return
    const selected = gallery.find((item) => item.url === imageUrl && item.role === previewEdit?.activeRole)
      ?? gallery.find((item) => item.url === imageUrl)
    setSelection(selected ?? { url: imageUrl, alt })
    originRectRef.current = imageRef.current?.getBoundingClientRect() ?? null
    previewTrigger.current = trigger ?? null
    restorePreviewFocus.current = false
    setPreviewOpen(true)
  }
  useImperativeHandle(ref, () => ({ openPreview }))

  const canGoPrevious = previewIndex > 0
  const canGoNext = previewIndex < gallery.length - 1
  // Navigation reads the latest gallery through refs inside the functional
  // update, so key/button handlers never act on a stale list or boundary.
  const goPrevious = () => {
    setSelection((selected) => {
      const items = galleryRef.current
      const index = resolveGalleryIndex(items, selected)
      return index > 0 ? items[index - 1]! : selected
    })
  }
  const goNext = () => {
    setSelection((selected) => {
      const items = galleryRef.current
      const index = resolveGalleryIndex(items, selected)
      return index < items.length - 1 ? items[index + 1]! : selected
    })
  }

  // Close is a transition, not an unmount: recapture the card image's rect
  // (the canvas may have panned since open) and let the effect below play it.
  const closePreview = (restoreFocus: boolean) => {
    if (closing) return
    restorePreviewFocus.current = restoreFocus
    modeAnimations.current.forEach((animation) => animation.cancel())
    const fresh = imageRef.current?.getBoundingClientRect()
    if (fresh && fresh.width && fresh.height) originRectRef.current = fresh
    setClosing(true)
  }

  const changeMode = (target: typeof editTarget) => {
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      modeRects.current = [overlayImgRef.current, railRef.current].flatMap((element) =>
        element ? [{ element, rect: element.getBoundingClientRect() }] : [],
      )
    }
    modeAnimations.current.forEach((animation) => animation.cancel())
    setEditTarget(target)
  }

  const requestExit = (action: 'preview' | 'close', restoreFocus = false) => {
    if (closing || discard) return
    if (editing && !editor.submitting && !previewBusy && (editor.hasMask || editor.prompt.trim() || references.hasReferences)) {
      setDiscard(action)
    } else if (action === 'close') {
      closePreview(restoreFocus)
    } else {
      changeMode(null)
    }
  }

  const applyEdit = async (input: ImageInpaintSubmission) => {
    if (!editTarget) return
    const image = previewImageRef.current
    const width = image?.naturalWidth || 0
    const height = image?.naturalHeight || 0
    const referenceAssetIds = references.hasReferences ? await references.prepare() : undefined
    changeMode(null)
    await editTarget.submit({ ...input, width, height, ...(referenceAssetIds ? { referenceAssetIds } : {}) })
  }

  useLayoutEffect(() => {
    const positions = modeRects.current
    modeRects.current = []
    modeAnimations.current = positions.flatMap(({ element, rect: from }) => {
      const to = element.getBoundingClientRect()
      if (!element.animate || !to.width || !to.height || !from.width || !from.height) return []
      return [element.animate([
        { transformOrigin: 'top left', transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width}, ${from.height / to.height})` },
        { transformOrigin: 'top left', transform: 'none' },
      ], {
        duration: editing ? 240 : 180,
        easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
      })]
    })
  }, [editing])

  useEffect(() => {
    if (!previewOpen || collection || discard || closing || actionsLocked) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') goPrevious()
      if (event.key === 'ArrowRight') goNext()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  // FLIP: on open, pin the lightbox image back onto the card image's rect,
  // then release it to its centered layout with a transform transition. The
  // image starts hidden until the start transform is on — the overlay <img>
  // lays out at 0×0 until its resource decodes, so we wait frames for a
  // measurable rect instead of flashing the full-size image first.
  useLayoutEffect(() => {
    if (!previewOpen || !previewPopup) return
    const el = overlayImgRef.current ?? previewImageRef.current
    const origin = originRectRef.current
    if (!el || !origin || !origin.width || !origin.height) return

    el.style.visibility = 'hidden'
    let frame = 0
    let attempts = 0
    const start = () => {
      const target = el.getBoundingClientRect()
      if ((!target.width || !target.height) && attempts++ < 30) {
        frame = requestAnimationFrame(start)
        return
      }
      if (!target.width || !target.height) {
        el.style.visibility = ''
        return
      }
      const dx = origin.x + origin.width / 2 - (target.x + target.width / 2)
      const dy = origin.y + origin.height / 2 - (target.y + target.height / 2)
      const sx = origin.width / target.width
      const sy = origin.height / target.height
      el.style.transition = 'none'
      el.style.transformOrigin = 'center'
      el.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`
      el.style.visibility = ''
      frame = requestAnimationFrame(() => {
        el.style.transition = 'transform 260ms cubic-bezier(0.32, 0.72, 0, 1)'
        el.style.transform = ''
      })
    }
    start()
    return () => cancelAnimationFrame(frame)
  }, [previewOpen, previewPopup])

  // Exit FLIP + fade: send the image back to the card rect, fade the
  // backdrop (style opacity on the overlay below), unmount after playing.
  useEffect(() => {
    if (!closing) return
    const el = overlayImgRef.current ?? previewImageRef.current
    const origin = originRectRef.current
    if (el && origin && origin.width && origin.height) {
      const target = el.getBoundingClientRect()
      if (target.width && target.height) {
        const dx = origin.x + origin.width / 2 - (target.x + target.width / 2)
        const dy = origin.y + origin.height / 2 - (target.y + target.height / 2)
        const sx = origin.width / target.width
        const sy = origin.height / target.height
        el.style.transition = 'transform 200ms cubic-bezier(0.4, 0, 1, 1)'
        el.style.transformOrigin = 'center'
        el.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`
      }
    }
    const timer = window.setTimeout(() => {
      setPreviewOpen(false)
      setClosing(false)
      setEditTarget(null)
    }, 210)
    return () => clearTimeout(timer)
  }, [closing])

  const previewImage = (
    <img
      ref={previewImageRef}
      src={currentPreview.url}
      alt={currentPreview.alt}
      className={cn(
        'pointer-events-auto max-h-[calc(100dvh-2rem)] max-w-[calc(100dvw-5.75rem)] rounded-md object-contain sm:max-h-[calc(100dvh-4rem)] sm:max-w-[calc(100dvw-8rem)]',
        hasGallery && 'max-h-[calc(100dvh-6rem)] sm:max-w-[calc(100dvw-12.75rem)]',
        editing && 'max-h-[calc(100dvh-10rem)] sm:max-h-[calc(100dvh-13rem)]',
        editing && hasGallery && 'max-h-[calc(100dvh-14rem)]',
      )}
      draggable={previewEdit ? false : undefined}
    />
  )

  return (
    <div
      data-testid="image-area"
      tabIndex={imageUrl && showPreviewButton ? -1 : undefined}
      className={cn('group group/image-actions relative flex items-center justify-center bg-muted', className)}
      onClick={onClick}
    >
      {badge}
      {imageUrl ? (
        <img
          ref={imageRef}
          src={imageUrl}
          alt={alt}
          draggable={false}
          className="h-full w-full select-none object-cover"
          onDoubleClickCapture={(event) => {
            event.stopPropagation()
            openPreview()
          }}
          onLoad={onImageLoad}
          onDragStart={(event) => event.preventDefault()}
        />
      ) : (
        <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground/40">
          <ImageOff className="size-5" />
          {placeholderText}
        </span>
      )}
      {actions}
      {imageUrl && showPreviewButton && (
        <ImageOverlayButton
          data-image-preview=""
          label={t('media.imageArea.preview')}
          className="nodrag image-hover-action absolute right-2 top-2"
          onClick={(event) => {
            event.stopPropagation()
            openPreview(event.currentTarget)
          }}
        >
          <Expand />
        </ImageOverlayButton>
      )}

      {previewOpen && imageUrl && (
        <Dialog
          open
          onOpenChange={(open, details) => {
            if (open) return
            details.cancel()
            if (details.reason === 'escape-key' && !collection && !discard && !references.isOpen) requestExit('close', true)
          }}
        >
          <DialogPortal>
          <DialogPrimitive.Popup
            ref={setPreviewPopup}
            aria-modal="true"
            aria-label={editing ? t('production.nodes.editImage') : t('media.imageArea.previewDialog', { alt: currentPreview.alt })}
            data-testid="image-preview-overlay"
            finalFocus={() => restorePreviewFocus.current ? previewTrigger.current : false}
            className={cn(
              'fixed inset-0 z-50 flex items-center justify-center p-4 outline-none transition-opacity duration-200 sm:p-8',
              hasGallery && 'pb-20',
              editing && 'pb-36 sm:pb-44',
              editing && hasGallery && 'pb-52',
              !closing && 'animate-in fade-in',
            )}
            style={{ opacity: closing ? 0 : undefined }}
            onClick={(event) => event.stopPropagation()}
            onKeyDownCapture={(event) => {
              if (event.key !== 'Escape' || event.nativeEvent.isComposing || collection || discard || references.isOpen) return
              event.preventDefault()
              event.stopPropagation()
              requestExit('close', true)
            }}
          >
            {/* 关闭只由这一层遮罩负责:图片、工具条和左右切换都渲染在它之上,
                所以落点即使不在按钮的可见圆内也只会命中按钮,不会误关预览。 */}
            <div
              aria-hidden="true"
              data-testid="image-preview-backdrop"
              className="absolute inset-0 bg-black/80"
              onClick={() => requestExit('close')}
            />
            {/* 布局留白由遮罩接收点击，只有图片和按钮接收自己的点击。 */}
            <div className="pointer-events-none relative z-10 flex max-h-full max-w-full items-start gap-3">
              {previewEdit ? (
                <div ref={overlayImgRef} className="pointer-events-auto relative min-w-0 origin-top-left rounded-md">
                  {previewImage}
                  {editing && (
                    <ImageInpaintCanvas
                      ref={editor.canvasRef}
                      imageUrl={currentPreview.url}
                      brushPercent={editor.brushPercent}
                      disabled={editor.submitting || previewBusy || closing}
                      onMaskChange={editor.setHasMask}
                      className="rounded-md"
                    />
                  )}
                  <ImageGenerationOverlay busy={previewBusy} status={previewBusy ? previewEdit.status : undefined} />
                </div>
              ) : previewImage}
              <div ref={railRef} className="flex shrink-0 origin-top-left flex-col gap-2">
                {(editing || submitPreviewEdit) && (
                  <IconTooltipButton
                    size="icon-xl"
                    side="left"
                    label={editing ? t('media.imageArea.returnToPreview') : t('production.nodes.editImage')}
                    disabled={previewBusy || editor.submitting || closing}
                    className={cn(previewControlClass, 'pointer-events-auto disabled:pointer-events-auto')}
                    onClick={() => {
                      if (editing) requestExit('preview')
                      else if (submitPreviewEdit) changeMode({ image: currentPreview, submit: submitPreviewEdit })
                    }}
                  >
                    {editing ? <ChevronLeft /> : <PencilSimple />}
                  </IconTooltipButton>
                )}
                {source && (
                  <IconTooltipButton
                    size="icon-xl"
                    label={t('media.library.collect')}
                    className={cn(previewControlClass, 'pointer-events-auto disabled:pointer-events-auto')}
                    disabled={actionsLocked}
                    onClick={openCollection}
                  >
                    <BookmarkSimple />
                  </IconTooltipButton>
                )}
                <IconTooltipLink
                  label={t('media.imageArea.download')}
                  className={cn(
                    buttonVariants({ variant: 'ghost', size: 'icon-xl' }),
                    previewControlClass,
                    'pointer-events-auto aria-disabled:opacity-50',
                  )}
                  href={currentPreview.url}
                  download
                  aria-disabled={actionsLocked || undefined}
                  tabIndex={actionsLocked ? -1 : undefined}
                  onClick={actionsLocked ? (event) => event.preventDefault() : undefined}
                >
                  <Download />
                </IconTooltipLink>
                <IconTooltipButton
                  size="icon-xl"
                  label={t('media.imageArea.close')}
                  className={cn(previewControlClass, 'pointer-events-auto')}
                  onClick={(event) => requestExit('close', event.detail === 0)}
                >
                  <X />
                </IconTooltipButton>
              </div>
            </div>
            {hasGallery && (
              <>
                <IconTooltipButton
                  size="icon-xl"
                  label={t('media.imageArea.previous')}
                  disabled={!canGoPrevious || actionsLocked}
                  className={navButtonClass('left')}
                  onClick={(event) => {
                    event.stopPropagation()
                    goPrevious()
                  }}
                >
                  <ChevronLeft />
                </IconTooltipButton>
                <IconTooltipButton
                  size="icon-xl"
                  label={t('media.imageArea.next')}
                  disabled={!canGoNext || actionsLocked}
                  className={navButtonClass('right')}
                  onClick={(event) => {
                    event.stopPropagation()
                    goNext()
                  }}
                >
                  <ChevronRight />
                </IconTooltipButton>
              </>
            )}
            {editing && (
              <ImageInpaintControls
                id={editorId}
                editor={editor}
                disabled={editor.submitting || previewBusy || closing}
                onApply={applyEdit}
                onCancel={() => requestExit('preview')}
                leadingAction={references.action}
                attachments={references.attachments}
                className={cn(
                  'dark absolute inset-x-4 bottom-4 z-20 mx-auto mt-0 max-w-xl motion-safe:animate-in motion-safe:slide-in-from-bottom-1.5 motion-safe:fade-in motion-safe:duration-180 sm:bottom-8 sm:-translate-x-[1.875rem]',
                  hasGallery && 'bottom-20',
                )}
                preview
              />
            )}
            {collection && <CollectMediaDialog collection={collection} onClose={() => setCollection(null)} />}
            <AlertDialog open={discard !== null} onOpenChange={(open) => { if (!open) setDiscard(null) }}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t('media.imageArea.discardEdit')}</AlertDialogTitle>
                  <AlertDialogDescription>{t('media.imageArea.discardEditDetail')}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                  <AlertDialogAction onClick={(event) => {
                    setDiscard(null)
                    if (discard === 'close') closePreview(event.detail === 0)
                    else changeMode(null)
                  }}>
                    {t('media.imageArea.discardEdit')}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </DialogPrimitive.Popup>
          </DialogPortal>
        </Dialog>
      )}
    </div>
  )
}
