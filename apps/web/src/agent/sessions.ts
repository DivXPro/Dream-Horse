import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from '@/i18n/index.js'
import type { AgentClientConfig, AgentModelSelection, AgentSessionDto, AgentSessionPatch } from './api.js'
import { createAgentSession, listAgentSessions, updateAgentSession } from './api.js'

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
  const pinned = sessions
    .filter((session) => session.pinnedAt !== null)
    .sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0))
  const unpinned = sessions.filter((session) => session.pinnedAt === null)
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const todayStart = startOfToday.getTime()
  const today: AgentSessionDto[] = []
  const yesterday: AgentSessionDto[] = []
  const week: AgentSessionDto[] = []
  const month: AgentSessionDto[] = []
  const byMonth = new Map<string, { y: number; m: number; sessions: AgentSessionDto[] }>()
  for (const s of unpinned) {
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
  push({ key: 'agent.sessions.pinned' }, pinned)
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

/** Session list + active selection for the DreamHorse chat panel. */
export function useAgentSessions(cfg: AgentClientConfig) {
  const { t } = useTranslation()
  const [sessions, setSessions] = useState<AgentSessionDto[]>([])
  // 历史列表高亮的会话。activate 只改它,不重建面板。
  const [activeId, setActiveId] = useState<string | null>(null)
  // 面板实际挂载的会话 + 挂载版本。只有显式导航(选历史会话 / 新会话 / 归档
  // 当前会话)才切换或重建面板。activate 只更新高亮，保留当前消息流和输入状态。
  const [panel, setPanel] = useState<{ id: string | null; version: number; ready: boolean }>({
    id: null, version: 0, ready: false,
  })
  const [loadFailed, setLoadFailed] = useState(false)
  const panelInitialized = useRef(false)

  const reload = useCallback(async () => {
    setLoadFailed(false)
    const { sessions: list, runningSessionId } = await listAgentSessions(cfg).catch((error: unknown) => {
      setLoadFailed(true)
      throw error
    })
    setSessions(list)
    const available = list.filter((session) => session.archivedAt === null)
    const firstActive = available.find(({ id }) => id === runningSessionId) ?? available[0]
    if (!panelInitialized.current) {
      panelInitialized.current = true
      const id = firstActive?.id ?? null
      setActiveId(id)
      setPanel((current) => ({ ...current, id, ready: true }))
    } else {
      setActiveId((current) => current === null || available.some(({ id }) => id === current)
        ? current
        : firstActive?.id ?? null,
      )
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
    setPanel((current) => ({ id: null, version: current.version + 1, ready: true }))
  }, [])

  // Materialize a session WITHOUT activating it. ChatPanel calls this when the
  // first message of a fresh chat is sent; switching the panel here would
  // remount it mid-stream and abort the request.
  const materialize = useCallback(async (modelSelection?: AgentModelSelection) => {
    const { session } = await createAgentSession(cfg, modelSelection)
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
      current.ready && current.id === sessionId ? current : { id: sessionId, version: current.version + 1, ready: true },
    )
  }, [])

  const upsert = useCallback((session: AgentSessionDto, fields: Partial<AgentSessionDto>) => {
    setSessions((prev) => {
      const index = prev.findIndex((item) => item.id === session.id)
      if (index === -1) return [session, ...prev]
      const next = prev.slice()
      next[index] = { ...prev[index]!, ...fields }
      return next
    })
  }, [])

  // Metadata updates are optimistic: the row reacts immediately, then the
  // server snapshot replaces the provisional values. Archiving the session
  // currently on screen switches back to a blank conversation.
  const update = useCallback(
    async (sessionId: string, patch: AgentSessionPatch) => {
      const now = Date.now()
      setSessions((prev) =>
        prev.map((session) =>
          session.id === sessionId
            ? {
                ...session,
                ...(patch.title !== undefined ? { title: patch.title } : {}),
                ...(patch.pinned !== undefined ? { pinnedAt: patch.pinned ? now : null } : {}),
                ...(patch.archived !== undefined ? { archivedAt: patch.archived ? now : null } : {}),
              }
            : session,
        ),
      )
      try {
        const { session } = await updateAgentSession(cfg, sessionId, patch)
        upsert(session, {
          ...(patch.title !== undefined ? { title: session.title } : {}),
          ...(patch.pinned !== undefined ? { pinnedAt: session.pinnedAt } : {}),
          ...(patch.archived !== undefined ? { archivedAt: session.archivedAt } : {}),
        })
        // Only leave the transcript after the server confirms the archive:
        // a failed request should not strand the user on a blank conversation.
        if (patch.archived === true && (panel.id === sessionId || activeId === sessionId)) {
          panelInitialized.current = true
          setActiveId(null)
          setPanel((current) => ({ id: null, version: current.version + 1, ready: true }))
        }
      } catch {
        toast.error(t('agent.sessions.updateFailed'))
        void reload().catch(() => {})
      }
    },
    [activeId, cfg, panel.id, reload, t, upsert],
  )

  return {
    sessions,
    activeId,
    panelSessionId: panel.id,
    panelKey: panel.version,
    panelReady: panel.ready,
    loadFailed,
    select,
    createNew,
    materialize,
    activate,
    upsert,
    update,
    reload,
  }
}
