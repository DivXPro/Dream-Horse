import { useCallback, useEffect, useState } from 'react'
import type { AgentClientConfig, AgentSessionDto } from './api.js'
import { createAgentSession, deleteAgentSession, listAgentSessions } from './api.js'

/** Session list + active selection for the PI chat panel. */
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

  const createNew = useCallback(async () => {
    const { session } = await createAgentSession(cfg)
    setSessions((prev) => [session, ...prev])
    setActiveId(session.id)
    return session
  }, [cfg])

  const remove = useCallback(
    async (sessionId: string) => {
      await deleteAgentSession(cfg, sessionId)
      setSessions((prev) => {
        const next = prev.filter((s) => s.id !== sessionId)
        setActiveId((current) => (current === sessionId ? next[0]?.id ?? null : current))
        return next
      })
    },
    [cfg],
  )

  return { sessions, activeId, select: setActiveId, createNew, remove, reload }
}
