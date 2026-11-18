/**
 * 生成任务推进器(executor 接缝):把「没人读的任务也能走到终态」从请求
 * 路径里拆出来。ImageGenService / VideoGenService 实现 GenJobAdvancer。
 *
 * 单机 CLI / 桌面宿主默认启动后台 sweep;读路径仍可推进任务。
 * SaaS 多实例:独立 worker 进程构造同一批 service,以 createGenJobSweep
 * 定时驱动;状态推进的并发安全由 service 内部条件 UPDATE + lease 保证。
 */
export interface GenJobAdvancer {
  /** 扫描待执行、运行中与收尾中的任务并各推进一步;返回本轮选中数。 */
  advanceRunningJobs(): Promise<number>
}

export type GenJobSweep = {
  /** 启动定时推进(幂等;定时器 unref,不阻止进程退出)。 */
  start(): void
  stop(): void
}

/** 定时驱动一组推进器;单个推进器抛错只记日志,不影响其他推进器与后续轮次。 */
export function createGenJobSweep(
  advancers: GenJobAdvancer[],
  opts: { intervalMs?: number; onError?: (err: unknown) => void } = {},
): GenJobSweep {
  const intervalMs = opts.intervalMs ?? 2_000
  const onError = opts.onError ?? ((err: unknown) => console.error('[genjobs] sweep round failed:', err))
  let timer: ReturnType<typeof setInterval> | undefined
  let inFlight = false
  const tick = async () => {
    if (inFlight) return // 上一轮没走完不叠加(慢的 provider 轮询不积压)
    inFlight = true
    try {
      for (const advancer of advancers) {
        try {
          await advancer.advanceRunningJobs()
        } catch (err) {
          onError(err)
        }
      }
    } finally {
      inFlight = false
    }
  }
  return {
    start() {
      timer ??= setInterval(() => void tick(), intervalMs)
      timer.unref()
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = undefined
    },
  }
}
