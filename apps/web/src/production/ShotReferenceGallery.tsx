import { useLayoutEffect, useRef, useState } from 'react'
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { DndContext, pointerWithin, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { horizontalListSortingStrategy, SortableContext, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowsOut, CaretLeft, CaretRight, DotsThree, DotsSixVertical, X } from '@phosphor-icons/react'
import { PreviewButton } from '@/components/PreviewControls'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useTranslation } from '@/i18n'
import { cn } from '@/lib/utils'
import { dramaImageSource } from '@/media-library/api'
import { CollectMediaDialog } from '@/media-library/CollectMediaDialog'

function ReferenceThumbnail({ frameId, url, label, active, sortable, onSelect, onMove }: {
  frameId: string
  url: string
  label: string
  active: boolean
  sortable: boolean
  onSelect(): void
  onMove(direction: number): void
}) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: frameId,
    disabled: !sortable,
  })
  return (
    <li
      ref={setNodeRef}
      className={cn('relative min-w-0 flex-[0_0_clamp(2.75rem,15vw,6rem)]', isDragging && 'z-10 opacity-75')}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <button
        {...listeners}
        type="button"
        aria-label={label}
        aria-current={active || undefined}
        className={cn(
          'group/frame relative block aspect-video min-h-8 w-full rounded-md bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white',
          'pointer-coarse:min-h-11',
          active && 'ring-2 ring-white ring-offset-2 ring-offset-neutral-900',
          sortable && 'touch-none cursor-grab active:cursor-grabbing',
        )}
        onClick={onSelect}
        onKeyDown={(event) => {
          if (!sortable || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
          event.preventDefault()
          event.stopPropagation()
          onMove(event.key === 'ArrowLeft' ? -1 : 1)
        }}
      >
        <img className="size-full rounded-md object-cover" src={url} alt="" draggable={false} />
        {sortable && <DotsSixVertical aria-hidden className="absolute top-1 right-1 size-4 rounded-sm bg-black/65 p-0.5 text-white opacity-0 group-hover/frame:opacity-100 group-focus-visible/frame:opacity-100" />}
      </button>
    </li>
  )
}

