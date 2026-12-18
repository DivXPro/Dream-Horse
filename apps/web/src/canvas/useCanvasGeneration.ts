import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { getImageJob, listImageGenProviders, type ImageGenProvidersResponse } from '../imagegen/api.js'
import { useAppRuntime } from '../runtime.js'
import { getVideoJob, listVideoGenProviders } from '../videogen/api.js'
import { imageAssetPatch, patchCard } from './cards.js'
import type { CanvasCard } from '@dreamloom/script-core'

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

export type CanvasModels = ReturnType<typeof useCanvasModels>

export function useCanvasJob({ id, jobId, kind }: CanvasCard) {
  const { session, videoGen, imageGen } = useAppRuntime()
  const { t } = useTranslation()
  const [pollError, setPollError] = useState<{ jobId: string; message: string } | null>(null)
  const video = kind === 'videoGen'
  useEffect(() => {
    const client = video ? videoGen : imageGen
    if (!jobId || !client) return
    const activeJobId = jobId
    const { baseUrl, dramaId, fetchFn } = client
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const job = await (video ? getVideoJob : getImageJob)(baseUrl, dramaId, activeJobId, fetchFn)
        const current = session.getCanvasCards()[id]
        if (!active || !current || current.jobId !== activeJobId) return
        setPollError(null)
        if (job.status === 'succeeded' || job.status === 'failed') {
          const assetId = job.assetIds?.[0]
          patchCard(session, id, job.status === 'succeeded' && assetId
            ? { jobId: undefined, error: undefined, ...(video ? { assetId } : imageAssetPatch(current, assetId)) }
            : { jobId: undefined, error: job.error?.message ?? t('common.error') })
          return
        }
      } catch (error) {
        if (!active || session.getCanvasCards()[id]?.jobId !== activeJobId) return
        if (error instanceof Error && 'status' in error && error.status === 404) {
          patchCard(session, id, { jobId: undefined, error: errorText(error, t) })
          return
        }
        setPollError({ jobId: activeJobId, message: errorText(error, t) })
      }
      timer = setTimeout(poll, 2000)
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [id, jobId, session, video, videoGen, imageGen, t])
  return {
    error: jobId && pollError?.jobId === jobId ? pollError.message : '',
    clearError: () => setPollError(null),
  }
}
