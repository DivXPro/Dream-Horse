import { useLayoutEffect, useState } from 'react'

const minimumLoadingMs = 1000

/** A clock shared by consecutive loading screens in one transition. */
export type WorkspaceLoadingTiming = { startedAt?: number }

export function useMinimumLoading(loading: boolean, timing: WorkspaceLoadingTiming): boolean {
  const [heldClock, setHeldClock] = useState<WorkspaceLoadingTiming>()

  useLayoutEffect(() => {
    const now = performance.now()
    if (loading) {
      timing.startedAt ??= now
      setHeldClock(now - timing.startedAt < minimumLoadingMs ? timing : undefined)
      return
    }

    const release = () => setHeldClock(undefined)
    const remaining = timing.startedAt === undefined ? 0 : minimumLoadingMs - (now - timing.startedAt)
    if (remaining <= 0) {
      release()
      return
    }
    const timeout = window.setTimeout(release, Math.ceil(remaining))
    return () => window.clearTimeout(timeout)
  }, [loading, timing])

  return loading || heldClock === timing
}
