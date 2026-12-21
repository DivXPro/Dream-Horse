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

/**
 * The server pages these lists by batch (200 per page). Callers need the whole
 * episode, so paging stays inside this module.
 *
 * The cap keeps a server that always answers with `nextCursor` from looping
 * forever; hitting it returns the pages collected so far and warns once, because
 * a truncated history still beats a version panel that never renders.
 */
const MAX_HISTORY_PAGES = 25

/** A page of one list endpoint: its items plus the cursor of the following page. */
type HistoryPage<TItem> = { nextCursor?: string | null } & Record<string, TItem[]>

async function collectPages<TItem>(
  agent: AgentClientConfig,
  dramaId: string,
  path: '/batches' | '/events',
  itemKey: 'batches' | 'events',
  params: URLSearchParams,
): Promise<TItem[]> {
  const items: TItem[] = []
  let cursor: string | null = null
  for (let page = 0; page < MAX_HISTORY_PAGES; page += 1) {
    const pageParams = new URLSearchParams(params)
    if (cursor !== null) pageParams.set('cursor', cursor)
    const json = await request<HistoryPage<TItem>>(
      agent,
      historyUrl(agent, dramaId, `${path}?${pageParams}`),
    )
    items.push(...(json[itemKey] ?? []))
    cursor = json.nextCursor ?? null
    if (cursor === null) return items
  }
  console.warn(`history ${path} stopped after ${MAX_HISTORY_PAGES} pages; the list may be truncated`)
  return items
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
  return collectPages<HistoryBatchSummary>(agent, dramaId, '/batches', 'batches', params)
}

export async function listHistoryEvents(
  agent: AgentClientConfig,
  dramaId: string,
  query: { episodeId: string; from?: number },
): Promise<HistoryEvent[]> {
  const params = new URLSearchParams({ episodeId: query.episodeId })
  if (query.from !== undefined) params.set('from', String(query.from))
  return collectPages<HistoryEvent>(agent, dramaId, '/events', 'events', params)
}

/**
 * Recent change cards for one agent session. The server resolves the session
 * through the assistant messages the batches point at, so these cards survive
 * a reload without making the transcript own a copy of the history summaries.
 */
export async function listSessionHistoryBatches(
  agent: AgentClientConfig,
  dramaId: string,
  sessionId: string,
): Promise<HistoryBatchSummary[]> {
  const response = await request<{ batches: HistoryBatchSummary[] }>(
    agent,
    historyUrl(agent, dramaId, `/sessions/${encodeURIComponent(sessionId)}/batches`),
  )
  return Array.isArray(response.batches) ? response.batches : []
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
