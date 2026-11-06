import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { AgentClientConfig, AgentSessionDto } from './api.js'
import { createAgentSession, deleteAgentSession, listAgentSessions } from './api.js'

export type SessionRecencyGroup = { label: string; sessions: AgentSessionDto[] }

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * DeepSeek 式相对时间分组:今天 / 昨天 / 7 天内 / 30 天内,更早的按
 * 「YYYY年M月」成组。输入按 updatedAt 新→旧排序(服务端约定),各组内
 * 保持原顺序;空组不产出。now 可注入以便测试。
 */
export function groupSessionsByRecency(
  sessions: AgentSessionDto[],
  now: number = Date.now(),
): SessionRecencyGroup[] {
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const todayStart = startOfToday.getTime()
  const today: AgentSessionDto[] = []
  const yesterday: AgentSessionDto[] = []
  const week: AgentSessionDto[] = []
  const month: AgentSessionDto[] = []
  const byMonth = new Map<string, AgentSessionDto[]>()
  for (const s of sessions) {
    if (s.updatedAt >= todayStart) today.push(s)
    else if (s.updatedAt >= todayStart - DAY_MS) yesterday.push(s)
    else if (s.updatedAt >= todayStart - 7 * DAY_MS) week.push(s)
    else if (s.updatedAt >= todayStart - 30 * DAY_MS) month.push(s)
    else {
      const d = new Date(s.updatedAt)
      const label = `${d.getFullYear()}年${d.getMonth() + 1}月`
      const list = byMonth.get(label)
      if (list) list.push(s)
      else byMonth.set(label, [s])
    }
  }
  const groups: SessionRecencyGroup[] = []
  const push = (label: string, list: AgentSessionDto[]) => {
    if (list.length > 0) groups.push({ label, sessions: list })
  }
  push('今天', today)
  push('昨天', yesterday)
  push('7 天内', week)
  push('30 天内', month)
  // Map 保持插入序:输入新→旧,月份组自然新→旧。
  for (const [label, list] of byMonth) push(label, list)
  return groups
}

/** Session list + active selection for the Dream Loom chat panel. */
export function useAgentSessions(cfg: AgentClientConfig) {
  const [sessions, setSessions] = useState<AgentSessionDto[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)

  const reload = useCallback(async () => {
    const { sessions: list } = await listAgentSessions(cfg)
    setSessions(list)
    setActiveId((current) => current ?? list[0]?.id ?? null)
  }, [cfg])

  useEffect(() => {
    void reload().catch(() => {})
  }, [reload])

  // 「新会话」不落盘:只切到空白信息流(activeId=null)——空白会话不该产生
  // 真正的 session 行。首条消息提交时由 materialize 创建会话,首回合保存
  // 成功后经 activate 激活,此时它才出现在历史列表里。
  const createNew = useCallback(() => {
    setActiveId(null)
  }, [])

  // Materialize a session WITHOUT activating it. ChatPanel calls this when the
  // first message of a fresh chat is sent; setActiveId here would change the
  // panel's key in PiChat, remount it mid-stream and abort the request.
  // Activation happens via `activate` after the turn is safely persisted.
  const materialize = useCallback(async () => {
    const { session } = await createAgentSession(cfg)
    setSessions((prev) => [session, ...prev])
    return session
  }, [cfg])

  const activate = useCallback((sessionId: string) => setActiveId(sessionId), [])

  // 乐观删除:立即从列表移除;删的是当前会话则马上切到空白新会话
  // (activeId=null,与「新会话」同一条懒物化路径),不等服务端往返——先 await
  // 再更新曾让被删会话挂在屏上,表现为卡点。服务端删除后台发,失败回滚
  // 列表并提示。
  const remove = useCallback(
    (sessionId: string) => {
      setSessions((prev) => prev.filter((s) => s.id !== sessionId))
      setActiveId((current) => (current === sessionId ? null : current))
      void deleteAgentSession(cfg, sessionId).catch(() => {
        toast.error('删除会话失败,请重试')
        void reload().catch(() => {})
      })
    },
    [cfg, reload],
  )

  return { sessions, activeId, select: setActiveId, createNew, materialize, activate, remove, reload }
}
