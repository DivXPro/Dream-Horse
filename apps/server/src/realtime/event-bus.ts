import type { ImageGenJobStatus } from '../db/schema.js'

/**
 * 实体/资产变更的进程内广播总线。
 *
 * 写操作全部收口在路由层(CLAUDE.md 约定),路由在写成功后 publish 一条
 * 「哪些类别脏了」的事件;SSE 路由(/events)把它扇出给该剧目的在线客户端,
 * 前端据此精准重拉对应列表——Agent 经 inject 走同批路由,天然被覆盖。
 *
 * 多实例(SaaS)演进点:本实现是单进程内存扇出;多副本部署时换成
 * Redis pub/sub 或 Postgres LISTEN/NOTIFY 实现同一 EventBus 接口即可,
 * publish/subscribe 的调用方不变。
 */

/** 可被前端精准刷新的数据类别;与 script-core 的 EntityRefreshKind 对齐,另加 assets。 */
export type EntityChangeKind =
  | 'characters'
  | 'sets'
  | 'props'
  | 'characterRelations'
  | 'setRelations'
  | 'worldbuildingSettings'
  | 'assets'
  | 'script'
  | 'imageJobs'
  | 'stageScenes'

export type EntitiesChangedEvent = {
  type: 'entities.changed'
  dramaId: string
  kinds: EntityChangeKind[]
  /** 写入发起者(单机=固定本地用户);多用户下接收方可据此跳过自己的回显。 */
  sourceUserId: string
  imageJob?: { jobId: string; status: ImageGenJobStatus }
}

export type StageSceneChangedEvent = {
  type: 'stage.scene.changed'
  dramaId: string
  sceneId: string
  revision: number
  commitId?: string
}

export interface EventBus<Event extends { dramaId: string } = EntitiesChangedEvent> {
  publish(event: Event): void
  /** 订阅某个剧目的变更事件;返回退订函数。 */
  subscribe(
    dramaId: string,
    listener: (event: Event) => void,
  ): () => void
}

export function createEventBus(): EventBus {
  return createDramaEventBus<EntitiesChangedEvent>()
}

export function createDramaEventBus<Event extends { dramaId: string }>(): EventBus<Event> {
  const listeners = new Map<string, Set<(event: Event) => void>>()
  return {
    publish(event) {
      const set = listeners.get(event.dramaId)
      if (!set) return
      // 拷贝迭代:listener 内同步退订(如连接关闭)不影响本轮扇出。
      for (const listener of [...set]) {
        try {
          listener(event)
        } catch {
          // 单个订阅者(已断开的 socket 等)失败不波及其他客户端。
        }
      }
    },
    subscribe(dramaId, listener) {
      let set = listeners.get(dramaId)
      if (!set) {
        set = new Set()
        listeners.set(dramaId, set)
      }
      set.add(listener)
      return () => {
        set.delete(listener)
        if (set.size === 0) listeners.delete(dramaId)
      }
    },
  }
}
