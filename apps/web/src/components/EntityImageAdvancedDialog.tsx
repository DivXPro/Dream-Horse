import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, CircleNotch, ImageSquare, PencilSimple, Plus, Sparkle, X } from '@phosphor-icons/react'
import { imageGenerationDescriptionMaxLength, stripCharacterPresentationLine, type ImageModelSelection } from '@dreamloom/script-core'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { OverlayTextarea } from '@/components/ui/overlay-textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error.js'
import { characterLookAssetId } from '../entities/character-look.js'
import type { ImageGenJobDto } from '../imagegen/api.js'
import { filterImageModels, imageModelMaxReferences, imageModelRequest, resolveImageModel } from '../imagegen/model-selection.js'
import type { ReferenceImage } from '../imagegen/reference-catalog.js'
import { ImageModelControl } from '../production/ImageModelControl.js'
import { AppRuntimeContext, type AppRuntime } from '../runtime.js'
import type { EntityCardInpaintConfig, EntityImageSlot } from './EntityImageInpaint.js'
import { useImageReferences, type ReferenceSelection } from './ImageEditReferences.js'
import { PreviewIconButton } from './PreviewControls.js'

export type AdvancedImageSlot = Exclude<EntityImageSlot, 'reference'>
type Target = {
  slot: AdvancedImageSlot
  kind: 'scout' | 'top_view' | 'multi_view' | 'avatar' | 'three_view' | 'prop'
  label: string
  description: string | null | undefined
  assetId: string | null | undefined
  required?: readonly ReferenceImage[]
  blocked?: string
}

function imageTargets(runtime: AppRuntime, entity: EntityCardInpaintConfig['kind'], id: string, t: ReturnType<typeof useTranslation>['t']): Target[] {
  if (entity === 'set') {
    const set = runtime.entityStore.getSet(id)
    if (!set) return []
    const scout = set.imageAssetId && { assetId: set.imageAssetId, title: t('entity.multiView.scoutTab'), source: 'set', path: [] } as const
    const top = set.topViewAssetId && { assetId: set.topViewAssetId, title: t('entity.multiView.topViewTab'), source: 'set', path: [] } as const
    const required = scout ? [scout] : []
    return [
      {
        slot: 'main', kind: 'scout', label: t('entity.multiView.scoutTab'),
        description: set.description, assetId: set.imageAssetId,
      },
      {
        slot: 'top', kind: 'top_view', label: t('entity.multiView.topViewTab'),
        description: set.description, assetId: set.topViewAssetId, required,
        ...(!scout ? { blocked: t('script.mentionCard.needScoutFirst') } : {}),
      },
      {
        slot: 'multi', kind: 'multi_view', label: t('entity.multiView.multiViewTab'),
        description: set.description, assetId: set.multiViewAssetId,
        required: top && top.assetId !== set.imageAssetId ? [...required, top] : required,
        ...(!scout || !top ? { blocked: t(scout ? 'entity.cardGrid.needTopView' : 'script.mentionCard.needScoutFirst') } : {}),
      },
    ]
  }
  if (entity === 'character') {
    const character = runtime.entityStore.getCharacter(id)
    if (!character) return []
    const appearance = stripCharacterPresentationLine(character.appearance)
    const portrait = t('entity.cardGrid.mainImage.portrait')
    return [
      { slot: 'main', kind: 'avatar', label: portrait, description: appearance, assetId: character.avatarAssetId },
      {
        slot: 'three_view', kind: 'three_view', label: t('entity.cardGrid.threeViewTab'),
        assetId: characterLookAssetId(character, 'three_view'),
        description: character.look?.stylingNote || appearance,
        ...(character.avatarAssetId ? {
          required: [{ assetId: character.avatarAssetId, title: portrait, source: 'character', path: [] }],
        } : { blocked: t('script.mentionCard.needAvatarFirst') }),
      },
    ]
  }
  const prop = runtime.entityStore.getProp(id)
  return prop ? [{
    slot: 'main', kind: 'prop', label: t('entity.cardGrid.propImageTarget'),
    description: prop.description, assetId: prop.imageAssetId,
  }] : []
}

