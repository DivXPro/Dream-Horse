import { useEffect, useMemo, useState } from 'react'
import type { EpisodeId, EpisodeProjection, WorkspaceSession } from '@dreamloom/screenplay-core'

/**
 * Subscribe to core projection events and return a memoized episode projection.
 *
 * This mirrors `useSyncExternalStore`: it subscribes to the session and
 * recomputes the derived projection only when the session changes. The version
 * counter keeps `getSnapshot` stable so React never loops on a freshly-derived
 * object.
 */
export function useScriptProjection(
  session: WorkspaceSession,
  episodeId: EpisodeId,
): EpisodeProjection {
  const [version, setVersion] = useState(0)

  useEffect(() => {
    return session.subscribe(() => setVersion((value) => value + 1))
  }, [session])

  return useMemo(
    () => session.getEpisodeProjection(episodeId),
    [session, episodeId, version],
  )
}
