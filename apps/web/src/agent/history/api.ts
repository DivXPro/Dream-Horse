/**
 * Client for the server's script history API
 * (`<baseUrl>/dramas/<dramaId>/history/...`). Mirrors the agent client:
 * baseUrl is the API root ('/api' in the browser, absolute in tests),
 * dramaId and batchId are path-encoded.
 *
 * Batch reads omit event bodies and only carry `blockCount`; event reads join
 * each event with its batch metadata, so rebuilding a version needs a single
 * `GET /history/events` round trip.
 */
import type { AgentClientConfig } from '../api.js'

export type HistorySource = 'manual' | 'quick-action' | 'agent' | 'revert'

export type HistoryEventPayload = {
  id: string
  blockId: string
  sceneId: string | null
  kind: 'insert' | 'update' | 'delete'
  beforeJson: string | null
  afterJson: string | null
  /** 批内顺序(0..n-1);服务端按它排序,客户端必须提供。 */
  sequence: number
}

export type HistoryBatchPayload = {
  id: string
  episodeId: string
  source: HistorySource
  instruction?: string | null
  agentMessageId?: string | null
  toolName?: string | null
  revertOf?: string | null
  baseVersion: string
  version: string
  complete: boolean
  startedAt: number
  finishedAt: number
  events: HistoryEventPayload[]
}

export type HistoryBatchSummary = {
  id: string
  episodeId: string
  source: HistorySource
  instruction: string | null
  agentMessageId: string | null
  toolName: string | null
  revertOf: string | null
  baseVersion: string
  version: string
  complete: boolean
  startedAt: number
  finishedAt: number
  blockCount: number
}

export type HistoryEvent = HistoryEventPayload & {
  batchId: string
  episodeId: string
  source: HistorySource
  batchStartedAt: number
  instruction: string | null
  agentMessageId: string | null
  toolName: string | null
  revertOf: string | null
}

function historyUrl(agent: AgentClientConfig, dramaId: string, path: string): string {
  return `${agent.baseUrl}/dramas/${encodeURIComponent(dramaId)}/history${path}`
}

/**
 * History writes sit on the agent tool path (`endAgentTurn` awaits the flush),
 * so a stalled request must fail instead of hanging the assistant turn. Failing
 * is safe: the recorder queues the batches for retry and the server upserts by
 * batch id, so a re-post is idempotent.
 */
const REQUEST_TIMEOUT_MS = 5000

/** Caller signal and the default timeout, whichever aborts first. */
function requestSignal(signal?: AbortSignal | null): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

async function request<T>(agent: AgentClientConfig, input: string, init?: RequestInit): Promise<T> {
  // Call fetchFn as a free function, never as `agent.fetchFn(...)`: the real
  // `window.fetch` throws "Illegal invocation" when `this` is not the window.
  const { fetchFn } = agent
  const response = await fetchFn(input, {
    ...init,
    signal: requestSignal(init?.signal),
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  })
  if (response.status === 204) return undefined as T
  const json = (await response.json().catch(() => null)) as
    | { error?: { code?: string; message?: string } }
    | null
  if (!response.ok) {
    throw new Error(json?.error?.message ?? `history request failed (${response.status})`)
  }
  return json as T
}

/** Ingest batches; the server upserts by batch id, so re-posting is idempotent. */
export async function postHistoryBatches(
  agent: AgentClientConfig,
  dramaId: string,
  batches: HistoryBatchPayload[],
): Promise<void> {
  if (batches.length === 0) return
  await request(agent, historyUrl(agent, dramaId, '/batches'), {
    method: 'POST',
    body: JSON.stringify({ batches }),
  })
}

export async function listHistoryBatches(
  agent: AgentClientConfig,
  dramaId: string,
  query: { episodeId: string; from?: number; to?: number },
): Promise<HistoryBatchSummary[]> {
  const params = new URLSearchParams({ episodeId: query.episodeId })
  if (query.from !== undefined) params.set('from', String(query.from))
  if (query.to !== undefined) params.set('to', String(query.to))
  const json = await request<{ batches: HistoryBatchSummary[] }>(
    agent,
    historyUrl(agent, dramaId, `/batches?${params}`),
  )
  return json.batches
}

export async function listHistoryEvents(
  agent: AgentClientConfig,
  dramaId: string,
  query: { episodeId: string; from?: number },
): Promise<HistoryEvent[]> {
  const params = new URLSearchParams({ episodeId: query.episodeId })
  if (query.from !== undefined) params.set('from', String(query.from))
  const json = await request<{ events: HistoryEvent[] }>(
    agent,
    historyUrl(agent, dramaId, `/events?${params}`),
  )
  return json.events
}

export async function getBatchEvents(
  agent: AgentClientConfig,
  dramaId: string,
  batchId: string,
): Promise<{ batch: HistoryBatchSummary; events: HistoryEvent[] }> {
  return request<{ batch: HistoryBatchSummary; events: HistoryEvent[] }>(
    agent,
    historyUrl(agent, dramaId, `/batches/${encodeURIComponent(batchId)}/events`),
  )
}