type AdvancedProps = {
  entityId: string
  name: string
  config: EntityCardInpaintConfig
  initialSlot: AdvancedImageSlot
  retryJob?: ImageGenJobDto | undefined
  busy: boolean
  resolveEditor(slot: EntityImageSlot): ((onClose: () => void, onSuccess: () => void) => ReactNode) | undefined
  trigger: HTMLElement | null
  onClose(): void
}

export function EntityImageAdvancedDialog(props: AdvancedProps) {
  const runtime = useContext(AppRuntimeContext)
  const { t } = useTranslation()
  const [slot, setSlot] = useState(props.initialSlot)
  if (!runtime) return null
  const targets = imageTargets(runtime, props.config.kind, props.entityId, t)
  const target = targets.find((candidate) => candidate.slot === slot) ?? targets[0]
  return target && (
    <AdvancedImageDraft
      key={target.slot} {...props} runtime={runtime} target={target} targets={targets} onSlotChange={setSlot}
      {...(slot !== props.initialSlot && props.retryJob ? { retryJob: undefined } : {})}
    />
  )
}

function AdvancedImageDraft({
  runtime, entityId, name, config, target, targets, busy, resolveEditor, trigger, onClose, onSlotChange, retryJob,
}: Omit<AdvancedProps, 'initialSlot'> & {
  runtime: AppRuntime
  target: Target
  targets: Target[]
  onSlotChange(slot: AdvancedImageSlot): void
}) {
  const { t } = useTranslation()
  const previous = retryJob?.request.entityGeneration
  const initialDescription = previous?.description ?? target.description?.slice(0, imageGenerationDescriptionMaxLength) ?? ''
  const retryModel = retryJob?.model ? { provider: retryJob.provider, model: retryJob.model } : undefined
  const [description, setDescription] = useState(initialDescription)
  const [model, setModel] = useState<ImageModelSelection>()
  const [preview, setPreview] = useState<ReferenceSelection>()
  const [fileUrl, setFileUrl] = useState<string>()
  const [orderChanged, setOrderChanged] = useState(false)
  const [editing, setEditing] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [failure, setFailure] = useState<string>()
  const [discard, setDiscard] = useState<{ action(): void }>()
  const pending = useRef(false)
  const { jobs, kind } = config
  const providers = filterImageModels(jobs.providers, (capabilities) =>
    capabilities.modes.includes('image_to_image') && capabilities.maxReferences > 0)
  const configuredModel = jobs.modelDefaults?.generation
  const defaultProvider = configuredModel?.provider ?? jobs.defaultProvider
  const selection = model ?? retryModel ?? (configuredModel && resolveImageModel(providers, defaultProvider, configuredModel).available
    ? configuredModel
    : undefined)
  const resolved = resolveImageModel(providers, defaultProvider, selection)
  const limit = imageModelMaxReferences(resolved)
  const locked = target.required ?? []
  const initial: ReferenceImage[] = (previous?.referenceAssetIds ?? (target.assetId ? [target.assetId] : []))
    .filter((assetId) => !locked.some((item) => item.assetId === assetId))
    .map((assetId) => ({
      assetId, title: assetId === target.assetId ? target.label : t('production.nodes.referenceImage'),
      source: kind, path: [],
    }))
  const disabled = busy || submitting
  const isPreviewed = (item: ReferenceSelection) => item.kind === 'file'
    ? preview?.kind === 'file' && item.file === preview.file
    : preview?.kind === 'asset' && item.image.assetId === preview.image.assetId
  const refs = useImageReferences({ kind, entityId, assetId: '' }, limit, disabled, {
    locked, initial, onPreview: setPreview, active: isPreviewed,
    onOrderChange: () => setOrderChanged(true),
    contextLabel: [runtime.dramaName, name, target.label].filter(Boolean).join(' · '),
  })
  const edit = resolveEditor(target.slot)
  const showEditor = editing && edit !== undefined
  const selectedPreviewIndex = refs.items.findIndex(isPreviewed)
  const previewIndex = selectedPreviewIndex === -1 && !target.assetId && refs.items.length > 0 ? 0 : selectedPreviewIndex
  const previewItem = refs.items[previewIndex]
  const file = previewItem?.kind === 'file' ? previewItem.file : undefined
  const previewId = previewItem?.kind === 'asset' ? previewItem.image.assetId : target.assetId
  const imageUrl = file ? fileUrl : previewId ? runtime.assetStore.url(previewId) : undefined
  const message = target.blocked ?? (!resolved.available ? t('entity.cardGrid.noReferenceModel')
    : refs.overLimit ? t('production.nodes.referenceLimit', { count: limit }) : undefined)
  const canGenerate = !disabled && !message && refs.items.length > 0
  const dirty = description !== initialDescription || refs.changed || model !== undefined

  useEffect(() => {
    if (!file) {
      setFileUrl(undefined)
      return
    }
    const url = URL.createObjectURL(file)
    setFileUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const leave = (action: () => void) => {
    if (pending.current || discard || refs.isOpen) return
    if (dirty) setDiscard({ action })
    else action()
  }
  const submit = async () => {
    if (!canGenerate || pending.current) return
    pending.current = true
    setSubmitting(true)
    setFailure(undefined)
    try {
      const command = {
        ...imageModelRequest(resolved),
        description: description.trim(),
        referenceAssetIds: await refs.prepare(),
      }
      const beforeSubmit = async () => {
        await runtime.entityStore.waitForImageEntityWrites?.(kind, entityId)
        const current = imageTargets(runtime, kind, entityId, t).find(({ slot }) => slot === target.slot)
        if (!current || current.blocked || (current.required ?? []).map(({ assetId }) => assetId).join() !== locked.map(({ assetId }) => assetId).join()) {
          throw new Error(current?.blocked ?? t('entity.cardGrid.referenceChanged'))
        }
      }
      if (target.kind === 'three_view') {
        await jobs.createLookJob({ ...command, characterId: entityId, kind: target.kind }, beforeSubmit)
      } else {
        await jobs.createEntityJob({ ...command, entityId, kind: target.kind }, beforeSubmit)
      }
      onClose()
    } catch (error) {
      setFailure(error instanceof Error ? errorText(error, t) : t('production.nodes.genFailed'))
    } finally {
      pending.current = false
      setSubmitting(false)
    }
  }

  return (
    <>
      <Dialog open={!showEditor} onOpenChange={(open) => { if (!open) leave(onClose) }}>
        <DialogContent
          aria-label={t('entity.cardGrid.advancedImage')}
          data-dl-mention-aux=""
          className="dark flex h-[min(90dvh,52rem)] w-[min(94vw,75rem)] max-w-none flex-col gap-3 rounded-none bg-transparent p-0 text-white shadow-none ring-0"
          overlayClassName="bg-black/80"
          finalFocus={() => showEditor ? false : trigger ?? false}
        >
          <header className="flex min-w-0 items-center gap-2 pr-2">
            <DialogTitle className="shrink-0">{t('entity.cardGrid.advancedImage')}</DialogTitle>
            <span className="truncate text-sm text-white/65">{name}</span>
            {targets.length > 1 ? (
              <Select
                items={targets.map(({ slot, label }) => ({ value: slot, label }))}
                value={target.slot}
                disabled={disabled}
                onValueChange={(slot) => { if (slot !== null && slot !== target.slot) leave(() => onSlotChange(slot)) }}
              >
                <SelectTrigger aria-label={t('entity.cardGrid.imageTarget')} size="sm" className="ml-auto">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>{targets.map(({ slot, label }) => <SelectItem key={slot} value={slot}>{label}</SelectItem>)}</SelectContent>
              </Select>
            ) : <span className="ml-auto shrink-0 text-xs text-white/65">{target.label}</span>}
          </header>
          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl bg-black/35 px-3 sm:px-14">
            {imageUrl ? (
              <img
                src={imageUrl}
                alt={previewItem?.kind === 'asset' ? previewItem.image.title : file?.name ?? `${name} · ${target.label}`}
                className="size-full object-contain"
                draggable={false}
              />
            ) : (
              <div className="flex flex-col items-center gap-3 text-sm text-white/60">
                <ImageSquare className="size-8" aria-hidden />
                {t('entity.cardGrid.noCurrentImage')}
                {limit > locked.length && (
                  <Button size="sm" variant="outline" disabled={disabled} onClick={refs.openPicker}>
                    <Plus data-icon="inline-start" aria-hidden />
                    {t('production.nodes.addReference')}
                  </Button>
                )}
              </div>
            )}
            <div className="absolute right-2 top-2 flex flex-col gap-1.5">
              <PreviewIconButton label={t('common.close')} disabled={submitting} onClick={() => leave(onClose)}><X /></PreviewIconButton>
              {edit && <PreviewIconButton label={t('production.nodes.editImage')} disabled={disabled} onClick={() => setEditing(true)}><PencilSimple /></PreviewIconButton>}
              {previewItem && target.assetId && (
                <PreviewIconButton label={t('entity.cardGrid.currentImage')} disabled={disabled} onClick={() => setPreview(undefined)}><ImageSquare /></PreviewIconButton>
              )}
              {previewIndex >= locked.length && previewIndex >= 0 && (
                <>
                  <PreviewIconButton label={t('entity.cardGrid.moveReferenceEarlier')} disabled={disabled || previewIndex === locked.length} onClick={() => refs.move(previewIndex, -1)}><ArrowLeft /></PreviewIconButton>
                  <PreviewIconButton label={t('entity.cardGrid.moveReferenceLater')} disabled={disabled || previewIndex === refs.items.length - 1} onClick={() => refs.move(previewIndex, 1)}><ArrowRight /></PreviewIconButton>
                </>
              )}
            </div>
          </div>
          <div className="mx-auto flex w-full max-w-xl shrink-0 flex-col gap-0.5 rounded-2xl border border-border/70 bg-card/90 p-1.5 text-card-foreground backdrop-blur-xl">
            <OverlayTextarea
              aria-label={t('entity.cardGrid.imageDescription')}
              placeholder={t('entity.cardGrid.imageDescriptionPlaceholder')}
              value={description}
              onChange={(event) => { setDescription(event.target.value); setOrderChanged(false) }}
              maxLength={imageGenerationDescriptionMaxLength}
              disabled={disabled}
              rows={3}
              className="field-sizing-fixed h-[4.75rem] resize-none py-1.5 pr-3 text-[13px] leading-5 md:text-[13px]"
            />
            {refs.attachments}
            {(failure || message) && <p role="alert" className="px-2 text-xs text-destructive">{failure ?? message}</p>}
            {orderChanged && <p role="status" className="px-2 text-xs text-muted-foreground">{t('entity.cardGrid.referenceOrderChanged')}</p>}
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 px-1 py-0.5">
              {refs.action}
              {limit > 0 && <span className="text-xs tabular-nums text-muted-foreground" aria-label={t('production.nodes.referenceImages')}>{refs.items.length}/{limit}</span>}
              <ImageModelControl
                providers={providers} defaultProvider={defaultProvider} selection={selection}
                onChange={setModel} disabled={disabled} showModelName searchable className="ml-auto [&_button]:max-w-full"
              />
              <Button type="button" size="sm" variant="accent" disabled={!canGenerate} aria-busy={submitting} onClick={() => void submit()}>
                {submitting
                  ? <CircleNotch aria-hidden className="motion-safe:animate-spin" />
                  : <Sparkle aria-hidden weight="fill" />}
                {t(submitting ? 'production.nodes.generating' : 'entity.cardGrid.generate')}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      {showEditor && edit(() => setEditing(false), onClose)}
      <AlertDialog open={discard !== undefined} onOpenChange={(open) => { if (!open) setDiscard(undefined) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('entity.cardGrid.discardImageDraft')}</AlertDialogTitle>
            <AlertDialogDescription>{t('entity.cardGrid.discardImageDraftDetail')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => discard?.action()}>{t('entity.cardGrid.discardImageDraftAction')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
