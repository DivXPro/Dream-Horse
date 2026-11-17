import type { TFunction } from 'i18next'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CaretDown,
  Check,
  Globe,
  Pause,
  Play,
  Plus,
  SpeakerSlash,
  User,
} from '@phosphor-icons/react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslation } from '../i18n/index.js'
import { useAppRuntime } from '../runtime.js'
import {
  bindVideoVoice,
  createVideoVoice,
  getCharacterSubjectStatus,
  listPresetVoices,
  listVideoResources,
  retryVideoResource,
  selectPresetVoice,
  unbindVideoVoice,
  type CharacterSubjectState,
  type VideoPresetVoiceDto,
  type VideoResourceDto,
} from '../videogen/resources.js'
import { VoiceCaptureDialog } from './VoiceCaptureDialog.js'
import { cn } from '@/lib/utils'

const KLING_PROVIDER = 'kling-video'
const POLL_MS = 3000
const MAX_DESCRIPTION = 40
type SourceTab = 'preset' | 'custom'

function VoiceStatus({ resource }: { resource: VideoResourceDto }) {
  const { t } = useTranslation()
  if (resource.status === 'succeeded') return null
  return (
    <Badge variant={resource.status === 'failed' ? 'destructive' : 'outline'}>
      {t(`media.resources.status.${resource.status}`)}
    </Badge>
  )
}

function subjectStateLabel(state: CharacterSubjectState['state'], t: TFunction): string {
  switch (state) {
    case 'ready':
      return t('media.resources.subjectStatus.ready')
    case 'stale':
      return t('media.resources.subjectStatus.stale')
    case 'registering':
      return t('media.resources.subjectStatus.registering')
    case 'failed':
      return t('media.resources.subjectStatus.failed')
    default:
      return t('media.resources.subjectStatus.notRegistered')
  }
}

function subjectStateVariant(
  state: CharacterSubjectState['state'],
): 'secondary' | 'destructive' | 'outline' {
  return state === 'ready' ? 'secondary' : state === 'failed' ? 'destructive' : 'outline'
}

function subjectReason(
  status: CharacterSubjectState,
  t: TFunction,
): string | null {
  if (status.reason === 'provider_unavailable') return t('media.resources.subjectStatus.providerUnavailable')
  if (status.reason === 'no_look') return t('media.resources.subjectStatus.noLook')
  if (status.reason === 'no_images' || status.reason === 'needs_two_images') {
    return t('media.resources.subjectStatus.needsImages')
  }
  if (status.state === 'failed') return status.error?.message ?? t('media.resources.subjectStatus.failed')
  return null
}

function PreviewButton({
  name,
  playing,
  className,
  onClick,
}: {
  name: string
  playing: boolean
  className?: string
  onClick: () => void
}) {
  const { t } = useTranslation()
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className={className}
      aria-label={playing
        ? `${t('media.resources.pausePreview')} ${name}`
        : `${t('media.resources.playPreview')} ${name}`}
      aria-pressed={playing}
      onClick={onClick}
    >
      {playing ? <Pause weight="fill" /> : <Play weight="fill" />}
    </Button>
  )
}

