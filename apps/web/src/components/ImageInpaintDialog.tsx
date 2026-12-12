import { useEffect, useState } from 'react'
import { CaretLeft } from '@phosphor-icons/react'
import type { AssetStore } from '@dreamloom/script-core'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { PreviewIconButton } from './PreviewControls.js'
import { useTranslation } from '@/i18n'
import type { CreateImageJobBody } from '../imagegen/api.js'
import type { ImageReferenceTarget } from '../imagegen/reference-catalog.js'
import { ImageInpaintCanvas } from '../production/ImageInpaintCanvas.js'
import { panBy, zoomAt, type Viewport } from './canvas-viewport.js'
import { useImageEditReferences } from './ImageEditReferences.js'
import { ImageInpaintControls, useImageInpaint, type ImageInpaintSubmission } from './ImageInpaintControls.js'

const FIT_VIEW: Viewport = { zoom: 1, panX: 0, panY: 0 }
const DEFAULT_IMAGE_SIZE = { width: 1920, height: 1080 }

export type ImageInpaintDialogSubmission = {
  prompt: string
  size: NonNullable<CreateImageJobBody['size']>
  prepareBody(body: CreateImageJobBody): Promise<CreateImageJobBody>
}

export function ImageInpaintDialog({
  id, imageUrl, assetStore, referenceTarget, maxReferences, modelControl, maskSupported = true,
  modelAvailable = true, fromAdvanced = false, returnFocus, onApply, onClose,
}: {
  id: string
  imageUrl: string
  assetStore: AssetStore
  referenceTarget: ImageReferenceTarget
  maxReferences: number
  modelControl?(disabled: boolean): React.ReactNode
  maskSupported?: boolean
  modelAvailable?: boolean
  fromAdvanced?: boolean
  returnFocus?: React.RefObject<HTMLButtonElement | null>
  onApply(submission: ImageInpaintDialogSubmission): Promise<void>
  onClose(): void
}) {
  const { t } = useTranslation()
  const editor = useImageInpaint(true)
  const [viewport, setViewport] = useState<Viewport>(FIT_VIEW)
  const [plane, setPlane] = useState<HTMLDivElement | null>(null)
  const [imageSize, setImageSize] = useState(DEFAULT_IMAGE_SIZE)
  const [discard, setDiscard] = useState(false)
  const references = useImageEditReferences(referenceTarget, maxReferences, editor.submitting)
  const aspect = imageSize.width / imageSize.height
  const requestClose = () => {
    if (editor.submitting || references.isOpen || discard) return
    if (fromAdvanced && (editor.prompt.trim() || editor.hasMask || references.hasReferences)) setDiscard(true)
    else onClose()
  }

  const submit = async ({ prompt, mask }: ImageInpaintSubmission) => {
    const { width, height } = mask ?? imageSize
    await onApply({
      prompt,
      size: {
        width: Math.max(256, Math.min(4096, width)),
        height: Math.max(256, Math.min(4096, height)),
      },
      prepareBody: async (body) => {
        // The provider applies the mask to the first image, which is the caller's source image.
        const referenceAssetIds = [...(body.referenceAssetIds ?? []), ...await references.prepare()]
        const maskAssetId = mask ? (await assetStore.upload(mask.blob, 'production_image')).assetId : undefined
        return { ...body, referenceAssetIds, ...(maskAssetId !== undefined ? { maskAssetId } : {}) }
      },
    })
  }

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
    <Dialog open onOpenChange={(open) => { if (!open) requestClose() }}>
      <DialogContent
        data-dl-mention-aux=""
        className="flex h-[84dvh] w-[min(90vw,80rem)] max-w-none flex-col gap-2 rounded-none bg-transparent p-0 shadow-none ring-0"
        overlayClassName="bg-black/55 supports-backdrop-filter:backdrop-blur-none"
        finalFocus={(closeType) => closeType === 'keyboard' ? returnFocus?.current ?? true : false}
        onKeyDown={(event) => {
          if (!references.isOpen && event.shiftKey && event.code === 'Digit1' && !(event.target instanceof HTMLTextAreaElement)) {
            event.preventDefault()
            setViewport(FIT_VIEW)
          }
        }}
      >
        <DialogTitle className={fromAdvanced ? 'text-white' : 'sr-only'}>
          {t(fromAdvanced ? 'production.nodes.editImage' : 'production.nodes.inpaint')}
        </DialogTitle>
        {fromAdvanced && (
          <div className="absolute right-0 top-0 z-10 flex gap-1">
            <PreviewIconButton label={t('entity.cardGrid.advancedImage')} disabled={editor.submitting} onClick={requestClose}>
              <CaretLeft />
            </PreviewIconButton>
          </div>
        )}
        <div ref={setPlane} data-testid="image-inpaint-viewport" className="relative min-h-0 flex-1 overflow-hidden [container-type:size]">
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
                disabled={editor.submitting || !maskSupported}
                onMaskChange={editor.setHasMask}
              />
            </div>
          </div>
        </div>
        <ImageInpaintControls
          id={id}
          editor={editor}
          disabled={editor.submitting}
          onCancel={requestClose}
          onApply={submit}
          className="mx-auto mt-0 w-full max-w-xl shrink-0"
          leadingAction={references.action}
          attachments={references.attachments}
          modelControl={modelControl?.(editor.submitting)}
          maskSupported={maskSupported}
          {...(references.overLimit ? { referenceLimit: maxReferences - 1 } : {})}
          applyDisabled={!modelAvailable || references.overLimit || (editor.hasMask && !maskSupported)}
          preview={fromAdvanced}
        />
        {fromAdvanced && (
          <AlertDialog open={discard} onOpenChange={setDiscard}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('media.imageArea.discardEdit')}</AlertDialogTitle>
                <AlertDialogDescription>{t('media.imageArea.discardEditDetail')}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                <AlertDialogAction onClick={onClose}>{t('media.imageArea.discardEdit')}</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </DialogContent>
    </Dialog>
  )
}
