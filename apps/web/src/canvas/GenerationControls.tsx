import { useContext, useEffect, useMemo, useState } from 'react'
import { ArrowsLeftRight, X } from '@phosphor-icons/react'
import type { CanvasCard } from '@dreamloom/script-core'
import { GenerateNodeButton } from '@/components/GenerateNodeButton'
import { defaultVideoDialogModel, videoDialogModelOptions } from '@/components/VideoGenDialog'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { createImageJob, getImageJob, listImageGenProviders, type ImageGenProvidersResponse } from '../imagegen/api.js'
import { ImageModelControl } from '../production/ImageModelControl.js'
import { useAppRuntime } from '../runtime.js'
import { createVideoJob, getVideoJob, listVideoGenProviders } from '../videogen/api.js'
import { cardAsset, outputKind, patchCard, type Cards } from './cards.js'
import { generationInputs, imageRequest, ratios, videoRequest } from './generation.js'
import { CanvasWrites } from './writes.js'

export function useCanvasModels() {
  const { imageGen, videoGen } = useAppRuntime()
  const [images, setImages] = useState<ImageGenProvidersResponse>({ providers: [], defaultProvider: null })
  const [videos, setVideos] = useState<Awaited<ReturnType<typeof listVideoGenProviders>>>({ providers: [], defaultProvider: null })
  useEffect(() => {
    let active = true
    if (imageGen) void listImageGenProviders(imageGen.baseUrl, imageGen.dramaId, imageGen.fetchFn)
      .then((result) => { if (active) setImages(result) }).catch(() => {})
    if (videoGen) void listVideoGenProviders(videoGen.baseUrl, videoGen.dramaId, videoGen.fetchFn)
      .then((result) => { if (active) setVideos(result) }).catch(() => {})
    return () => { active = false }
  }, [imageGen, videoGen])
  return useMemo(() => ({ images, videos }), [images, videos])
}

