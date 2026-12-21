import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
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

  const [entitiesReady, setEntitiesReady] = useState(false)
  const resolvedRef = useRef(new Map<string, ResolvedDramaResource>())
  const inputRef = useRef({ parts, entitiesReady, t })
  inputRef.current = { parts, entitiesReady, t }
  useEffect(() => {
    let cancelled = false
    void entityStore.ready.then(() => {
      if (!cancelled) setEntitiesReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [entityStore])

  const getSnapshot = useCallback(() => {
    const input = inputRef.current
    const resolved = new Map<string, ResolvedDramaResource>()
    for (const part of input.parts) {
      const key = `${part.data.groupId}:${part.data.role}:${resourceRefKey(part.data.ref)}`
      resolved.set(
        key,
        resolveDramaResourceRef(part.data.ref, runtime, {
          entitiesReady: input.entitiesReady,
          dramaReady: true,
          t: input.t,
        }),
      )
    }
    const previous = resolvedRef.current
    const unchanged = resolved.size === previous.size && [...resolved].every(([key, value]) => {
      const old = previous.get(key)
      if (old === undefined || old.status !== value.status || old.label !== value.label) return false
      if (value.status === 'ready' && old.status === 'ready') {
        return old.breadcrumbs.length === value.breadcrumbs.length &&
          old.breadcrumbs.every((item, index) => item === value.breadcrumbs[index]) &&
          JSON.stringify(old.target) === JSON.stringify(value.target)
      }
      if (value.status === 'invalid' && old.status === 'invalid') return old.reason === value.reason
      return value.status === 'loading' || value.status === 'missing'
    })
    if (!unchanged) resolvedRef.current = resolved
    return resolvedRef.current
  }, [runtime])

  const subscribe = useCallback(
    (listener: () => void) => {
      const unsubscribeSession = session.subscribe(listener)
      const unsubscribeEntities = entityStore.subscribe(listener)
      return () => {
        unsubscribeSession()
        unsubscribeEntities()
      }
    },
    [session, entityStore],
  )

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
