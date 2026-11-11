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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslation } from '@/i18n/index.js'
import { shotSettingLabel } from './shot-settings-labels.js'
import { useAppRuntime } from '../runtime.js'
import type { VideoGenProviderDto } from '../videogen/api.js'
import type { VideoBrief } from '../videogen/brief.js'

export type VideoGenDialogInput = {
  prompt: string
  durationSec: number
  resolution: string
  aspectRatio: string
  provider?: string
}

/** Short display names for provider ids; unknown ids render as-is. */
const PROVIDER_LABELS: Record<string, string> = {
  seedance: 'Seedance',
  'kling-video': 'Kling 4.0',
  veo: 'Veo',
  'minimax-video': 'MiniMax',
}

/**
 * The 生成视频 form: a materials list (the structured brief the server-side
 * composer weaves into the final prompt — characters, location, camera terms,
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
  const [providerId, setProviderId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
    setProviderId(defaultProvider ?? providers[0]?.id ?? '')
    setSubmitting(false)
    setError(null)
    // 切语言重播种子:t 引用稳定,真正随语言变的是 i18n.language。
  }, [open, shot, providers, defaultProvider, entityStore, t, i18n.language])

  const provider =
    providers.find((item) => item.id === providerId) ??
    providers.find((item) => item.id === defaultProvider) ??
    providers[0]
  const caps = provider?.capabilities

  // Snap the raw selections onto what the provider actually accepts.
  const resolutionOptions = caps?.resolutions ?? []
  const resolution = resolutionOptions.includes(resolutionRaw)
    ? resolutionRaw
    : (resolutionOptions[0] ?? '720p')
  const ratioOptions = caps?.aspectRatios ?? []
  const aspectRatio = ratioOptions.includes(aspectRatioRaw)
    ? aspectRatioRaw
    : (ratioOptions[0] ?? '16:9')
  const durationRange = caps?.durationRange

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
    Boolean(shot.assetId) || brief.location !== null || brief.characters.length > 0 || cameraTerms.length > 0

  const submit = async () => {
    if (submitting || prompt.trim() === '') return
    setSubmitting(true)
    setError(null)
    try {
      await onGenerate({
        prompt: prompt.trim(),
        durationSec: durationRange
          ? Math.min(durationRange[1], Math.max(durationRange[0], Math.round(durationSec)))
          : durationSec,
        resolution,
        aspectRatio,
        ...(provider ? { provider: provider.id } : {}),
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
                {brief.location && (
                  <Badge variant="secondary">
                    {t('media.videoGen.locationBadge', { name: brief.location.name })}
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
              <Input
                aria-label={t('media.videoGen.duration')}
                type="number"
                min={durationRange?.[0] ?? 1}
                max={durationRange?.[1] ?? 60}
                step={1}
                value={durationSec}
                onChange={(event) => setDurationSec(Number(event.target.value))}
              />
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
                      {option}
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

          {providers.length > 1 && (
            <label className="flex flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">{t('media.videoGen.provider')}</span>
              <Select
                // Base UI 的 Select.Value 只从 items 解析 label;value=id 的
                // 选择必须传 items,否则触发器显示 seedance 这样的原始 id。
                items={providers.map((item) => ({
                  value: item.id,
                  label: PROVIDER_LABELS[item.id] ?? item.id,
                }))}
                value={provider?.id ?? ''}
                onValueChange={(next) => setProviderId(next ?? '')}
              >                <SelectTrigger aria-label={t('media.videoGen.provider')} size="sm" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  {providers.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {PROVIDER_LABELS[item.id] ?? item.id}
                    </SelectItem>
                  ))}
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
          <Button size="sm" disabled={submitting || prompt.trim() === ''} onClick={() => void submit()}>
            {submitting ? t('media.videoGen.submitting') : t('media.videoGen.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
