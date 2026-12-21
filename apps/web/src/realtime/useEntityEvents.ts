import { createContext, useEffect, useState } from 'react'
import type { EntityRefreshKind, EntityStore } from '@dreamloom/script-core'
import type { ImageJobStore } from '../imagegen/imageJobStore.js'

/**
 * 一轮 Agent 对话可能连发多次实体写入,每次都触发事件;300ms 防抖把一串
 * 事件合并成一次 refresh(类别取并集),避免视图反复重拉。
 */
const REFRESH_DEBOUNCE_MS = 300
const SCRIPT_BATCH_MS = 300
const IMAGE_JOB_BATCH_MS = 60
const IMAGE_JOB_FALLBACK_MS = 2000

/** Changes read by the entity store; job invalidations share the same stream. */
const KNOWN_KINDS = new Set<EntityRefreshKind>([
  'characters',
  'sets',
  'props',
  'characterRelations',
  'setRelations',
  'worldbuildingSettings',
])

export const StageCatalogVersion = createContext(0)

type EntitiesChangedPayload = { type?: unknown; kinds?: unknown }

/**
 * 订阅服务端的 entities.changed SSE 广播,按事件携带的类别精准 refresh
 * 实体 store——Agent 工具(或其他客户端、其他标签页)的服务端写入由此
 * 同步到本页视图。EventSource 断线自动重连;卸载时关闭连接。
 */
export function useEntityEvents(
  entityStore: EntityStore,
  eventsUrl: string,
  syncScript?: () => Promise<void>,
  imageJobs?: ImageJobStore | null,
): number {
  const [catalogVersion, setCatalogVersion] = useState(0)
  useEffect(() => {
    const source = eventsUrl && typeof EventSource !== 'undefined' ? new EventSource(eventsUrl) : null
    let timer: ReturnType<typeof setTimeout> | null = null
    let scriptTimer: ReturnType<typeof setTimeout> | null = null
    let jobTimer: ReturnType<typeof setTimeout> | null = null
    const pending = new Set<EntityRefreshKind>()
    let connected = false
    let jobsNeedRetry = false
    let disposed = false
    let scriptPending = false
    let scriptPulling = false

    function scheduleScript() {
      if (!syncScript || disposed || !scriptPending || scriptPulling || scriptTimer !== null) return
      scriptTimer = setTimeout(() => void pullScript(), SCRIPT_BATCH_MS)
    }

    async function pullScript() {
      if (!syncScript || disposed || scriptPulling) return
      if (scriptTimer !== null) clearTimeout(scriptTimer)
      scriptTimer = null
      scriptPending = false
      scriptPulling = true
      try {
        await syncScript()
      } catch (error) {
        console.error('[script-sync] pull failed:', error)
      } finally {
        scriptPulling = false
        scheduleScript()
      }
    }

    const scheduleEntities = (kinds: readonly unknown[]) => {
      for (const kind of kinds) {
        if (KNOWN_KINDS.has(kind as EntityRefreshKind)) pending.add(kind as EntityRefreshKind)
      }
      if (pending.size === 0 || timer !== null) return
      timer = setTimeout(() => {
        timer = null
        const kinds = [...pending]
        pending.clear()
        entityStore.refresh(kinds).catch((error: unknown) => {
          // 刷新失败不致命:下一条事件或手动刷新会再次尝试;本地缓存照旧可用。
          console.error('[entity-events] refresh failed:', error)
        })
      }, REFRESH_DEBOUNCE_MS)
    }

    const scheduleJobs = () => {
      if (!imageJobs || jobTimer !== null) return
      jobTimer = setTimeout(() => {
        jobTimer = null
        const completed = new Set(imageJobs.getSnapshot().filter((job) => job.status === 'succeeded').map((job) => job.id))
        void imageJobs.refresh().then((success) => {
          if (disposed) return
          jobsNeedRetry = !success
          if (!success) return
          for (const job of imageJobs.getSnapshot()) {
            if (job.status !== 'succeeded' || completed.has(job.id)) continue
            const entity = job.request?.binding?.entity
            if (entity === 'character') scheduleEntities(['characters'])
            if (entity === 'set') scheduleEntities(['sets'])
            if (entity === 'prop') scheduleEntities(['props'])
          }
        })
      }, IMAGE_JOB_BATCH_MS)
    }

    if (source) {
      source.onopen = () => {
        connected = true
        scriptPending = true
        void pullScript()
        // Events missed between boot and connection, or during a disconnect,
        // are recovered from the current HTTP snapshots.
        scheduleEntities([...KNOWN_KINDS])
        scheduleJobs()
      }
      source.onerror = () => { connected = false }
      source.onmessage = (message: MessageEvent<string>) => {
        let payload: EntitiesChangedPayload
        try {
          payload = JSON.parse(message.data) as EntitiesChangedPayload
        } catch {
          return
        }
        if (payload?.type !== 'entities.changed' || !Array.isArray(payload.kinds)) return
        if (payload.kinds.includes('stageScenes')) setCatalogVersion((value) => value + 1)
        if (payload.kinds.includes('script')) {
          scriptPending = true
          scheduleScript()
        }
        if (payload.kinds.includes('imageJobs') || payload.kinds.includes('assets')) scheduleJobs()
        scheduleEntities(payload.kinds)
      }
    }

    scheduleJobs()
    const fallback = imageJobs ? setInterval(() => {
      if ((!connected || jobsNeedRetry) && !document.hidden) scheduleJobs()
    }, IMAGE_JOB_FALLBACK_MS) : undefined

    return () => {
      disposed = true
      if (timer !== null) clearTimeout(timer)
      if (scriptTimer !== null) clearTimeout(scriptTimer)
      if (jobTimer !== null) clearTimeout(jobTimer)
      clearInterval(fallback)
      source?.close()
    }
  }, [entityStore, eventsUrl, syncScript, imageJobs])
  return catalogVersion
}
