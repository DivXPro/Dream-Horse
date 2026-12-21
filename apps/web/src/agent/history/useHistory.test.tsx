import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { DramaSession, EpisodeId } from '@dreamloom/script-core'
import type { AgentClientConfig } from '../api.js'
import type { HistoryBatchSummary, HistoryEvent } from './api.js'
import {
  buildVersions,
  useEpisodeList,
  useHistoryBatches,
  useHistoricalPreview,
  useHistoryScale,
} from './useHistory.js'
import { createHistoricalSession } from './reconstruct.js'

// `createHistoricalSession` rebuilds a whole episode; the hooks only hand its
// result through, so the preview tests replace it with a cheap marker object.
vi.mock('./reconstruct.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./reconstruct.js')>()
  return {
    ...actual,
    createHistoricalSession: vi.fn(
      (_session: DramaSession, episodeId: EpisodeId, events: HistoryEvent[], dramaId: string) => ({
        marker: `${dramaId}/${episodeId}/${events.length}`,
        getEpisodeBlocks: () => [],
      }),
    ),
  }
})

const batch = (id: string, startedAt: number, blockCount = 1): HistoryBatchSummary => ({
  id,
  episodeId: 'ep1',
  source: 'manual',
  instruction: null,
  agentMessageId: null,
  toolName: null,
  revertOf: null,
  baseVersion: 'v',
  version: 'v',
  complete: true,
  startedAt,
  finishedAt: startedAt + 10,
  blockCount,
})

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function agentWith(fetchFn: typeof fetch): AgentClientConfig {
  return { baseUrl: '/api', dramaId: 'd1', fetchFn }
}

beforeEach(() => {
  localStorage.clear()
})

test('buildVersions groups batches into local-time buckets at the requested scale', () => {
  const batches = [batch('a', 0), batch('b', 60_000), batch('c', 900_000)]
  const coarse = buildVersions(batches, '5m', 0)
  expect(coarse.map((bucket) => bucket.items.length)).toEqual([2, 1])
  const fine = buildVersions(batches, '1h', 0)
  expect(fine).toHaveLength(1)
})

test('useHistoryScale defaults to 5m, persists the choice and ignores a corrupt value', () => {
  const first = renderHook(() => useHistoryScale())
  expect(first.result.current[0]).toBe('5m')
  act(() => first.result.current[1]('15m'))
  expect(first.result.current[0]).toBe('15m')
  expect(localStorage.getItem('dl.history.scale')).toBe('15m')
  first.unmount()

  const restored = renderHook(() => useHistoryScale())
  expect(restored.result.current[0]).toBe('15m')
  restored.unmount()

  localStorage.setItem('dl.history.scale', 'nonsense')
  const corrupt = renderHook(() => useHistoryScale())
  expect(corrupt.result.current[0]).toBe('5m')
})

test('useHistoryBatches flags an incomplete chain but still returns the batches', async () => {
  const fetchFn = vi.fn<typeof fetch>(async () =>
    json({ batches: [batch('a', 0), { ...batch('b', 10), complete: false }] }),
  )
  // The hook reads the config through a ref, so identity churn is harmless;
  // keeping one object here just documents the intended caller shape.
  const agent = agentWith(fetchFn)
  const { result } = renderHook(() =>
    useHistoryBatches({ agent, dramaId: 'd1', episodeId: 'ep1', version: 0 }),
  )
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.batches.map((item) => item.id)).toEqual(['a', 'b'])
  expect(result.current.incomplete).toBe(true)
})

test('useHistoryBatches refetches on version change and keeps the last data when the refetch fails', async () => {
  let calls = 0
  const fetchFn = vi.fn<typeof fetch>(async () => {
    calls += 1
    return calls === 1 ? json({ batches: [batch('a', 0)] }) : new Response('boom', { status: 500 })
  })
  const agent = agentWith(fetchFn)
  const { result, rerender } = renderHook(
    ({ version }) => useHistoryBatches({ agent, dramaId: 'd1', episodeId: 'ep1', version }),
    { initialProps: { version: 0 } },
  )
  await waitFor(() => expect(result.current.batches).toHaveLength(1))

  rerender({ version: 1 })
  await waitFor(() => expect(calls).toBe(2))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.batches.map((item) => item.id)).toEqual(['a'])
  expect(result.current.incomplete).toBe(false)
})