function OptionPicker({ label, value, options, change }: {
  label: string
  value: string
  options: { value: string; label: string }[]
  change(value: string): void
}) {
  return (
    <Select items={options} value={value} onValueChange={(next) => { if (next) change(next) }}>
      <SelectTrigger aria-label={label} size="sm" className="min-w-0 max-w-full rounded-full px-2 text-xs">
        <SelectValue className="truncate" />
      </SelectTrigger>
      <SelectContent>
        {options.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

function stringOptions(values: readonly string[]) {
  return values.map((value) => ({ label: value, value }))
}

export function GenerationControls({ card, cards, models }: {
  card: CanvasCard
  cards: Cards
  models: ReturnType<typeof useCanvasModels>
}) {
  const { t } = useTranslation()
  const { session, assetStore, videoGen, imageGen } = useAppRuntime()
  const track = useContext(CanvasWrites)
  const [submitting, setSubmitting] = useState(false)
  const [pollError, setPollError] = useState('')
  const { id, jobId } = card
  const video = card.kind === 'videoGen'
  const busy = submitting || !!jobId
  const inputs = generationInputs(card, cards)
  const image = imageRequest(card, inputs, models.images)
  const options = videoDialogModelOptions(models.videos.providers)
  const selected = card.videoModel
    ? options.find((option) => option.value === card.videoModel)
    : defaultVideoDialogModel(models.videos.providers, models.videos.defaultProvider, options)
  const caps = selected?.capabilities
  const request = caps && videoRequest(card, inputs, caps)
  const available = video ? !!selected : image.available
  const supported = video ? request?.supported : image.supported
  const issue = !available ? t('canvas.noModel') : inputs.missing ? t('canvas.missingInput')
    : !supported ? t('canvas.unsupported') : ''
  const patch = (changes: Partial<CanvasCard>) => patchCard(session, id, changes)

  useEffect(() => {
    const client = video ? videoGen : imageGen
    if (!jobId || !client) return
    const { baseUrl, dramaId, fetchFn } = client
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const job = await (video ? getVideoJob : getImageJob)(baseUrl, dramaId, jobId!, fetchFn)
        if (!active || session.getCanvasCards()[id]?.jobId !== jobId) return
        setPollError('')
        if (job.status === 'succeeded' || job.status === 'failed') {
          const assetId = job.assetIds?.[0]
          patchCard(session, id, job.status === 'succeeded' && assetId
            ? { jobId: undefined, assetId, error: undefined }
            : { jobId: undefined, error: job.error?.message ?? t('common.error') })
          return
        }
      } catch (error) {
        if (!active) return
        if (error instanceof Error && 'status' in error && error.status === 404) {
          patchCard(session, id, { jobId: undefined, error: errorText(error, t) })
          return
        }
        setPollError(errorText(error, t))
      }
      timer = setTimeout(poll, 2000)
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [id, jobId, session, video, videoGen, imageGen, t])

  async function generate() {
    if (busy || issue || !inputs.prompt) return
    setSubmitting(true)
    try {
      const job = video && videoGen && selected && request
        ? await createVideoJob(videoGen.baseUrl, videoGen.dramaId, {
          ...request.body, provider: selected.provider.id, ...(selected.model && { model: selected.model }),
        }, videoGen.fetchFn)
        : !video && imageGen ? await createImageJob(imageGen.baseUrl, imageGen.dramaId, image.body, imageGen.fetchFn) : null
      if (job) patch({ jobId: job.id, error: undefined })
    } catch (error) {
      patch({ error: errorText(error, t) })
    } finally {
      setSubmitting(false)
    }
  }

  const sources = card.inputs.flatMap((key) => cards[key] ?? [])
  const frames = sources.filter((source) => outputKind(source.kind) === 'image')
  const durations = caps && (caps.durationOptions?.length ? caps.durationOptions
    : Array.from({ length: caps.durationRange[1] - caps.durationRange[0] + 1 }, (_, index) => index + caps.durationRange[0]))
  return (
    <div className="nodrag nopan nowheel space-y-2 p-3">
      {!!sources.length && (
        <div className="flex flex-wrap items-center gap-1">
          {sources.map((source) => {
            const asset = cardAsset(source, cards)
            const index = frames.indexOf(source)
            const label = video && request?.frames && index >= 0
              ? t(index === 0 ? 'canvas.firstFrame' : 'canvas.lastFrame')
              : source.name || source.text || t(`canvas.${source.kind}`)
            return (
              <button type="button" key={source.id} title={label}
                aria-label={t('production.nodes.removeReference', { name: label })}
                className="flex max-w-36 items-center gap-1 rounded-lg bg-muted p-1 text-xs hover:bg-accent"
                onClick={() => patch({ inputs: card.inputs.filter((key) => key !== source.id) })}>
                {asset && index >= 0 && <img className="size-7 rounded object-cover" src={assetStore.url(asset)} alt="" />}
                <span className="truncate">{label}</span><X className="size-3 shrink-0" />
              </button>
            )
          })}
          {video && request?.frames && frames.length === 2 && (
            <IconTooltipButton label={t('canvas.swapFrames')} onClick={() => {
              const reversed = [...frames].reverse()
              patch({ inputs: sources.map((source) => reversed[frames.indexOf(source)]?.id ?? source.id) })
            }}><ArrowsLeftRight /></IconTooltipButton>
          )}
        </div>
      )}
      <textarea aria-label={t('media.videoGen.promptLabel')} placeholder={t('canvas.prompt')} rows={3}
        className="block w-full resize-none bg-transparent px-1 text-sm leading-5 outline-none placeholder:text-muted-foreground"
        value={card.text ?? ''} onChange={(event) => patch({ text: event.target.value })} />
      {video && !!options.length && (
        <OptionPicker label={t('production.shootSettings.modelHeading')} value={selected?.value ?? ''}
          options={options.map((option) => ({
            value: option.value, label: [...new Set([option.provider.label ?? option.provider.id, option.label].filter(Boolean))].join(' · '),
          }))} change={(videoModel) => patch({ videoModel })} />
      )}
      <div className="flex min-w-0 items-center gap-1.5">
        {!video && (
          <ImageModelControl providers={models.images.providers} defaultProvider={models.images.defaultProvider}
            selection={image.selection} showModelName searchable className="min-w-0 max-w-48"
            onChange={(imageModel) => patch({ imageModel })} />
        )}
        {(!video || request?.aspectRatio) && (
          <OptionPicker label={t('media.videoGen.aspectRatio')} value={video ? request!.aspectRatio! : image.ratio}
            options={stringOptions(video ? caps!.aspectRatios : ratios)} change={(aspectRatio) => patch({ aspectRatio })} />
        )}
        {video && caps && request?.resolution && (
          <OptionPicker label={t('media.videoGen.resolution')} value={request.resolution}
            options={stringOptions(caps.resolutions)} change={(resolution) => patch({ resolution })} />
        )}
        {video && request && durations && (
          <OptionPicker label={t('media.videoGen.duration')} value={String(request.durationSec)}
            options={durations.map((duration) => ({ value: String(duration), label: `${duration}s` }))}
            change={(value) => patch({ durationSec: Number(value) })} />
        )}
        <GenerateNodeButton label={t('media.videoGen.submit')} title={issue || t('media.videoGen.submit')}
          busy={busy} disabled={busy || !!issue || !inputs.prompt} glass={false} onClick={() => void track(generate())} />
      </div>
      {(pollError || card.error || issue) && (
        <p role="status" className="px-1 text-xs break-words text-muted-foreground">{pollError || card.error || issue}</p>
      )}
    </div>
  )
}
