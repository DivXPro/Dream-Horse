import { useEffect, useState } from 'react'
import { resolveInlineMentionText } from '@dreamloom/script-core'
import type { Shot } from '@dreamloom/script-core'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslation } from '@/i18n/index.js'
import { shotSettingLabel } from './shot-settings-labels.js'
import { useAppRuntime } from '../runtime.js'
import { videoDuration, type VideoGenCapabilitiesDto, type VideoGenProviderDto } from '../videogen/api.js'
import type { VideoBrief } from '../videogen/brief.js'

export type VideoGenDialogInput = {
  prompt: string
  durationSec: number
  resolution: string
  aspectRatio: string
  provider?: string
  model?: string
}

/** Short display names for provider ids; unknown ids render as-is. */
const PROVIDER_LABELS: Record<string, string> = {
  seedance: 'Seedance',
  'kling-video': 'Kling 4.0',
  veo: 'Veo',
  'minimax-video': 'MiniMax',
  happywan: 'HappyWan',
  pixverse: 'PixVerse',
  runway: 'Runway',
}

type VideoDialogModelOption = {
  value: string
  provider: VideoGenProviderDto
  model: string | null
  label: string | null
  capabilities: VideoGenCapabilitiesDto
  providerDefault: boolean
}

function videoDialogProviderLabel(provider: VideoGenProviderDto): string {
  return provider.label ?? PROVIDER_LABELS[provider.id] ?? provider.id
}

export function videoDialogModelOptions(providers: readonly VideoGenProviderDto[]): VideoDialogModelOption[] {
  return providers.flatMap<VideoDialogModelOption>((provider) => {
    if (provider.models !== undefined) {
      return provider.models.filter((model) => !model.capabilities.minReferenceVideos).map((model) => ({
        value: JSON.stringify([provider.id, model.id]),
        provider,
        model: model.id,
        label: model.label,
        capabilities: model.capabilities,
        providerDefault: model.id === provider.defaultModel,
      }))
    }
    const legacy = (provider.modelModes ?? [])
      .filter((mode) => mode.available && mode.model !== null)
      .map((mode) => ({
        value: JSON.stringify([provider.id, mode.id]),
        provider,
        model: mode.model,
        label: mode.label,
        capabilities: mode.capabilities,
        providerDefault: mode.id === 'standard',
      }))
    if (legacy.length > 0) return legacy
    return [{
      value: JSON.stringify([provider.id, null]),
      provider,
      model: null,
      label: null,
      capabilities: provider.capabilities,
      providerDefault: true,
    }]
  })
}

export function defaultVideoDialogModel(
  providers: readonly VideoGenProviderDto[],
  defaultProvider: string | null,
  options: readonly VideoDialogModelOption[],
): VideoDialogModelOption | undefined {
  const provider = providers.find((item) => item.id === defaultProvider) ?? providers[0]
  if (!provider) return undefined
  const providerOptions = options.filter((option) => option.provider.id === provider.id)
  return providerOptions.find((option) => option.providerDefault) ?? providerOptions[0] ?? options[0]
}

/**
 * The 生成视频 form: a materials list (the structured brief the server-side
 * composer weaves into the final prompt — characters, set, camera terms,
 * storyboard frame), then the prompt (seeded from the shot's description +
 * camera movement), duration, resolution and aspect ratio — option lists come
 * from the selected provider's advertised capabilities, and the provider
 * select only appears when more than one is configured. Submission delegates
 * to `onGenerate`; the dialog stays open with the server's error message when
 * it fails.
 */
