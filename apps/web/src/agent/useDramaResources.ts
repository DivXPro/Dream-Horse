import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { resourceRefKey } from '@dreamloom/script-core'
import type { DramaResourceRefPart } from '@dreamloom/script-core'
import { useAppRuntime } from '../runtime.js'
import { useTranslation } from '../i18n/index.js'
import { resolveDramaResourceRef } from './resource-resolution.js'
import type { ResolvedDramaResource } from './resource-resolution.js'

/**
 * Resolve a list of resource-ref parts against the live CRDT session and
 * entity store, re-resolving whenever either store emits a change. Returns
 * resolved data only — rendering stays in the tag component.
 */
export function useDramaResources(
  parts: readonly DramaResourceRefPart[],
): Map<string, ResolvedDramaResource> {
  const runtime = useAppRuntime()
  const { t } = useTranslation()
  const { session, entityStore } = runtime

  const versionRef = useRef(0)
  const subscribe = useCallback(
    (listener: () => void) => {
      const bump = () => {
        versionRef.current += 1
        listener()
      }
      const unsubscribeSession = session.subscribe(bump)
      const unsubscribeEntities = entityStore.subscribe(bump)
      return () => {
        unsubscribeSession()
        unsubscribeEntities()
      }
    },
    [session, entityStore],
  )
  const version = useSyncExternalStore(
    subscribe,
    () => versionRef.current,
    () => versionRef.current,
  )

  const [entitiesReady, setEntitiesReady] = useState(false)
  useEffect(() => {
    let cancelled = false
    void entityStore.ready.then(() => {
      if (!cancelled) setEntitiesReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [entityStore])

  return useMemo(() => {
    const resolved = new Map<string, ResolvedDramaResource>()
    for (const part of parts) {
      const key = `${part.data.groupId}:${part.data.role}:${resourceRefKey(part.data.ref)}`
      resolved.set(
        key,
        resolveDramaResourceRef(part.data.ref, runtime, {
          entitiesReady,
          dramaReady: true,
          t,
        }),
      )
    }
    return resolved
  }, [parts, runtime, entitiesReady, t, version])
}
