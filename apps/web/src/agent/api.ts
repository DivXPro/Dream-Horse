/**
 * Client for the server's DreamHorse agent API
 * (`<baseUrl>/dramas/<dramaId>/agent/...`). Mirrors the imageGen/videoGen
 * client: baseUrl is the API root ('/api' in the browser, absolute in tests),
 * dramaId is path-encoded.
 */
import type { UIMessage } from 'ai'

/** Coordinates of the agent API; mirrors the imageGen/videoGen client config. */
export type AgentClientConfig = {
  baseUrl: string
  dramaId: string
  fetchFn: typeof fetch
}

export type AgentProviderDto = {
  id: string
  label?: string
  capabilities: { models: string[]; toolCalling: boolean }
}

export type AgentProviderCatalog = { providers: AgentProviderDto[]; defaultProvider: string | null }
export type AgentModelSelection = { provider: string; model: string }

export type AgentSessionDto = {
  id: string
  dramaId: string
  title: string
  provider: string | null
  model: string | null
  modelSelection?: AgentModelSelection | null
  pinnedAt: number | null
  archivedAt: number | null
  createdAt: number
  updatedAt: number
}

export type AgentSessionPatch = {
  title?: string
  pinned?: boolean
  archived?: boolean
  modelSelection?: AgentModelSelection | null
}

function agentUrl(cfg: AgentClientConfig, path: string): string {
  return `${cfg.baseUrl}/dramas/${encodeURIComponent(cfg.dramaId)}/agent${path}`
}

export async function request<T>(cfg: AgentClientConfig, path: string, init?: RequestInit): Promise<T> {
  // Call fetchFn as a free function, never as `cfg.fetchFn(...)`: the real
  // `window.fetch` throws "Illegal invocation" when `this` is not the window.
  const { fetchFn } = cfg
  const res = await fetchFn(agentUrl(cfg, path), init)
  if (!res.ok) {
    let message = `request failed: ${res.status}`
    try {
      const body = (await res.json()) as { error?: { code: string; message: string } }
      if (body.error) message = body.error.message
    } catch { /* keep generic message */ }
    throw new Error(message)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export async function listAgentProviders(cfg: AgentClientConfig) {
  return request<AgentProviderCatalog>(cfg, '/providers')
}

export async function listAgentSessions(cfg: AgentClientConfig) {
  return request<{ sessions: AgentSessionDto[] }>(cfg, '/sessions')
}

export async function createAgentSession(cfg: AgentClientConfig, modelSelection?: AgentModelSelection) {
  return request<{ session: AgentSessionDto }>(cfg, '/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ modelSelection }),
  })
}

export async function updateAgentSession(
  cfg: AgentClientConfig,
  sessionId: string,
  patch: AgentSessionPatch,
) {
  return request<{ session: AgentSessionDto }>(cfg, `/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  })
}

export async function getAgentMessages(cfg: AgentClientConfig, sessionId: string, signal?: AbortSignal) {
  return request<{ messages: UIMessage[] }>(cfg, `/sessions/${encodeURIComponent(sessionId)}/messages`, signal ? { signal } : undefined)
}

export async function stopAgentTurn(cfg: AgentClientConfig, sessionId: string, turnId: string) {
  await request<void>(cfg, `/sessions/${encodeURIComponent(sessionId)}/turns/${encodeURIComponent(turnId)}`, { method: 'DELETE' })
}

/** Ask the server to summarize the stored transcript into a short AI title. */
export async function generateAgentSessionTitle(cfg: AgentClientConfig, sessionId: string) {
  return request<{ session: AgentSessionDto }>(
    cfg,
    `/sessions/${encodeURIComponent(sessionId)}/title`,
    { method: 'POST' },
  )
}
