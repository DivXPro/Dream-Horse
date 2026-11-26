import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookmarkSimple, CaretLeft as ChevronLeft, CaretRight as ChevronRight, DownloadSimple as Download, ArrowsOut as Expand, ImageBroken as ImageOff, X } from '@phosphor-icons/react'
import { buttonVariants } from '@/components/ui/button'
import { IconTooltipButton, IconTooltipLink, ImageOverlayButton } from '@/components/ui/icon-tooltip'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'
import { dramaImageSource, type MediaRole } from '../media-library/api.js'
import { CollectMediaDialog, type MediaCollection } from '../media-library/CollectMediaDialog.js'

export type ImagePreviewItem = { url: string; alt: string; role?: MediaRole }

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
  collectionTitle,
  showPreviewButton = true,
}: ImageAreaProps) {
  const { t } = useTranslation()
  const placeholderText = placeholder ?? t('media.imageArea.placeholder')
  const gallery: readonly ImagePreviewItem[] = previewImages?.length
    ? previewImages
    : [{ url: imageUrl ?? '', alt }]
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const [collection, setCollection] = useState<MediaCollection | null>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const overlayImgRef = useRef<HTMLImageElement>(null)
  const originRectRef = useRef<DOMRect | null>(null)
  const galleryRef = useRef(gallery)
  galleryRef.current = gallery
  const cardUrlRef = useRef(imageUrl)
  cardUrlRef.current = imageUrl

  // Resolve the displayed index from the selected url so a gallery update
  // keeps the same image on screen; a removed selection falls back to the
  // card image, then to the first item.
  const resolveGalleryIndex = (items: readonly ImagePreviewItem[], url: string | null) => {
    if (url) {
      const selected = items.findIndex((item) => item.url === url)
      if (selected >= 0) return selected
    }
    const cardUrl = cardUrlRef.current
    if (cardUrl) {
      const card = items.findIndex((item) => item.url === cardUrl)
      if (card >= 0) return card
    }
    return 0
  }

  const previewIndex = resolveGalleryIndex(gallery, previewUrl)
  const currentPreview = gallery[previewIndex] ?? gallery[0]!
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

  const openPreview = () => {
    if (!imageUrl || closing) return
    setPreviewUrl(imageUrl)
    originRectRef.current = imageRef.current?.getBoundingClientRect() ?? null
    setPreviewOpen(true)
  }
  useImperativeHandle(ref, () => ({ openPreview }))

  const canGoPrevious = previewIndex > 0
  const canGoNext = previewIndex < gallery.length - 1
  // Navigation reads the latest gallery through refs inside the functional
  // update, so key/button handlers never act on a stale list or boundary.
  const goPrevious = () => {
    setPreviewUrl((url) => {
      const items = galleryRef.current
      const index = resolveGalleryIndex(items, url)
      return index > 0 ? items[index - 1]!.url : url
    })
  }
  const goNext = () => {
    setPreviewUrl((url) => {
      const items = galleryRef.current
      const index = resolveGalleryIndex(items, url)
      return index < items.length - 1 ? items[index + 1]!.url : url
    })
  }

  // Close is a transition, not an unmount: recapture the card image's rect
  // (the canvas may have panned since open) and let the effect below play it.
  const requestClose = () => {
    if (closing) return
    const fresh = imageRef.current?.getBoundingClientRect()
    if (fresh && fresh.width && fresh.height) originRectRef.current = fresh
    setClosing(true)
  }

  // Escape closes the lightbox.
  useEffect(() => {
    if (!previewOpen || collection) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose()
      if (event.key === 'ArrowLeft') goPrevious()
      if (event.key === 'ArrowRight') goNext()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [previewOpen, closing, collection])

  // FLIP: on open, pin the lightbox image back onto the card image's rect,
  // then release it to its centered layout with a transform transition. The
  // image starts hidden until the start transform is on — the overlay <img>
  // lays out at 0×0 until its resource decodes, so we wait frames for a
  // measurable rect instead of flashing the full-size image first.
  useLayoutEffect(() => {
    if (!previewOpen) return
    const el = overlayImgRef.current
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
  }, [previewOpen])

  // Exit FLIP + fade: send the image back to the card rect, fade the
  // backdrop (style opacity on the overlay below), unmount after playing.
  useEffect(() => {
    if (!closing) return
    const el = overlayImgRef.current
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
    }, 210)
    return () => clearTimeout(timer)
  }, [closing])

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
            openPreview()
          }}
        >
          <Expand />
        </ImageOverlayButton>
      )}

      {previewOpen &&
        imageUrl &&
        createPortal(
          // 预览是独立浮层:portal 只切断了 DOM,React 事件仍沿组件树冒泡,
          // 点击遮罩/按钮会顺手触发卡片自己的 onClick(如画布选中镜头)。
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('media.imageArea.previewDialog', { alt: currentPreview.alt })}
            data-testid="image-preview-overlay"
            className={cn(
              'fixed inset-0 z-50 flex items-center justify-center p-4 transition-opacity duration-200 sm:p-8',
              hasGallery && 'pb-20',
              !closing && 'animate-in fade-in',
            )}
            style={{ opacity: closing ? 0 : undefined }}
            onClick={(event) => event.stopPropagation()}
          >
            {/* 关闭只由这一层遮罩负责:图片、工具条和左右切换都渲染在它之上,
                所以落点即使不在按钮的可见圆内也只会命中按钮,不会误关预览。 */}
            <div
              aria-hidden="true"
              data-testid="image-preview-backdrop"
              className="absolute inset-0 bg-black/80"
              onClick={requestClose}
            />
            {/* 布局留白由遮罩接收点击，只有图片和按钮接收自己的点击。 */}
            <div className="pointer-events-none relative z-10 flex max-h-full max-w-full items-start gap-3">
              <img
                ref={overlayImgRef}
                src={currentPreview.url}
                alt={currentPreview.alt}
                className={cn(
                  'pointer-events-auto max-h-[calc(100dvh-2rem)] max-w-[calc(100dvw-5.75rem)] rounded-md object-contain sm:max-h-[calc(100dvh-4rem)] sm:max-w-[calc(100dvw-8rem)]',
                  // 窄屏把翻页放到底部，宽屏在两侧给翻页留出空间。
                  hasGallery && 'max-h-[calc(100dvh-6rem)] sm:max-w-[calc(100dvw-12.75rem)]',
                )}
              />
              <div className="flex shrink-0 flex-col gap-2">
                {source && (
                  <IconTooltipButton
                    size="icon-xl"
                    label={t('media.library.collect')}
                    className={cn(previewControlClass, 'pointer-events-auto')}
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
                    'pointer-events-auto',
                  )}
                  href={currentPreview.url}
                  download
                >
                  <Download />
                </IconTooltipLink>
                <IconTooltipButton
                  size="icon-xl"
                  label={t('media.imageArea.close')}
                  className={cn(previewControlClass, 'pointer-events-auto')}
                  onClick={requestClose}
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
                  disabled={!canGoPrevious}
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
                  disabled={!canGoNext}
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
            {collection && <CollectMediaDialog collection={collection} onClose={() => setCollection(null)} />}
          </div>,
          document.body,
        )}
    </div>
  )
}
