import { useEffect, useRef, useState } from 'react'
import { Paperclip, X } from '@phosphor-icons/react'
import { toast } from 'sonner'
import type { AssetStore } from '@dreamloom/script-core'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { useTranslation } from '@/i18n'
import { UiError } from '@/i18n/ui-error.js'
import type { CreateImageJobBody } from '../imagegen/api.js'
import { ImageInpaintCanvas } from '../production/ImageInpaintCanvas.js'
import { panBy, zoomAt, type Viewport } from './canvas-viewport.js'
import { ImageInpaintControls, useImageInpaint, type ImageInpaintSubmission } from './ImageInpaintControls.js'

const FIT_VIEW: Viewport = { zoom: 1, panX: 0, panY: 0 }
const DEFAULT_IMAGE_SIZE = { width: 1920, height: 1080 }
const REFERENCE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp']

export type ImageInpaintDialogSubmission = {
  prompt: string
  size: NonNullable<CreateImageJobBody['size']>
  prepareBody(body: CreateImageJobBody): Promise<CreateImageJobBody>
}

function ReferenceThumbnail({ file, disabled, onRemove }: { file: File; disabled: boolean; onRemove(): void }) {
  const { t } = useTranslation()
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const preview = URL.createObjectURL(file)
    setUrl(preview)
    return () => URL.revokeObjectURL(preview)
  }, [file])

  return (
    <div className="relative size-10 shrink-0 rounded-lg bg-muted" title={file.name}>
      {url && <img src={url} alt={file.name} className="size-full rounded-lg object-cover" />}
      <IconTooltipButton
        label={t('production.nodes.removeReference', { name: file.name })}
        disabled={disabled}
        className="absolute right-0 top-0 size-5 rounded-full bg-background/85 hover:bg-background [&_svg:not([class*='size-'])]:size-3"
        onClick={onRemove}
      >
        <X />
      </IconTooltipButton>
    </div>
  )
}

export function ImageInpaintDialog({ id, imageUrl, assetStore, maxReferences, onApply, onClose }: {
  id: string
  imageUrl: string
  assetStore: AssetStore
  maxReferences: number
  onApply(submission: ImageInpaintDialogSubmission): Promise<void>
  onClose(): void
}) {
  const { t } = useTranslation()
  const editor = useImageInpaint(true)
  const [viewport, setViewport] = useState<Viewport>(FIT_VIEW)
  const [plane, setPlane] = useState<HTMLDivElement | null>(null)
  const [imageSize, setImageSize] = useState(DEFAULT_IMAGE_SIZE)
  const [references, setReferences] = useState<{ id: number; file: File }[]>([])
  const nextReferenceId = useRef(0)
  const referenceInput = useRef<HTMLInputElement>(null)
  const uploadedReferences = useRef(new WeakMap<File, string>())
  const referenceLimit = Math.max(0, maxReferences - 1)
  const addReferenceLabel = t('production.nodes.addReference')
  const showReferencePicker = referenceLimit > 0 || references.length > 0
  const aspect = imageSize.width / imageSize.height

  const addReferences = (files: File[]) => {
    if (editor.submitting) return
    const images = files.filter((file) => REFERENCE_IMAGE_TYPES.includes(file.type))
    if (images.length < files.length) toast.error(t('production.nodes.inpaintReferenceFormats'))
    const available = Math.max(0, referenceLimit - references.length)
    if (images.length > available) toast.info(t('production.nodes.referenceLimit', { count: referenceLimit }))
    const additions = images.slice(0, available).map((file) => ({ id: nextReferenceId.current++, file }))
    setReferences([...references, ...additions])
  }

  const submit = async ({ prompt, mask }: ImageInpaintSubmission) => {
    if (references.length > referenceLimit) throw new UiError('production.nodes.referenceLimit', { count: referenceLimit })
    const { width, height } = mask ?? imageSize
    await onApply({
      prompt,
      size: {
        width: Math.max(256, Math.min(4096, width)),
        height: Math.max(256, Math.min(4096, height)),
      },
      prepareBody: async (body) => {
        // The provider applies the mask to the first image, which is the caller's source image.
        const referenceAssetIds = [...(body.referenceAssetIds ?? [])]
        for (const { file } of references) {
          let assetId = uploadedReferences.current.get(file)
          if (!assetId) {
            assetId = (await assetStore.upload(file, 'production_image')).assetId
            uploadedReferences.current.set(file, assetId)
          }
          referenceAssetIds.push(assetId)
        }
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
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        data-dl-mention-aux=""
        className="flex h-[84dvh] w-[min(90vw,80rem)] max-w-none flex-col gap-2 rounded-none bg-transparent p-0 shadow-none ring-0"
        overlayClassName="bg-black/55 supports-backdrop-filter:backdrop-blur-none"
        finalFocus={(closeType) => closeType === 'keyboard'}
        onKeyDown={(event) => {
          if (event.shiftKey && event.code === 'Digit1' && !(event.target instanceof HTMLTextAreaElement)) {
            event.preventDefault()
            setViewport(FIT_VIEW)
          }
        }}
      >
        <DialogTitle className="sr-only">{t('production.nodes.inpaint')}</DialogTitle>
        {showReferencePicker && (
          <input
            ref={referenceInput}
            type="file"
            hidden
            multiple
            aria-label={addReferenceLabel}
            accept={REFERENCE_IMAGE_TYPES.join(',')}
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? [])
              event.currentTarget.value = ''
              addReferences(files)
            }}
          />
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
                disabled={editor.submitting}
                onMaskChange={editor.setHasMask}
              />
            </div>
          </div>
        </div>
        <ImageInpaintControls
          id={id}
          editor={editor}
          disabled={editor.submitting}
          onCancel={onClose}
          onApply={submit}
          className="mx-auto mt-0 w-full max-w-xl shrink-0"
          leadingAction={showReferencePicker && (
            <IconTooltipButton
              label={addReferenceLabel}
              className="rounded-full"
              disabled={editor.submitting || references.length >= referenceLimit}
              onClick={() => referenceInput.current?.click()}
            >
              <Paperclip />
            </IconTooltipButton>
          )}
          attachments={references.length > 0 && (
            <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto px-2 py-1" role="group" aria-label={t('production.nodes.referenceImages')}>
              {references.map(({ id, file }) => (
                <ReferenceThumbnail
                  key={id}
                  file={file}
                  disabled={editor.submitting}
                  onRemove={() => setReferences((current) => current.filter((reference) => reference.id !== id))}
                />
              ))}
            </div>
          )}
        />
      </DialogContent>
    </Dialog>
  )
}
