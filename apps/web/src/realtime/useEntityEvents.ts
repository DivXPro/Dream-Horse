import { useEffect } from 'react'
import type { EntityRefreshKind, EntityStore } from '@dreamloom/script-core'

/**
 * 一轮 Agent 对话可能连发多次实体写入,每次都触发事件;300ms 防抖把一串
 * 事件合并成一次 refresh(类别取并集),避免视图反复重拉。
 */
const REFRESH_DEBOUNCE_MS = 300

/** 服务端事件 kinds 中实体 store 认识的部分;assets 由生图轮询通道覆盖,这里忽略。 */
const KNOWN_KINDS = new Set<EntityRefreshKind>([
  'characters',
  'sets',
  'props',
  'characterRelations',
  'setRelations',
  'worldbuildingSettings',
])

type EntitiesChangedPayload = { type?: unknown; kinds?: unknown }

/**
 * 订阅服务端的 entities.changed SSE 广播,按事件携带的类别精准 refresh
 * 实体 store——Agent 工具(或其他客户端、其他标签页)的服务端写入由此
 * 同步到本页视图。EventSource 断线自动重连;卸载时关闭连接。
 */
export function useEntityEvents(entityStore: EntityStore, eventsUrl: string, syncScript?: () => Promise<void>): void {
  useEffect(() => {
    // 测试环境(jsdom)无 EventSource,保持静默关闭。
    if (typeof EventSource === 'undefined') return
    const source = new EventSource(eventsUrl)
    let timer: ReturnType<typeof setTimeout> | null = null
    const pending = new Set<EntityRefreshKind>()
    let openedOnce = false
    const pullScript = () => {
      void syncScript?.().catch((error: unknown) => console.error('[script-sync] pull failed:', error))
    }
    source.onopen = () => {
      pullScript()
      // 断线期间的事件不会补发；重连后整量拉一次，避免实体图停留在旧资产。
      if (!openedOnce) {
        openedOnce = true
        return
      }
      void entityStore.refresh().catch((error: unknown) => {
        console.error('[entity-events] reconnect refresh failed:', error)
      })
    }

    source.onmessage = (message: MessageEvent<string>) => {
      let payload: EntitiesChangedPayload
      try {
        payload = JSON.parse(message.data) as EntitiesChangedPayload
      } catch {
        return
      }
      if (payload.type !== 'entities.changed' || !Array.isArray(payload.kinds)) return
      if (payload.kinds.includes('script')) pullScript()
      for (const kind of payload.kinds) {
        if (KNOWN_KINDS.has(kind as EntityRefreshKind)) pending.add(kind as EntityRefreshKind)
      }
      if (pending.size === 0) return
      if (timer !== null) clearTimeout(timer)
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

    return () => {
      if (timer !== null) clearTimeout(timer)
      source.close()
    }
  }, [entityStore, eventsUrl, syncScript])
}
