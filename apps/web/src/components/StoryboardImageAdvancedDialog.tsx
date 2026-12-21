import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CircleNotch, ImageSquare, Sparkle, X } from '@phosphor-icons/react'
import { collectStoryboardReferences, composePromptLanguage, imageGenerationDescriptionMaxLength, STORYBOARD_PROMPT_TEXT, type Character, type DramaContentLanguage, type ImageModelSelection, type Set as StoryboardSet, type Shot } from '@dreamloom/script-core'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { OverlayTextarea } from '@/components/ui/overlay-textarea'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error.js'
import { filterImageModels, imageModelMaxReferences, imageModelRequest, resolveImageModel } from '../imagegen/model-selection.js'
import { characterLookReferenceImage, type ReferenceImage } from '../imagegen/reference-catalog.js'
import { emptyCharacterLookReferences, useCharacterLookReferences } from '../imagegen/useCharacterLookReferences.js'
import type { ImageGenProviderDto } from '../imagegen/api.js'
import { ImageModelControl } from '../production/ImageModelControl.js'
import { useAppRuntime } from '../runtime.js'
import { useImageReferences, type ReferenceSelection } from './ImageEditReferences.js'
import { PreviewIconButton } from './PreviewControls.js'

export function StoryboardImageAdvancedDialog({ shot, prompt, set, characters, contentLanguage, providers, defaultProvider, onClose, onSubmit }: {
  shot: Shot
  prompt: string
  set: StoryboardSet | null
  characters: readonly Character[]
  contentLanguage: DramaContentLanguage
  providers: ImageGenProviderDto[]
  defaultProvider: string | null
  onClose(): void
  onSubmit(input: { prompt: string; referenceAssetIds: string[]; references: string[]; provider?: string; model?: string }): Promise<void>
}) {
  const runtime = useAppRuntime()
  const { t } = useTranslation()
  const [description, setDescription] = useState(prompt.slice(0, imageGenerationDescriptionMaxLength))
  const [model, setModel] = useState<ImageModelSelection>()
  const [preview, setPreview] = useState<ReferenceSelection>()
  const [fileUrl, setFileUrl] = useState<string>()
  const [submitting, setSubmitting] = useState(false)
  const [orderChanged, setOrderChanged] = useState(false)
  const [failure, setFailure] = useState<string>()
  const [discard, setDiscard] = useState(false)
  const pending = useRef(false)
  const supported = filterImageModels(providers, (capabilities) => capabilities.modes.includes('image_to_image') && capabilities.maxReferences > 0)
  const selection = model ?? (shot.modelSelection && resolveImageModel(supported, defaultProvider, shot.modelSelection).available ? shot.modelSelection : undefined)
  const resolved = resolveImageModel(supported, defaultProvider, selection)
  const limit = imageModelMaxReferences(resolved)
  const stage = shot.stageReferenceAssetId ? {
    assetId: shot.stageReferenceAssetId, title: t('storyboard.card.stageReference'),
    promptLabel: STORYBOARD_PROMPT_TEXT[composePromptLanguage(contentLanguage)].stageReference,
    source: 'storyboard' as const, path: [],
  } : undefined
  const { data: lookReferences, loading } = useCharacterLookReferences(runtime.imageGen, runtime.entityStore, characters, emptyCharacterLookReferences)
  const asReferences = ({ ids, labels }: ReturnType<typeof collectStoryboardReferences>): ReferenceImage[] => ids.map((assetId, index) => ({
    assetId, title: labels[index] ?? t('production.nodes.referenceImage'), source: 'storyboard', path: [],
  }))
  const candidates: ReferenceImage[] = loading ? [] : [
    ...(shot.assetId ? [{ assetId: shot.assetId, title: t('entity.cardGrid.currentImage'), source: 'storyboard' as const, path: [] }] : []),
    ...asReferences(collectStoryboardReferences(set, [], Infinity, contentLanguage)),
    ...characters.flatMap((character) => {
      const composite = characterLookReferenceImage(character, lookReferences.references, contentLanguage, t)
      return composite ? [composite] : asReferences(collectStoryboardReferences(null, [character], Infinity, contentLanguage))
    }),
  ]
  const unique = new Map<string, ReferenceImage>()
  const unavailable = new Set(lookReferences.unavailableAssetIds)
  for (const reference of candidates) {
    if (reference.assetId !== stage?.assetId && !unique.has(reference.assetId) && !unavailable.has(reference.assetId)) unique.set(reference.assetId, reference)
  }
  const initial = [...unique.values()].slice(0, Math.max(0, limit - (stage ? 1 : 0)))
  const isPreviewed = (item: ReferenceSelection) => item.kind === 'file'
    ? preview?.kind === 'file' && item.file === preview.file
    : preview?.kind === 'asset' && item.image.assetId === preview.image.assetId
  const refs = useImageReferences({ kind: 'storyboard', shotId: shot.id, assetId: '' }, limit, submitting || loading, {
    initial, locked: stage ? [stage] : [], onPreview: setPreview, onOrderChange: () => setOrderChanged(true), active: isPreviewed,
    characterLookReferences: lookReferences,
    contextLabel: [runtime.dramaName, t('agent.resources.shotLabel', { order: shot.order + 1 })].filter(Boolean).join(' · '),
  })
  const previewIndex = refs.items.findIndex(isPreviewed)
  const previewItem = refs.items[previewIndex]
  const file = previewItem?.kind === 'file' ? previewItem.file : undefined
  const previewId = previewItem?.kind === 'asset' ? previewItem.image.assetId : shot.assetId ?? stage?.assetId
  const imageUrl = file ? fileUrl : previewId ? runtime.assetStore.url(previewId) : undefined
  const message = !resolved.available ? t('entity.cardGrid.noReferenceModel')
    : refs.overLimit ? t('production.nodes.referenceLimit', { count: limit }) : undefined
  const dirty = description !== prompt.slice(0, imageGenerationDescriptionMaxLength) || refs.changed || model !== undefined

  useEffect(() => {
    if (!file) { setFileUrl(undefined); return }
    const url = URL.createObjectURL(file)
    setFileUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const leave = () => {
    if (pending.current || refs.isOpen) return
    if (dirty) setDiscard(true)
    else onClose()
  }
  const submit = async () => {
    if (pending.current || loading || message || refs.items.length === 0) return
    pending.current = true
    setSubmitting(true)
    setFailure(undefined)
    try {
      const referenceAssetIds = [...(stage ? [stage.assetId] : []), ...await refs.prepare()]
      await onSubmit({
        ...imageModelRequest(resolved), prompt: description.trim(), referenceAssetIds,
        references: refs.items.map((item) => item.kind === 'asset' ? item.image.promptLabel ?? item.image.title : item.file.name),
      })
      onClose()
    } catch (error) {
      setFailure(error instanceof Error ? errorText(error, t) : t('production.nodes.genFailed'))
    } finally {
      pending.current = false
      setSubmitting(false)
    }
  }

  return <>
    <Dialog open onOpenChange={(open) => { if (!open) leave() }}>
      <DialogContent aria-label={t('entity.cardGrid.advancedImage')} className="dark flex h-[min(90dvh,52rem)] w-[min(94vw,75rem)] max-w-none flex-col gap-3 rounded-none bg-transparent p-0 text-white shadow-none ring-0" overlayClassName="bg-black/80">
        <header className="flex items-center gap-2 pr-2"><DialogTitle>{t('entity.cardGrid.advancedImage')}</DialogTitle><span className="text-sm text-white/65">{t('agent.resources.shotLabel', { order: shot.order + 1 })}</span></header>
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl bg-black/35 px-3 sm:px-14">
          {imageUrl ? <img src={imageUrl} alt={previewItem?.kind === 'asset' ? previewItem.image.title : file?.name ?? t('entity.cardGrid.currentImage')} className="size-full object-contain" draggable={false} /> : <div className="flex flex-col items-center gap-3 text-sm text-white/60"><ImageSquare className="size-8" aria-hidden />{t('entity.cardGrid.noCurrentImage')}<Button size="sm" variant="outline" disabled={submitting || loading || limit === 0} onClick={refs.openPicker}>{t('production.nodes.addReference')}</Button></div>}
          <div className="absolute right-2 top-2 flex flex-col gap-1.5">
            <PreviewIconButton label={t('common.close')} disabled={submitting} onClick={leave}><X /></PreviewIconButton>
            {previewItem && shot.assetId && <PreviewIconButton label={t('entity.cardGrid.currentImage')} disabled={submitting} onClick={() => setPreview(undefined)}><ImageSquare /></PreviewIconButton>}
            {previewIndex >= (stage ? 1 : 0) && <>
              <PreviewIconButton label={t('entity.cardGrid.moveReferenceEarlier')} disabled={submitting || previewIndex === (stage ? 1 : 0)} onClick={() => refs.move(previewIndex, -1)}><ArrowLeft /></PreviewIconButton>
              <PreviewIconButton label={t('entity.cardGrid.moveReferenceLater')} disabled={submitting || previewIndex === refs.items.length - 1} onClick={() => refs.move(previewIndex, 1)}><ArrowRight /></PreviewIconButton>
            </>}
          </div>
        </div>
        <div className="mx-auto flex w-full max-w-xl shrink-0 flex-col gap-0.5 rounded-2xl border border-border/70 bg-card/90 p-1.5 text-card-foreground backdrop-blur-xl">
          <OverlayTextarea aria-label={t('entity.cardGrid.imageDescription')} placeholder={t('entity.cardGrid.imageDescriptionPlaceholder')} value={description} onChange={(event) => { setDescription(event.target.value); setOrderChanged(false) }} maxLength={imageGenerationDescriptionMaxLength} disabled={submitting} rows={3} className="field-sizing-fixed h-[4.75rem] resize-none py-1.5 pr-3 text-[13px] leading-5 md:text-[13px]" />
          {refs.attachments}
          {(failure || message) && <p role="alert" className="px-2 text-xs text-destructive">{failure ?? message}</p>}
          {orderChanged && <p role="status" className="px-2 text-xs text-muted-foreground">{t('entity.cardGrid.referenceOrderChanged')}</p>}
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 px-1 py-0.5">
            {refs.action}{loading ? <span role="status" className="text-xs text-muted-foreground">{t('common.loading')}</span> : <span className="text-xs tabular-nums text-muted-foreground" aria-label={t('production.nodes.referenceImages')}>{refs.items.length}/{limit}</span>}
            <ImageModelControl providers={supported} defaultProvider={defaultProvider} selection={selection} onChange={setModel} disabled={submitting} showModelName searchable className="ml-auto [&_button]:max-w-full" />
            <Button type="button" size="sm" variant="accent" disabled={submitting || loading || !!message || refs.items.length === 0} aria-busy={submitting} onClick={() => void submit()}>{submitting ? <CircleNotch aria-hidden className="motion-safe:animate-spin" /> : <Sparkle aria-hidden weight="fill" />}{t(submitting ? 'production.nodes.generating' : 'entity.cardGrid.generate')}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
    <AlertDialog open={discard} onOpenChange={setDiscard}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{t('entity.cardGrid.discardImageDraft')}</AlertDialogTitle><AlertDialogDescription>{t('entity.cardGrid.discardImageDraftDetail')}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel><AlertDialogAction onClick={onClose}>{t('entity.cardGrid.discardImageDraftAction')}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </>
}
