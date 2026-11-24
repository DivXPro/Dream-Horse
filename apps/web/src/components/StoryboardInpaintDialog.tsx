import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useTranslation } from '@/i18n'
import { ImageInpaintCanvas } from '../production/ImageInpaintCanvas.js'
import { panBy, zoomAt, type Viewport } from './canvas-viewport.js'
import { ImageInpaintControls, useImageInpaint, type ImageInpaintSubmission } from './ImageInpaintControls.js'

const FIT_VIEW: Viewport = { zoom: 1, panX: 0, panY: 0 }
const DEFAULT_IMAGE_SIZE = { width: 1920, height: 1080 }

export function StoryboardInpaintDialog({ shotId, imageUrl, onApply, onClose }: {
  shotId: string
  imageUrl: string
  onApply(submission: ImageInpaintSubmission, size: { width: number; height: number }): Promise<void>
  onClose(): void
}) {
  const { t } = useTranslation()
  const editor = useImageInpaint(true)
  const [viewport, setViewport] = useState<Viewport>(FIT_VIEW)
  const [plane, setPlane] = useState<HTMLDivElement | null>(null)
  const [imageSize, setImageSize] = useState(DEFAULT_IMAGE_SIZE)
  const aspect = imageSize.width / imageSize.height

  useEffect(() => {
    if (!plane) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = plane.getBoundingClientRect()
      const pinch = event.ctrlKey || event.metaKey
      const wheel = event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
        (event.deltaX === 0 && Math.abs(event.deltaY) >= 50)
      if (!pinch && !wheel) {
        setViewport((view) => panBy(view, -event.deltaX, -event.deltaY))
        return
      }
      const factor = Math.exp(pinch ? -event.deltaY * 0.0015 : -Math.sign(event.deltaY) * 0.2)
      setViewport((view) => zoomAt(view, event.clientX - rect.left, event.clientY - rect.top, factor))
    }
    plane.addEventListener('wheel', onWheel, { passive: false })
    return () => plane.removeEventListener('wheel', onWheel)
  }, [plane])

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        className="flex h-[84dvh] w-[min(90vw,80rem)] max-w-none flex-col gap-2 rounded-none bg-transparent p-0 shadow-none ring-0"
        overlayClassName="bg-black/55 supports-backdrop-filter:backdrop-blur-none"
        onKeyDown={(event) => {
          if (event.shiftKey && event.code === 'Digit1' && !(event.target instanceof HTMLTextAreaElement)) {
            event.preventDefault()
            setViewport(FIT_VIEW)
          }
        }}
      >
        <DialogTitle className="sr-only">{t('production.nodes.inpaint')}</DialogTitle>
        <div ref={setPlane} data-testid="storyboard-inpaint-viewport" className="relative min-h-0 flex-1 overflow-hidden [container-type:size]">
          <div
            className="absolute inset-0 flex origin-top-left items-center justify-center"
            style={{ transform: `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})` }}
          >
            <div className="relative shrink-0 overflow-hidden rounded-3xl" style={{ width: `min(100cqw, ${100 * aspect}cqh)`, aspectRatio: aspect }}>
              <img
                src={imageUrl}
                alt={t('production.nodes.imageRefAlt')}
                className="h-full w-full select-none object-cover"
                draggable={false}
                onLoad={({ currentTarget: image }) => {
                  if (image.naturalWidth > 0 && image.naturalHeight > 0) {
                    setImageSize({ width: image.naturalWidth, height: image.naturalHeight })
                  }
                }}
              />
              <ImageInpaintCanvas
                ref={editor.canvasRef}
                imageUrl={imageUrl}
                brushPercent={editor.brushPercent}
                disabled={editor.submitting}
                onMaskChange={editor.setHasMask}
              />
            </div>
          </div>
        </div>
        <ImageInpaintControls
          id={shotId}
          editor={editor}
          disabled={editor.submitting}
          onCancel={onClose}
          onApply={(submission) => onApply(submission, imageSize)}
          className="mx-auto mt-0 w-full max-w-xl shrink-0"
        />
      </DialogContent>
    </Dialog>
  )
}
