import { useEffect, useState } from 'react'
import type { VideoGenJobStatus } from '../videogen/api.js'

export type ActiveGenerationJob = {
  id: string
  kind: 'image' | 'video'
  status: Exclude<VideoGenJobStatus, 'succeeded' | 'failed'>
  label: string | null
  createdAt?: number
}

const NO_JOBS: readonly ActiveGenerationJob[] = []
const POLL_MS = 2_000

export function useActiveGenerationJobs(config?: {
  baseUrl: string
  dramaId: string
  fetchFn?: typeof fetch
}, kind?: 'video'): readonly ActiveGenerationJob[] {
  const [snapshot, setSnapshot] = useState<{ url: string; jobs: ActiveGenerationJob[] }>()
  const url = config && `${config.baseUrl.replace(/\/$/, '')}/dramas/${encodeURIComponent(config.dramaId)}/generation-jobs/active${kind === 'video' ? '?kind=video' : ''}`
  const fetchFn = config?.fetchFn ?? fetch

  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    const { signal } = controller
    let inFlight = false
    const refresh = async () => {
      if (inFlight || document.hidden) return
      inFlight = true
      try {
        const response = await fetchFn(url, { signal })
        if (!response.ok) return
        const { jobs }: { jobs: ActiveGenerationJob[] } = await response.json()
        if (!signal.aborted) setSnapshot({ url, jobs })
      } catch {
        return
      } finally {
        inFlight = false
      }
    }

    void refresh()
    const timer = setInterval(refresh, POLL_MS)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      controller.abort()
    }
  }, [url, fetchFn])

  return snapshot && snapshot.url === url ? snapshot.jobs : NO_JOBS
}
