import { createContext, useSyncExternalStore } from 'react'
import { listImageJobSnapshot } from './api.js'
import type { ImageGenJobDto } from './api.js'

export const OPTIMISTIC_IMAGE_JOB_PREFIX = 'optimistic-'
export function isActiveImageJob(job: ImageGenJobDto): job is ImageGenJobDto & { status: 'queued' | 'running' | 'finalizing' } {
  return job.status === 'queued' || job.status === 'running' || job.status === 'finalizing'
}
const EMPTY_JOBS: readonly ImageGenJobDto[] = []

export function createImageJobStore({ baseUrl, dramaId, fetchFn = fetch }: {
  baseUrl: string
  dramaId: string
  fetchFn?: typeof fetch
}) {
  let jobs = EMPTY_JOBS
  let inFlight: Promise<boolean> | null = null
  let refreshPending = false
  const listeners = new Set<() => void>()
  const ownSubmissions = new Set<string>()

  const publish = (next: ImageGenJobDto[]) => {
    jobs = next.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
    for (const listener of listeners) listener()
  }

  const readSnapshot = async () => {
    let success = false
    do {
      refreshPending = false
      const startedWith = new Map(jobs.map((job) => [job.id, job]))
      try {
        const server = new Map((await listImageJobSnapshot(baseUrl, dramaId, fetchFn)).map((job) => [job.id, job]))
        for (const job of jobs) {
          const remote = server.get(job.id)
          if (job.id.startsWith(OPTIMISTIC_IMAGE_JOB_PREFIX)
            || (remote ? job.updatedAt > remote.updatedAt : startedWith.get(job.id) !== job)) {
            server.set(job.id, job)
          }
        }
        publish([...server.values()])
        success = true
      } catch {
        success = false
      }
    } while (refreshPending)
    return success
  }

  return {
    dramaId,
    getSnapshot: () => jobs,
    ownsSubmission: (jobId: string) => ownSubmissions.has(jobId),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    refresh() {
      if (inFlight) {
        refreshPending = true
        return inFlight
      }
      inFlight = readSnapshot().finally(() => { inFlight = null })
      return inFlight
    },
    put(job: ImageGenJobDto, replaces?: string) {
      if (job.dramaId !== dramaId) return
      if (replaces) ownSubmissions.add(job.id)
      const original = jobs.find((existing) => existing.id === job.id)
      // The POST response can arrive after a realtime snapshot of that job.
      const current = original && original.updatedAt >= job.updatedAt ? original : job
      publish([current, ...jobs.filter(({ id }) => id !== job.id && id !== replaces)])
    },
    remove(id: string) {
      publish(jobs.filter((job) => job.id !== id))
    },
  }
}

export type ImageJobStore = ReturnType<typeof createImageJobStore>
export const ImageJobStoreContext = createContext<ImageJobStore | null>(null)
const noSubscribe = () => () => {}
const emptySnapshot = () => EMPTY_JOBS

export function useImageJobSnapshot(store: ImageJobStore | null) {
  return useSyncExternalStore(store?.subscribe ?? noSubscribe, store?.getSnapshot ?? emptySnapshot, emptySnapshot)
}
