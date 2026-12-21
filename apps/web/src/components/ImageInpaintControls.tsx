import { useEffect, useRef, useState } from 'react'
import { ArrowCounterClockwise, Trash, X } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { Textarea } from '@/components/ui/textarea'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error.js'
import { cn } from '@/lib/utils'
import type { ImageInpaintCanvasHandle } from '../production/ImageInpaintCanvas.js'
import { GenerateNodeButton } from './GenerateNodeButton.js'

export type ImageInpaintSubmission = {
  prompt: string
  mask: NonNullable<Awaited<ReturnType<ImageInpaintCanvasHandle['exportMask']>>> | undefined
}

type ApplyInpaint = (submission: ImageInpaintSubmission) => Promise<void>

export function useImageInpaint(open: boolean) {
  const { t } = useTranslation()
  const [prompt, setPrompt] = useState('')
  const [brushPercent, setBrushPercent] = useState(6)
  const [hasMask, setHasMask] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const pending = useRef(false)
  const canvasRef = useRef<ImageInpaintCanvasHandle>(null)

  useEffect(() => {
    if (open) return
    setPrompt('')
    setHasMask(false)
  }, [open])

  const apply = async (submit: ApplyInpaint) => {
    const trimmed = prompt.trim()
    if (!open || !trimmed || pending.current) return
    pending.current = true
    setSubmitting(true)
    try {
      const mask = hasMask ? await canvasRef.current?.exportMask() : undefined
      if (hasMask && !mask) {
        toast.error(t('production.nodes.inpaintMaskExportFailed'))
        return
      }
      await submit({ prompt: trimmed, mask: mask ?? undefined })
    } catch (error) {
      toast.error(error instanceof Error ? errorText(error, t) : t('production.nodes.inpaintFailed'))
    } finally {
      pending.current = false
      setSubmitting(false)
    }
  }

  return { prompt, setPrompt, brushPercent, setBrushPercent, hasMask, setHasMask, submitting, canvasRef, apply }
}

export function ImageInpaintControls({
  id, editor, disabled, onApply, onCancel, className, attachments, leadingAction,
  modelControl, applyDisabled, maskSupported = true, referenceLimit, preview = false,
}: {
  id: string
  editor: ReturnType<typeof useImageInpaint>
  disabled: boolean
  onApply: ApplyInpaint
  onCancel(): void
  className?: string
  attachments?: React.ReactNode
  leadingAction?: React.ReactNode
  modelControl?: React.ReactNode
  applyDisabled?: boolean
  maskSupported?: boolean
  referenceLimit?: number
  preview?: boolean
}) {
  const { t } = useTranslation()
  const applyLabel = t('production.nodes.inpaintApply')
  const brushLabel = t('production.nodes.inpaintBrushSize')
  const brushPreviewSize = Math.round(4 + ((editor.brushPercent - 2) / 16) * 14)

  return (
    <div
      data-testid={`image-inpaint-surface-${id}`}
      role="group"
      aria-label={t('production.nodes.inpaint')}
      className={cn('nodrag nowheel mt-2 flex flex-col rounded-2xl border border-border/70 bg-card/90 p-1.5 text-card-foreground shadow-[0_8px_24px_-10px_rgba(0,0,0,0.45)] backdrop-blur-xl', className)}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <Textarea
        data-testid={`image-inpaint-prompt-${id}`}
        value={editor.prompt}
        disabled={disabled}
        required
        aria-label={t('production.nodes.inpaintPrompt')}
        placeholder={t(maskSupported ? 'production.nodes.inpaintPromptPlaceholder' : 'production.nodes.inpaintPrompt')}
        className={cn(
          'max-h-[4.5rem] min-h-8 resize-none overflow-y-auto px-2.5 py-1.5 text-[13px] leading-5 shadow-none md:text-[13px]',
          preview ? 'field-sizing-fixed h-13' : 'border-0 bg-transparent! focus-visible:ring-0',
        )}
        rows={preview ? 2 : 1}
        onChange={(event) => editor.setPrompt(event.target.value)}
      />
      {attachments}
      {referenceLimit !== undefined && (
        <p role="alert" className="px-2 text-xs text-destructive">{t('production.nodes.referenceLimit', { count: referenceLimit })}</p>
      )}
      {!maskSupported && editor.hasMask && (
        <p role="alert" className="px-2 text-xs text-destructive">{t('production.nodes.inpaintUnsupported')}</p>
      )}
      <div className={cn('mt-0.5 flex min-h-9 items-center gap-0.5 px-0.5', modelControl && 'flex-wrap')}>
        {leadingAction}
        {maskSupported && <label title={brushLabel} className="flex h-7 items-center gap-2 px-2 text-muted-foreground">
          <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full border border-dashed border-border/80 bg-background/35">
            <span
              data-testid={`image-inpaint-brush-preview-${id}`}
              className="rounded-full bg-foreground transition-[width,height] duration-150 ease-out"
              style={{ width: brushPreviewSize, height: brushPreviewSize }}
            />
          </span>
          <input
            type="range"
            min={2}
            max={18}
            step={1}
            value={editor.brushPercent}
            disabled={disabled}
            aria-label={brushLabel}
            aria-valuetext={`${editor.brushPercent}%`}
            className="h-7 w-16 cursor-pointer accent-foreground disabled:cursor-default disabled:opacity-50"
            onChange={(event) => editor.setBrushPercent(Number(event.target.value))}
          />
        </label>}
        {(maskSupported || editor.hasMask) && (
          <>
            <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border/80" />
            <IconTooltipButton
              label={t('production.nodes.inpaintUndo')}
              disabled={!editor.hasMask || disabled}
              className="rounded-full"
              onClick={() => editor.canvasRef.current?.undo()}
            >
              <ArrowCounterClockwise />
            </IconTooltipButton>
            <IconTooltipButton
              label={t('production.nodes.inpaintClear')}
              disabled={!editor.hasMask || disabled}
              className="rounded-full"
              onClick={() => editor.canvasRef.current?.clear()}
            >
              <Trash />
            </IconTooltipButton>
          </>
        )}
        {preview ? (
          <div className="ml-auto flex min-w-0 items-center gap-1">
            <Button type="button" variant="ghost" size="sm" className="hidden sm:inline-flex" disabled={disabled} onClick={onCancel}>
              {t('common.cancel')}
            </Button>
            {modelControl}
            <Button type="button" variant="accent" size="sm" className="shrink-0" disabled={disabled || applyDisabled || !editor.prompt.trim()} onClick={() => void editor.apply(onApply)}>
              {t('production.nodes.generateImage')}
            </Button>
          </div>
        ) : (
          <>
            <IconTooltipButton label={t('production.nodes.inpaintCancel')} className="rounded-full" onClick={onCancel}>
              <X />
            </IconTooltipButton>
            {modelControl && <div className="ml-auto min-w-0">{modelControl}</div>}
            <GenerateNodeButton
              label={applyLabel}
              title={applyLabel}
              busy={editor.submitting}
              disabled={disabled || applyDisabled || !editor.prompt.trim()}
              glass={false}
              onClick={() => { if (!disabled && !applyDisabled) void editor.apply(onApply) }}
            />
          </>
        )}
      </div>
    </div>
  )
}