export function VideoGenDialog({
  open,
  onOpenChange,
  shot,
  brief,
  providers,
  defaultProvider,
  onGenerate,
}: {
  open: boolean
  onOpenChange(open: boolean): void
  shot: Shot
  brief: VideoBrief
  providers: VideoGenProviderDto[]
  defaultProvider: string | null
  onGenerate(input: VideoGenDialogInput): Promise<void>
}) {
  const { assetStore, entityStore } = useAppRuntime()
  const { t, i18n } = useTranslation()
  const [prompt, setPrompt] = useState('')
  const [durationSec, setDurationSec] = useState(5)
  const [resolutionRaw, setResolutionRaw] = useState('720p')
  const [aspectRatioRaw, setAspectRatioRaw] = useState('16:9')
  const [modelValue, setModelValue] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const modelOptions = videoDialogModelOptions(providers)
  const defaultModel = defaultVideoDialogModel(providers, defaultProvider, modelOptions)

  // Seed fields each time the dialog opens (a fresh attempt, not a resume).
  useEffect(() => {
    if (!open) return
    const description = resolveInlineMentionText(shot.description, shot.mentions, entityStore, {
      missingCharacter: 'skip',
    })
    const movementPrefix = shot.movement ? t('media.videoGen.movementShot', { movement: shot.movement }) : ''
    setPrompt(
      [movementPrefix, description].filter(Boolean).join(t('media.videoGen.promptSeparator')),
    )
    setDurationSec(5)
    setResolutionRaw('720p')
    setAspectRatioRaw('16:9')
    setModelValue(defaultModel?.value ?? '')
    setSubmitting(false)
    setError(null)
    // 切语言重播种子:t 引用稳定,真正随语言变的是 i18n.language。
  }, [open, shot, providers, defaultProvider, defaultModel?.value, entityStore, t, i18n.language])

  const selectedModel = modelOptions.find((option) => option.value === modelValue) ?? defaultModel
  const provider = selectedModel?.provider
  const caps = selectedModel?.capabilities
  const canSubmit = !submitting && prompt.trim() !== '' && (providers.length === 0 || selectedModel !== undefined)

  // Snap the raw selections onto what the provider actually accepts.
  const resolutionOptions = caps?.resolutions ?? []
  const resolution = resolutionOptions.includes(resolutionRaw)
    ? resolutionRaw
    : (resolutionOptions.find((option) => option === '768p') ?? resolutionOptions[0] ?? '720p')
  const ratioOptions = caps?.aspectRatios ?? []
  const aspectRatio = ratioOptions.includes(aspectRatioRaw)
    ? aspectRatioRaw
    : (ratioOptions[0] ?? '16:9')
  const durationRange = caps?.durationRange
  const selectedDuration = videoDuration(durationSec, caps)

  // Materials the composer will use (Laper-style: the client ships structure,
  // the server writes the final prompt). Camera chips mirror the card's tags;
  // stored canonical values map to locale labels for display only — the brief
  // payload keeps them verbatim.
  const cameraTerms = (
    [
      { key: 'framing', value: brief.camera.framing },
      { key: 'angle', value: brief.camera.angle },
      { key: 'movement', value: brief.camera.movement },
      { key: 'lens', value: brief.camera.lens },
    ] as const
  ).filter(
    (term): term is { key: (typeof term)['key']; value: string } =>
      typeof term.value === 'string' && term.value !== '',
  )
  const hasMaterials =
    Boolean(shot.assetId) || brief.set !== null || brief.characters.length > 0 || cameraTerms.length > 0

  const submit = async () => {
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    try {
      await onGenerate({
        prompt: prompt.trim(),
        durationSec: selectedDuration,
        resolution,
        aspectRatio,
        ...(provider ? { provider: provider.id } : {}),
        ...(selectedModel?.model ? { model: selectedModel.model } : {}),
      })
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="video-gen-dialog">
        <DialogHeader>
          <DialogTitle>{t('media.videoGen.title')}</DialogTitle>
          <DialogDescription>
            {shot.assetId
              ? t('media.videoGen.withFrame')
              : t('media.videoGen.textOnly')}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          {/* materials the server-side composer weaves into the final prompt */}
          <div data-testid="video-gen-materials" className="flex flex-col gap-1.5">
            <span className="text-xs text-muted-foreground">{t('media.videoGen.materials')}</span>
            {hasMaterials ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {shot.assetId && <Badge variant="secondary">{t('media.videoGen.frameBadge')}</Badge>}
                {brief.set && (
                  <Badge variant="secondary">
                    {t('media.videoGen.setBadge', { name: brief.set.name })}
                  </Badge>
                )}
                {brief.characters.map((character) => (
                  <Badge key={character.name} variant="secondary" className="gap-1">
                    {character.avatarAssetId && (
                      <img
                        src={assetStore.url(character.avatarAssetId)}
                        alt={character.name}
                        className="h-4 w-4 rounded-full object-cover"
                      />
                    )}
                    {character.name}
                  </Badge>
                ))}
                {cameraTerms.map((term) => (
                  <Badge key={term.value} variant="outline">
                    {shotSettingLabel(term.key, term.value, t)}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {t('media.videoGen.noMaterials')}
              </p>
            )}
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-muted-foreground">{t('media.videoGen.promptLabel')}</span>
            <Textarea
              aria-label={t('media.videoGen.promptLabel')}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={t('media.videoGen.promptPlaceholder')}
            />
          </label>

          <div className="flex gap-2.5">
            <label className="flex w-24 shrink-0 flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">{t('media.videoGen.duration')}</span>
              {caps?.durationOptions ? (
                <Select value={String(selectedDuration)} onValueChange={(next) => next && setDurationSec(Number(next))}>
                  <SelectTrigger aria-label={t('media.videoGen.duration')} size="sm" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    {caps.durationOptions.map((seconds) => (
                      <SelectItem key={seconds} value={String(seconds)}>{seconds}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  aria-label={t('media.videoGen.duration')}
                  type="number"
                  min={durationRange?.[0] ?? 1}
                  max={durationRange?.[1] ?? 60}
                  step={1}
                  value={durationSec}
                  onChange={(event) => setDurationSec(Number(event.target.value))}
                />
              )}
            </label>
            <label className="flex flex-1 flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">{t('media.videoGen.resolution')}</span>
              <Select value={resolution} onValueChange={(next) => setResolutionRaw(next ?? '720p')}>
                <SelectTrigger aria-label={t('media.videoGen.resolution')} size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  {resolutionOptions.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option === '2k' ? '2K' : option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="flex flex-1 flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">{t('media.videoGen.aspectRatio')}</span>
              <Select value={aspectRatio} onValueChange={(next) => setAspectRatioRaw(next ?? '16:9')}>
                <SelectTrigger aria-label={t('media.videoGen.aspectRatio')} size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  {ratioOptions.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          </div>

          {(modelOptions.length > 1 || modelOptions.some((option) => option.provider.models !== undefined)) && (
            <label className="flex flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">{t('production.shootSettings.modelHeading')}</span>
              <Select
                items={modelOptions.map((option) => ({
                  value: option.value,
                  label: option.label ?? t('production.shootSettings.providerDefaultModel'),
                }))}
                value={selectedModel?.value ?? ''}
                onValueChange={(next) => setModelValue(next ?? '')}
              >
                <SelectTrigger aria-label={t('agent.chat.chooseModel')} size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  {providers.map((item) => {
                    const options = modelOptions.filter((option) => option.provider.id === item.id)
                    if (options.length === 0) return null
                    return (
                      <SelectGroup key={item.id}>
                        <SelectLabel>{videoDialogProviderLabel(item)}</SelectLabel>
                        {options.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label ?? t('production.shootSettings.providerDefaultModel')}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    )
                  })}
                </SelectContent>
              </Select>
            </label>
          )}

          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>

        <DialogFooter>
          <DialogClose size="sm">{t('common.cancel')}</DialogClose>
          <Button size="sm" disabled={!canSubmit} onClick={() => void submit()}>
            {submitting ? t('media.videoGen.submitting') : t('media.videoGen.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
