import type { TFunction } from 'i18next'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useTranslation } from '@/i18n/index.js'
import { useAppRuntime } from '../runtime.js'
import { listVideoGenProviders } from '../videogen/api.js'
import {
  createVideoSubject,
  createVideoVoice,
  deleteVideoResource,
  listVideoResources,
  type VideoResourceDto,
} from '../videogen/resources.js'

const POLL_MS = 3000

function statusLabel(status: VideoResourceDto['status'], t: TFunction): string {
  if (status === 'processing') return t('media.resources.status.processing')
  if (status === 'succeeded') return t('media.resources.status.succeeded')
  return t('media.resources.status.failed')
}

function statusVariant(status: VideoResourceDto['status']): 'secondary' | 'destructive' | 'outline' {
  return status === 'processing' ? 'outline' : status === 'succeeded' ? 'secondary' : 'destructive'
}

/**
 * Character-scoped Kling subject/voice management. Subjects are created from
 * the character's avatar + styling images; voices from an uploaded audio
 * sample. Rows are polled while processing and auto-bound by the server when
 * this character shoots a video.
 */
export function CharacterVideoResources({
  characterId,
  characterName,
  characterDescription,
  avatarAssetId,
  stylingAssetId,
  stylingThreeViewAssetId,
}: {
  characterId: string
  characterName: string
  characterDescription?: string
  avatarAssetId?: string
  stylingAssetId?: string
  stylingThreeViewAssetId?: string
}) {
  const { videoGen, assetStore } = useAppRuntime()
  const { t } = useTranslation()
  const [provider, setProvider] = useState<string | null>(null)
  const [resources, setResources] = useState<VideoResourceDto[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const audioInputRef = useRef<HTMLInputElement>(null)
  const mounted = useRef(true)

  const imageAssetIds = [...new Set([avatarAssetId, stylingAssetId, stylingThreeViewAssetId].filter(
    (id): id is string => typeof id === 'string' && id.length > 0,
  ))]

  const refresh = useCallback(async () => {
    if (!videoGen || provider === null) return
    try {
      const next = await listVideoResources(
        videoGen.baseUrl,
        videoGen.dramaId,
        { characterId },
        videoGen.fetchFn,
      )
      if (mounted.current) setResources(next)
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : String(err))
    }
  }, [characterId, provider, videoGen])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    if (!videoGen) return
    let cancelled = false
    void (async () => {
      try {
        const { providers } = await listVideoGenProviders(
          videoGen.baseUrl,
          videoGen.dramaId,
          videoGen.fetchFn,
        )
        const capable = providers.find((item) => item.resources === true)
        if (cancelled) return
        setProvider(capable?.id ?? null)
        if (!capable) return
        const next = await listVideoResources(
          videoGen.baseUrl,
          videoGen.dramaId,
          { characterId },
          videoGen.fetchFn,
        )
        if (!cancelled) setResources(next)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [characterId, videoGen])

  const hasProcessing = resources.some((resource) => resource.status === 'processing')
  useEffect(() => {
    if (!hasProcessing) return
    const timer = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [hasProcessing, refresh])

  if (!videoGen || provider === null) return null

  const createSubject = async () => {
    if (busy || imageAssetIds.length < 2) return
    setBusy(true)
    setError(null)
    try {
      await createVideoSubject(
        videoGen.baseUrl,
        videoGen.dramaId,
        {
          provider,
          name: characterName.slice(0, 20),
          description: (characterDescription ?? t('media.resources.characterRef', { name: characterName })).slice(0, 100),
          characterId,
          imageAssetIds,
        },
        videoGen.fetchFn,
      )
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const uploadVoice = async (file: File) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const { assetId } = await assetStore.upload(file, 'reference_audio')
      await createVideoVoice(
        videoGen.baseUrl,
        videoGen.dramaId,
        {
          provider,
          name: t('media.resources.voiceName', { name: characterName }).slice(0, 20),
          characterId,
          audioAssetId: assetId,
        },
        videoGen.fetchFn,
      )
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
      if (audioInputRef.current) audioInputRef.current.value = ''
    }
  }

  const remove = async (id: string) => {
    setBusy(true)
    setError(null)
    try {
      await deleteVideoResource(videoGen.baseUrl, videoGen.dramaId, id, videoGen.fetchFn)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const subjects = resources.filter((resource) => resource.kind === 'subject')
  const voices = resources.filter((resource) => resource.kind === 'voice')

  const renderList = (items: VideoResourceDto[]) =>
    items.length === 0 ? (
      <p className="text-xs text-muted-foreground">{t('media.resources.notCreated')}</p>
    ) : (
      <ul className="flex flex-col gap-1.5">
        {items.map((resource) => (
          <li key={resource.id} className="flex items-center justify-between gap-2 text-xs">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate">{resource.name}</span>
              <Badge variant={statusVariant(resource.status)}>{statusLabel(resource.status, t)}</Badge>
              {resource.externalId && (
                <span className="truncate text-muted-foreground">{resource.externalId}</span>
              )}
            </span>
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              data-testid={`delete-video-resource-${resource.id}`}
              onClick={() => void remove(resource.id)}
            >
              {t('common.delete')}
            </Button>
          </li>
        ))}
      </ul>
    )

  return (
    <Card data-testid="character-video-resources">
      <CardHeader>
        <CardTitle className="text-sm">{t('media.resources.title')}</CardTitle>
        <CardDescription>{t('media.resources.description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">{t('media.resources.subject')}</span>
            <Button
              size="xs"
              variant="secondary"
              data-testid="create-video-subject"
              disabled={busy || imageAssetIds.length < 2}
              title={imageAssetIds.length < 2 ? t('media.resources.subjectNeedsImages') : undefined}
              onClick={() => void createSubject()}
            >
              {t('media.resources.createSubject')}
            </Button>
          </div>
          {imageAssetIds.length < 2 && (
            <p className="text-xs text-muted-foreground">{t('media.resources.subjectHint')}</p>
          )}
          {renderList(subjects)}
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">{t('media.resources.voice')}</span>
            <input
              ref={audioInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              data-testid="video-voice-file"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void uploadVoice(file)
              }}
            />
            <Button
              size="xs"
              variant="secondary"
              disabled={busy}
              onClick={() => audioInputRef.current?.click()}
            >
              {t('media.resources.uploadVoice')}
            </Button>
          </div>
          {renderList(voices)}
        </div>

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