export function ShotReferenceGallery({
  frames, selected, lockedOpening, assetUrl, alt, onSelect, onReorder,
}: {
  frames: readonly { id: string; assetId: string }[]
  selected: string
  lockedOpening?: boolean
  assetUrl(assetId: string): string
  alt: string
  onSelect(frameId: string): void
  onReorder(frameId: string, targetFrameId: string): boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [collecting, setCollecting] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const slider = useRef<HTMLDivElement>(null)
  const activeButton = useRef<HTMLButtonElement>(null)
  const activeIndex = frames.findIndex(({ id }) => id === selected)
  const activeFrame = frames[activeIndex] ?? frames[0]
  const source = activeFrame ? dramaImageSource(assetUrl(activeFrame.assetId)) : null
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const label = (index: number) => index === 0
    ? t('shotSketch.frames.opening')
    : index === frames.length - 1
      ? t('shotSketch.frames.closing')
      : t('shotSketch.frames.middle', { index })
  const move = (frameId: string, target: string | undefined) => {
    if (target && onReorder(frameId, target)) {
      setAnnouncement(t('shotSketch.frames.moved', { position: label(frames.findIndex(({ id }) => id === target)) }))
    }
  }

  useLayoutEffect(() => {
    const track = slider.current
    if (track && Math.round(track.scrollLeft / track.clientWidth) !== activeIndex) {
      track.scrollLeft = track.clientWidth * activeIndex
    }
  }, [activeIndex])

  return (
    <>
      <div className="nodrag relative overflow-hidden rounded-md border border-border/70 bg-muted/40">
        <div
          ref={slider}
          className="nowheel flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
          onScroll={({ currentTarget }) => {
            const visible = frames[Math.round(currentTarget.scrollLeft / currentTarget.clientWidth)]
            if (visible && visible.id !== selected) onSelect(visible.id)
          }}
        >
          {frames.map(({ id, assetId }) => {
            const current = id === selected
            return (
              <button
                key={id}
                ref={current ? activeButton : undefined}
                type="button"
                aria-label={t('shotSketch.frames.preview')}
                aria-haspopup="dialog"
                aria-hidden={!current || undefined}
                tabIndex={current ? 0 : -1}
                className="relative block aspect-video w-full shrink-0 snap-start snap-always focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
                onClick={(event) => {
                  event.stopPropagation()
                  onSelect(id)
                  setOpen(true)
                }}
                onDoubleClickCapture={(event) => {
                  event.stopPropagation()
                  onSelect(id)
                  setOpen(true)
                }}
              >
                <img src={assetUrl(assetId)} alt={alt} draggable={false} className="size-full select-none object-contain" />
                <span className="absolute right-1 top-1 grid size-6 place-items-center rounded-md bg-black/65 text-white" aria-hidden>
                  <ArrowsOut className="size-3.5" />
                </span>
              </button>
            )
          })}
        </div>
        {frames.length > 1 && ([-1, 1] as const).map((direction) => {
          const target = frames[activeIndex + direction]
          const Icon = direction < 0 ? CaretLeft : CaretRight
          return (
            <Button
              key={direction}
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t(direction < 0 ? 'media.imageArea.previous' : 'media.imageArea.next')}
              disabled={!target}
              className={cn(
                'absolute inset-y-0 my-auto rounded-full border-0 bg-black/65 text-white hover:bg-black/85 hover:text-white active:not-aria-[haspopup]:translate-y-0',
                direction < 0 ? 'left-1' : 'right-1',
              )}
              onClick={(event) => {
                event.stopPropagation()
                if (target) onSelect(target.id)
              }}
            >
              <Icon aria-hidden />
            </Button>
          )
        })}
      </div>
      <Dialog open={open} onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setCollecting(false)
          setAnnouncement('')
        }
      }}>
        <DialogPortal>
          <DialogOverlay className="bg-black/80 supports-backdrop-filter:backdrop-blur-none motion-reduce:animate-none" />
          <DialogPrimitive.Popup
            data-testid="image-preview-overlay"
            finalFocus={() => activeButton.current}
            className="nodrag nopan nowheel pointer-events-none fixed inset-0 z-50 flex flex-col gap-3 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] outline-none data-open:animate-in data-open:fade-in-0 data-open:duration-150 data-closed:animate-out data-closed:fade-out-0 data-closed:duration-100 sm:gap-4 sm:px-6 sm:pt-[max(1.5rem,env(safe-area-inset-top))] sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] motion-reduce:animate-none"
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <DialogTitle className="sr-only">{t('shotSketch.frames.preview')}</DialogTitle>
            <div className="flex shrink-0 justify-end gap-2">
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger render={<PreviewButton label={t('shotSketch.frames.manage')} />}>
                  <DotsThree aria-hidden weight="bold" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-max">
                  {source && <DropdownMenuItem onClick={() => setCollecting(true)}>{t('media.library.collect')}</DropdownMenuItem>}
                  {activeFrame && <DropdownMenuItem render={<a href={assetUrl(activeFrame.assetId)} download />}>{t('media.imageArea.download')}</DropdownMenuItem>}
                </DropdownMenuContent>
              </DropdownMenu>
              <DialogClose render={<PreviewButton label={t('common.close')} />}><X aria-hidden /></DialogClose>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center">
              {activeFrame && <img src={assetUrl(activeFrame.assetId)} alt={label(activeIndex)} draggable={false} className="pointer-events-auto max-h-full max-w-full rounded-md object-contain" />}
            </div>
            <DndContext
              sensors={sensors}
              collisionDetection={pointerWithin}
              onDragEnd={({ active, over }) => {
                if (over) move(String(active.id), String(over.id))
              }}
            >
              <SortableContext items={frames.map(({ id }) => id)} strategy={horizontalListSortingStrategy}>
                <ol aria-label={t('shotSketch.frames.order')} className="pointer-events-auto flex w-max max-w-full shrink-0 justify-center-safe gap-2 overflow-x-auto overscroll-x-contain self-center rounded-xl bg-neutral-900/95 px-3 py-3 text-white ring-1 ring-white/15 ring-inset [scrollbar-width:thin]">
                  {frames.map(({ id, assetId }, index) => (
                    <ReferenceThumbnail
                      key={id}
                      frameId={id}
                      url={assetUrl(assetId)}
                      label={label(index)}
                      active={id === selected}
                      sortable={lockedOpening ? index > 0 && frames.length > 2 : frames.length > 1}
                      onSelect={() => onSelect(id)}
                      onMove={(direction) => move(id, frames[index + direction]?.id)}
                    />
                  ))}
                </ol>
              </SortableContext>
            </DndContext>
            <span role="status" className="sr-only">{announcement}</span>
            {collecting && source && (
              <CollectMediaDialog
                collection={{ dramaId: source.dramaId, current: { assetId: source.assetId, title: alt } }}
                onClose={() => setCollecting(false)}
              />
            )}
          </DialogPrimitive.Popup>
        </DialogPortal>
      </Dialog>
    </>
  )
}