function VoiceOption({
  name,
  description,
  selected,
  disabled,
  playing,
  previewAvailable,
  resource,
  onSelect,
  onPreview,
}: {
  name: string
  description: string
  selected: boolean
  disabled?: boolean
  playing: boolean
  previewAvailable: boolean
  resource?: VideoResourceDto
  onSelect: () => void
  onPreview: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className={cn(
      'flex min-w-0 items-start gap-1 rounded-lg transition-colors',
      selected && 'bg-muted/70',
    )}>
      <button
        type="button"
        aria-pressed={selected}
        disabled={disabled}
        className="flex min-w-0 flex-1 items-start gap-3 rounded-md p-2 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:bg-transparent"
        onClick={onSelect}
      >
        <span className={cn(
          'mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border transition-colors',
          selected
            ? 'border-foreground bg-foreground text-background'
            : 'border-muted-foreground/40',
        )}>
          {selected && <Check className="size-3" weight="bold" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-xs font-medium">{name}</span>
            {resource && <VoiceStatus resource={resource} />}
          </span>
          <span className="mt-1 line-clamp-2 block text-[10px] leading-relaxed text-muted-foreground">
            {description}
          </span>
        </span>
      </button>
      {previewAvailable && (
        <PreviewButton
          name={name}
          playing={playing}
          className="mt-1 shrink-0"
          onClick={onPreview}
        />
      )}
      {selected && (
        <span className="sr-only">{t('media.resources.defaultVoice')}</span>
      )}
    </div>
  )
}

export function CharacterVoice({
  characterId,
  characterName,
}: {
  characterId: string
  characterName: string
}) {
  const { videoGen, assetStore } = useAppRuntime()
  const { t } = useTranslation()
  const [presets, setPresets] = useState<VideoPresetVoiceDto[]>([])
  const [resources, setResources] = useState<VideoResourceDto[]>([])
  const [subjectState, setSubjectState] = useState<CharacterSubjectState | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [sourceTab, setSourceTab] = useState<SourceTab>('preset')
  const [captureOpen, setCaptureOpen] = useState(false)
  const [previewing, setPreviewing] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const mounted = useRef(true)

  const refresh = useCallback(async () => {
    if (!videoGen) return
    try {
      const [nextResources, nextPresets, nextSubject] = await Promise.all([
        listVideoResources(
          videoGen.baseUrl,
          videoGen.dramaId,
          { kind: 'voice', characterId },
          videoGen.fetchFn,
        ),
        listPresetVoices(
          videoGen.baseUrl,
          videoGen.dramaId,
          KLING_PROVIDER,
          1,
          100,
          videoGen.fetchFn,
        ),
        getCharacterSubjectStatus(
          videoGen.baseUrl,
          videoGen.dramaId,
          characterId,
          KLING_PROVIDER,
          videoGen.fetchFn,
        ).catch(() => null),
      ])
      if (!mounted.current) return
      setResources(nextResources)
      setPresets(nextPresets.voices)
      if (nextSubject) setSubjectState(nextSubject)
      setError(null)
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [characterId, videoGen])

  const refreshResources = useCallback(async () => {
    if (!videoGen) return
    try {
      const [next, status] = await Promise.all([
        listVideoResources(
          videoGen.baseUrl,
          videoGen.dramaId,
          { kind: 'voice', characterId },
          videoGen.fetchFn,
        ),
        getCharacterSubjectStatus(
          videoGen.baseUrl,
          videoGen.dramaId,
          characterId,
          KLING_PROVIDER,
          videoGen.fetchFn,
        ).catch(() => null),
      ])
      if (!mounted.current) return
      setResources(next)
      if (status) setSubjectState(status)
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : String(err))
    }
  }, [characterId, videoGen])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const hasProcessing = resources.some(
    (resource) => resource.status === 'processing' || resource.status === 'queued',
  )
  const registering = subjectState?.state === 'registering'
  useEffect(() => {
    if (!hasProcessing && !registering) return
    const timer = setInterval(() => void refreshResources(), POLL_MS)
    return () => clearInterval(timer)
  }, [hasProcessing, registering, refreshResources])

  if (!videoGen) return null

  const currentVoice = resources.find((resource) => resource.isDefault)
  const customVoices = resources.filter((resource) => resource.origin === 'custom')
  const descriptionFor = (resource: VideoResourceDto) =>
    resource.description?.trim()
      || t(resource.origin === 'provider_preset'
        ? 'media.resources.officialVoiceDescription'
        : 'media.resources.customVoiceDescription')
  const currentPreviewUrl = currentVoice?.sampleAssetId
    ? assetStore.url(currentVoice.sampleAssetId)
    : undefined

  const stopPreview = () => {
    const audio = audioRef.current
    if (audio) {
      audio.pause()
      audio.currentTime = 0
    }
    setPreviewing(null)
  }

  const togglePreview = (key: string, src: string | undefined) => {
    if (!src) return
    const audio = audioRef.current
    if (!audio) return
    if (previewing === key) {
      stopPreview()
      return
    }
    audio.pause()
    audio.src = src
    audio.currentTime = 0
    setPreviewing(key)
    setError(null)
    void audio.play().catch(() => {
      setPreviewing(null)
      setError(t('media.resources.previewFailed'))
    })
  }

  const choosePreset = async (voiceId: string) => {
    const preset = presets.find((item) => item.id === voiceId)
    if (!preset || busy) return
    setBusy(true)
    setError(null)
    stopPreview()
    try {
      const selected = await selectPresetVoice(
        videoGen.baseUrl,
        videoGen.dramaId,
        KLING_PROVIDER,
        {
          voiceId: preset.id,
          name: preset.name,
          ...(preset.previewUrl ? { previewUrl: preset.previewUrl } : {}),
          characterId,
        },
        videoGen.fetchFn,
      )
      if (!mounted.current) return
      setLibraryOpen(false)
      setResources((previous) => [
        selected,
        ...previous
          .filter((resource) => resource.id !== selected.id)
          .map((resource) => ({ ...resource, isDefault: false })),
      ])
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const chooseCustom = async (resource: VideoResourceDto) => {
    if (busy || resource.status !== 'succeeded' || !resource.externalId) return
    setBusy(true)
    setError(null)
    stopPreview()
    try {
      const bound = await bindVideoVoice(
        videoGen.baseUrl,
        videoGen.dramaId,
        resource.id,
        characterId,
        videoGen.fetchFn,
      )
      if (!mounted.current) return
      setLibraryOpen(false)
      setResources((previous) => previous.map((item) => ({
        ...item,
        isDefault: item.id === bound.id,
      })))
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const clearVoice = async () => {
    if (!currentVoice || busy) return
    setBusy(true)
    setError(null)
    stopPreview()
    try {
      await unbindVideoVoice(
        videoGen.baseUrl,
        videoGen.dramaId,
        currentVoice.id,
        characterId,
        videoGen.fetchFn,
      )
      if (!mounted.current) return
      setResources((previous) => previous.map((resource) => ({
        ...resource,
        isDefault: false,
      })))
      setLibraryOpen(false)
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const createCustomVoice = async (input: {
    name: string
    description: string
    file: File
  }) => {
    const { assetId } = await assetStore.upload(input.file, 'reference_audio')
    const created = await createVideoVoice(
      videoGen.baseUrl,
      videoGen.dramaId,
      {
        provider: KLING_PROVIDER,
        name: input.name.slice(0, 20),
        description: input.description.slice(0, MAX_DESCRIPTION),
        characterId,
        audioAssetId: assetId,
      },
      videoGen.fetchFn,
    )
    if (!mounted.current) return
    setResources((previous) => [created, ...previous])
    setSourceTab('custom')
    setLibraryOpen(true)
  }

  const retrySubject = async () => {
    if (busy || !subjectState?.resourceId) return
    setBusy(true)
    setError(null)
    try {
      await retryVideoResource(
        videoGen.baseUrl,
        videoGen.dramaId,
        subjectState.resourceId,
        videoGen.fetchFn,
      )
      await refreshResources()
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const currentDescription = currentVoice
    ? descriptionFor(currentVoice)
    : t('media.resources.noVoiceHint')
  const reason = subjectState ? subjectReason(subjectState, t) : null
  const fieldLabel = currentVoice
    ? t('media.resources.currentVoice')
    : t('media.resources.voice')

  return (
    <>
      <Card data-testid="character-voice">
        <CardHeader>
          <CardTitle className="text-sm">{t('media.resources.voiceTitle')}</CardTitle>
          <CardDescription>{t('media.resources.voiceDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <Popover
            open={libraryOpen}
            onOpenChange={(open) => {
              setLibraryOpen(open)
              if (!open) stopPreview()
            }}
          >
            <div
              data-testid="voice-picker"
              data-empty={currentVoice ? undefined : ''}
              className={cn(
                'flex min-h-[72px] items-center gap-2 rounded-xl border p-3 transition-colors',
                currentVoice
                  ? 'border-border bg-muted/30'
                  : 'border-dashed border-muted-foreground/35 bg-transparent',
              )}
            >
              <PopoverTrigger
                disabled={loading}
                render={(
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
                    aria-label={`${t('media.resources.voiceTitle')}：${currentVoice?.name ?? t('media.resources.noVoice')}`}
                  />
                )}
              >
                <span className={cn(
                  'grid size-10 shrink-0 place-items-center rounded-full border bg-background text-muted-foreground',
                  !currentVoice && 'border-dashed',
                )}>
                  {currentVoice
                    ? <Globe className="size-[18px]" />
                    : <SpeakerSlash className="size-[18px]" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[10px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
                    {fieldLabel}
                  </span>
                  <span className="mt-1 flex min-w-0 items-center gap-2">
                    <span className={cn(
                      'truncate text-sm font-semibold',
                      !currentVoice && 'font-normal text-muted-foreground',
                    )}>
                      {currentVoice?.name ?? t('media.resources.noVoice')}
                    </span>
                    {currentVoice && (
                      <Badge variant={currentVoice.origin === 'provider_preset' ? 'secondary' : 'outline'}>
                        {currentVoice.origin === 'provider_preset'
                          ? t('media.resources.klingOfficial')
                          : t('media.resources.klingCreator')}
                      </Badge>
                    )}
                  </span>
                  <span className="mt-1 block truncate text-[11px] text-muted-foreground">
                    {currentDescription}
                  </span>
                </span>
              </PopoverTrigger>

              {currentPreviewUrl && (
                <PreviewButton
                  name={currentVoice?.name ?? characterName}
                  playing={previewing === currentVoice?.id}
                  onClick={() => togglePreview(currentVoice!.id, currentPreviewUrl)}
                />
              )}

              <PopoverTrigger
                disabled={loading}
                render={(
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={libraryOpen
                      ? t('media.resources.closeVoicePicker')
                      : t('media.resources.openVoicePicker')}
                  />
                )}
              >
                <CaretDown className={cn(
                  'transition-transform duration-200',
                  libraryOpen && 'rotate-180',
                )} />
              </PopoverTrigger>
            </div>

            <PopoverContent
              side="bottom"
              align="start"
              sideOffset={8}
              collisionAvoidance={{
                side: 'flip',
                align: 'shift',
                fallbackAxisSide: 'none',
              }}
              className="max-h-[min(70vh,36rem)] w-(--anchor-width) min-w-72 overflow-y-auto p-0"
            >
              <Tabs
                value={sourceTab}
                onValueChange={(value) => setSourceTab(value as SourceTab)}
                className="gap-0"
              >
                <div className="border-b p-1.5">
                  <button
                    type="button"
                    aria-pressed={!currentVoice}
                    disabled={busy}
                    className="flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                    onClick={() => {
                      if (!currentVoice) {
                        setLibraryOpen(false)
                        return
                      }
                      void clearVoice()
                    }}
                  >
                    <span className={cn(
                      'grid size-[18px] shrink-0 place-items-center rounded-full border',
                      !currentVoice
                        ? 'border-foreground bg-foreground text-background'
                        : 'border-muted-foreground/40',
                    )}>
                      {!currentVoice && <Check className="size-3" weight="bold" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-medium">{t('media.resources.noVoiceOption')}</span>
                      <span className="mt-0.5 block text-[10px] text-muted-foreground">
                        {t('media.resources.noVoiceOptionHint')}
                      </span>
                    </span>
                    <SpeakerSlash className="size-4 text-muted-foreground" />
                  </button>
                </div>

                <TabsList className="mx-2 mt-2 grid w-auto grid-cols-2">
                  <TabsTrigger value="preset">
                    <Globe />
                    {t('media.resources.systemVoices')}
                  </TabsTrigger>
                  <TabsTrigger value="custom">
                    <User />
                    {t('media.resources.customVoice')}
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="preset" className="px-2 pt-1 pb-2">
                  <div className="flex items-center justify-between px-2 py-1 text-[10px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
                    <span>{t('media.resources.klingLibrary')}</span>
                    <span>{t('media.resources.voiceCount', { count: presets.length })}</span>
                  </div>
                  {presets.length === 0 ? (
                    <p className="px-2 py-3 text-xs text-muted-foreground">
                      {t('media.resources.libraryEmpty')}
                    </p>
                  ) : (
                    <div className="flex flex-col">
                      {presets.map((preset) => {
                        const selected =
                          currentVoice?.origin === 'provider_preset' &&
                          currentVoice.externalId === preset.id
                        const previewKey = `preset:${preset.id}`
                        return (
                          <VoiceOption
                            key={preset.id}
                            name={preset.name}
                            description={t('media.resources.officialVoiceDescription')}
                            selected={selected}
                            disabled={busy}
                            playing={previewing === previewKey}
                            previewAvailable={Boolean(preset.previewUrl)}
                            onSelect={() => void choosePreset(preset.id)}
                            onPreview={() => togglePreview(previewKey, preset.previewUrl)}
                          />
                        )
                      })}
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="custom" className="px-2 pt-1 pb-2">
                  <div className="flex items-center justify-between px-2 py-1 text-[10px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
                    <span>{t('media.resources.customVoiceOptions')}</span>
                    <span>{t('media.resources.voiceCount', { count: customVoices.length })}</span>
                  </div>
                  <div className="flex flex-col">
                    <button
                      type="button"
                      disabled={busy}
                      className="group flex w-full items-start gap-3 rounded-md p-2 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-55"
                      onClick={() => setCaptureOpen(true)}
                    >
                      <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border border-dashed border-muted-foreground/50 text-muted-foreground transition-colors group-hover:border-foreground/60 group-hover:text-foreground">
                        <Plus className="size-3" weight="bold" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-medium">{t('media.resources.addCustomVoice')}</span>
                        <span className="mt-1 block text-[10px] leading-relaxed text-muted-foreground">
                          {t('media.resources.addCustomVoiceHint')}
                        </span>
                      </span>
                    </button>
                    {customVoices.length === 0 ? (
                      <p className="px-9 py-2 text-[10px] text-muted-foreground">
                        {t('media.resources.customEmpty')}
                      </p>
                    ) : (
                      customVoices.map((resource) => {
                        const previewKey = resource.id
                        return (
                          <VoiceOption
                            key={resource.id}
                            name={resource.name}
                            description={descriptionFor(resource)}
                            selected={resource.isDefault}
                            disabled={
                              busy ||
                              resource.status !== 'succeeded' ||
                              !resource.externalId
                            }
                            playing={previewing === previewKey}
                            previewAvailable={Boolean(resource.sampleAssetId)}
                            resource={resource}
                            onSelect={() => void chooseCustom(resource)}
                            onPreview={() => {
                              if (!resource.sampleAssetId) return
                              togglePreview(
                                previewKey,
                                assetStore.url(resource.sampleAssetId),
                              )
                            }}
                          />
                        )
                      })
                    )}
                  </div>
                </TabsContent>
              </Tabs>
            </PopoverContent>
          </Popover>

          {subjectState && (
            <div data-testid="character-subject" className="mt-4 border-t pt-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium">{t('media.resources.subject')}</span>
                <Badge
                  variant={subjectStateVariant(subjectState.state)}
                  data-testid="character-subject-status"
                >
                  {subjectStateLabel(subjectState.state, t)}
                </Badge>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                {t('media.resources.subjectStatus.hint')}
              </p>
              {reason && (
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{reason}</p>
              )}
              {subjectState.state === 'failed' && subjectState.resourceId && (
                <Button
                  size="xs"
                  variant="secondary"
                  className="mt-2"
                  data-testid="retry-video-subject"
                  disabled={busy}
                  onClick={() => void retrySubject()}
                >
                  {t('media.resources.subjectStatus.retry')}
                </Button>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="mt-3 text-xs text-destructive">
              {error}
            </p>
          )}
        </CardContent>
      </Card>

      <audio
        ref={audioRef}
        className="hidden"
        onEnded={() => setPreviewing(null)}
        onError={() => {
          setPreviewing(null)
          setError(t('media.resources.previewFailed'))
        }}
      />

      {captureOpen && (
        <VoiceCaptureDialog
          onClose={() => setCaptureOpen(false)}
          onCreate={async (input) => {
            await createCustomVoice(input)
            setCaptureOpen(false)
          }}
        />
      )}
    </>
  )
}
