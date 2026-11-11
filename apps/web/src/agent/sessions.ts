import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from '@/i18n/index.js'
import type { AgentClientConfig, AgentSessionDto } from './api.js'
import { createAgentSession, deleteAgentSession, listAgentSessions } from './api.js'

/**
 * 分组标签不携带翻译后文本,只带 i18n key + 插值参数;渲染侧经 t() 展开,
 * 这样已挂载列表切换语言后会随 react-i18next 重渲染即时更新。
 */
export type SessionGroupLabel = { key: string; params?: Record<string, unknown> }

export type SessionRecencyGroup = { label: SessionGroupLabel; sessions: AgentSessionDto[] }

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
  const byMonth = new Map<string, { y: number; m: number; sessions: AgentSessionDto[] }>()
  for (const s of sessions) {
    if (s.updatedAt >= todayStart) today.push(s)
    else if (s.updatedAt >= todayStart - DAY_MS) yesterday.push(s)
    else if (s.updatedAt >= todayStart - 7 * DAY_MS) week.push(s)
    else if (s.updatedAt >= todayStart - 30 * DAY_MS) month.push(s)
    else {
      const d = new Date(s.updatedAt)
      const bucketKey = `${d.getFullYear()}-${d.getMonth()}`
      const bucket = byMonth.get(bucketKey)
      if (bucket) bucket.sessions.push(s)
      else byMonth.set(bucketKey, { y: d.getFullYear(), m: d.getMonth() + 1, sessions: [s] })
    }
  }
  const groups: SessionRecencyGroup[] = []
  const push = (label: SessionGroupLabel, list: AgentSessionDto[]) => {
    if (list.length > 0) groups.push({ label, sessions: list })
  }
  push({ key: 'agent.sessions.today' }, today)
  push({ key: 'agent.sessions.yesterday' }, yesterday)
  push({ key: 'agent.sessions.week' }, week)
  push({ key: 'agent.sessions.month' }, month)
  // Map 保持插入序:输入新→旧,月份组自然新→旧。
  for (const { y, m, sessions: list } of byMonth.values()) {
    push({ key: 'agent.sessions.monthGroup', params: { y, m } }, list)
  }
  return groups
}

/** Session list + active selection for the Dream Loom chat panel. */
export function useAgentSessions(cfg: AgentClientConfig) {
  const { t } = useTranslation()
  const [sessions, setSessions] = useState<AgentSessionDto[]>([])
  // 历史列表高亮的会话。activate 只改它,不重建面板。
  const [activeId, setActiveId] = useState<string | null>(null)
  // 面板实际挂载的会话 + 挂载版本。只有显式导航(选历史会话 / 新会话 / 删除
  // 当前会话)才切换或重建面板。activate 把 materialize 出来的会话设为 active
  // 时绝不能再动它:首回合常以客户端工具(read_script 等)收尾,useChat 会在流
  // 结束后自动续发一轮请求;此时 remount 会把续跑的流式输出丢进已卸载的
  // useChat 实例,用户只看到「我先读一下…」就结束了。
  const [panel, setPanel] = useState<{ id: string | null; version: number }>({ id: null, version: 0 })
  const panelInitialized = useRef(false)

  const reload = useCallback(async () => {
    const { sessions: list } = await listAgentSessions(cfg)
    setSessions(list)
    setActiveId((current) => current ?? list[0]?.id ?? null)
    // 仅首次加载自动挂载最近会话;之后的 reload(如删除失败回滚)不打断当前面板。
    if (!panelInitialized.current) {
      panelInitialized.current = true
      setPanel((current) => ({ id: list[0]?.id ?? null, version: current.version }))
    }
  }, [cfg])

  useEffect(() => {
    void reload().catch(() => {})
  }, [reload])

  // 「新会话」不落盘:只切到空白信息流(activeId=null)——空白会话不该产生
  // 真正的 session 行。首条消息提交时由 materialize 创建会话,首回合保存
  // 成功后经 activate 把它设为 active,此时它才出现在历史列表里。
  const createNew = useCallback(() => {
    panelInitialized.current = true
    setActiveId(null)
    setPanel((current) => ({ id: null, version: current.version + 1 }))
  }, [])

  // Materialize a session WITHOUT activating it. ChatPanel calls this when the
  // first message of a fresh chat is sent; switching the panel here would
  // remount it mid-stream and abort the request.
  const materialize = useCallback(async () => {
    const { session } = await createAgentSession(cfg)
    setSessions((prev) => [session, ...prev])
    return session
  }, [cfg])

  // 首回合安全落库后才激活:更新历史高亮,并把面板的会话 id 补上(不换
  // version,面板保持挂载、可能正在自动续跑)。补 id 让关闭再打开面板时仍能
  // 按会话重新加载消息。
  const activate = useCallback((sessionId: string) => {
    setActiveId(sessionId)
    setPanel((current) => (current.id === null ? { ...current, id: sessionId } : current))
  }, [])

  // 选择历史会话:切到另一段对话才重建面板;重复点当前会话保持现状,
  // 不打断可能正在流式输出的回合。
  const select = useCallback((sessionId: string | null) => {
    panelInitialized.current = true
    setActiveId(sessionId)
    setPanel((current) =>
      current.id === sessionId ? current : { id: sessionId, version: current.version + 1 },
    )
  }, [])

  // 乐观删除:立即从列表移除;删的是当前会话则马上切到空白新会话
  // (activeId=null,与「新会话」同一条懒物化路径),不等服务端往返——先 await
  // 再更新曾让被删会话挂在屏上,表现为卡点。服务端删除后台发,失败回滚
  // 列表并提示。面板正在展示该会话(含刚 activate、面板 id 仍为 null 的首回合
  // 会话)时才强制重建为空白会话。
  const remove = useCallback(
    (sessionId: string) => {
      setSessions((prev) => prev.filter((s) => s.id !== sessionId))
      setActiveId((current) => (current === sessionId ? null : current))
      if (panel.id === sessionId || (panel.id === null && activeId === sessionId)) {
        setPanel((current) => ({ id: null, version: current.version + 1 }))
      }
      void deleteAgentSession(cfg, sessionId).catch(() => {
        toast.error(t('agent.sessions.deleteFailed'))
        void reload().catch(() => {})
      })
    },
    [activeId, cfg, panel.id, reload, t],
  )

  return {
    sessions,
    activeId,
    panelSessionId: panel.id,
    panelKey: panel.version,
    select,
    createNew,
    materialize,
    activate,
    remove,
    reload,
  }
}