test('useHistoryBatches resets when the episode goes away mid-flight', async () => {
  let calls = 0
  const pending: Array<(response: Response) => void> = []
  const fetchFn = vi.fn<typeof fetch>(() => {
    calls += 1
    if (calls === 1) return Promise.resolve(json({ batches: [batch('a', 0), batch('b', 10)] }))
    return new Promise<Response>((resolve) => {
      pending.push(resolve)
    })
  })
  const agent = agentWith(fetchFn)
  const { result, rerender } = renderHook(
    ({ episodeId, version }: { episodeId: EpisodeId | null; version: number }) =>
      useHistoryBatches({ agent, dramaId: 'd1', episodeId, version }),
    { initialProps: { episodeId: 'ep1' as EpisodeId | null, version: 0 } },
  )
  await waitFor(() => expect(result.current.batches).toHaveLength(2))

  // A refetch for ep1 is in flight when the panel loses its episode.
  rerender({ episodeId: 'ep1', version: 1 })
  await waitFor(() => expect(result.current.loading).toBe(true))
  rerender({ episodeId: null, version: 1 })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.batches).toEqual([])
  expect(result.current.incomplete).toBe(false)

  // The cancelled response must not resurrect the previous episode's batches.
  await act(async () => {
    pending[0]?.(json({ batches: [batch('a', 0)] }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(result.current.batches).toEqual([])
  expect(result.current.loading).toBe(false)
})

test('useHistoricalPreview caches per version and evicts past the eighth entry', async () => {
  const fetchFn = vi.fn<typeof fetch>(async () => json({ events: [] }))
  const agent = agentWith(fetchFn)
  const session = {} as DramaSession

  const { result, rerender } = renderHook(
    ({ from }) => useHistoricalPreview({ agent, dramaId: 'd1', episodeId: 'ep1', session, from }),
    { initialProps: { from: 1 as number | null } },
  )
  await waitFor(() => expect(result.current.previewSession).not.toBeNull())
  expect(fetchFn).toHaveBeenCalledTimes(1)

  const show = async (from: number, expectedCalls: number) => {
    rerender({ from })
    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(expectedCalls))
    await waitFor(() => expect(result.current.loading).toBe(false))
  }

  await show(2, 2)
  await show(1, 2) // cache hit: no extra request
  for (let from = 3; from <= 9; from += 1) await show(from, from)
  await show(2, 10) // evicted when the ninth version was cached
  await show(9, 10) // still the most recent entry
})

test('useHistoricalPreview reports a failed rebuild instead of an empty preview', async () => {
  const fetchFn = vi.fn<typeof fetch>(async () => new Response('boom', { status: 500 }))
  const agent = agentWith(fetchFn)
  const session = {} as DramaSession

  const { result } = renderHook(() =>
    useHistoricalPreview({ agent, dramaId: 'd1', episodeId: 'ep1', session, from: 1 }),
  )
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.previewSession).toBeNull()
  expect(result.current.error).toBe(true)
})

test('useHistoricalPreview reports a throwing rebuild as an error and clears it on the next success', async () => {
  const fetchFn = vi.fn<typeof fetch>(async () => json({ events: [] }))
  const agent = agentWith(fetchFn)
  const session = {} as DramaSession
  vi.mocked(createHistoricalSession).mockImplementationOnce(() => {
    throw new Error('fold failed')
  })

  const { result, rerender } = renderHook(
    ({ from }) => useHistoricalPreview({ agent, dramaId: 'd1', episodeId: 'ep1', session, from }),
    { initialProps: { from: 1 as number | null } },
  )
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.previewSession).toBeNull()
  expect(result.current.error).toBe(true)

  rerender({ from: 2 })
  await waitFor(() => expect(result.current.previewSession).not.toBeNull())
  expect(result.current.error).toBe(false)
})

test('useEpisodeList follows the session episode list', () => {
  let listener: (() => void) | null = null
  let ids: EpisodeId[] = ['ep1']
  const session = {
    getEpisodeIds: () => ids,
    subscribe: (fn: () => void) => {
      listener = fn
      return () => {
        listener = null
      }
    },
  } as unknown as DramaSession

  const { result } = renderHook(() => useEpisodeList(session))
  expect(result.current).toEqual(['ep1'])

  act(() => {
    ids = ['ep1', 'ep2']
    listener?.()
  })
  expect(result.current).toEqual(['ep1', 'ep2'])
})
