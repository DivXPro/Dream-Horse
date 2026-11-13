import { expect, test, vi } from 'vitest'
import type { AgentClientConfig } from '../api.js'
import {
  listHistoryBatches,
  listHistoryEvents,
  listSessionHistoryBatches,
  postHistoryBatches,
} from './api.js'

const agent = (fetchFn: typeof fetch): AgentClientConfig => ({
  baseUrl: '/api',
  dramaId: 'd1',
  fetchFn,
})

function mockFetch(payload: unknown, status = 200) {
  // 204 responses must not carry a body; the Response constructor rejects one.
  const body = status === 204 ? null : JSON.stringify(payload)
  return vi.fn<typeof fetch>(async () => new Response(body, { status }))
}

test('posts batches to the history endpoint', async () => {
  const fetchMock = mockFetch({}, 204)
  await postHistoryBatches(agent(fetchMock), 'd1', [{ id: 'batch_1' } as never])
  expect(fetchMock).toHaveBeenCalledTimes(1)
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
  expect(url).toContain('/api/dramas/d1/history/batches')
  expect(init.method).toBe('POST')
  expect(JSON.parse(String(init.body))).toEqual({ batches: [{ id: 'batch_1' }] })
})

test('lists batches with query parameters', async () => {
  const fetchMock = mockFetch({ batches: [{ id: 'batch_1', blockCount: 2 }] })
  const batches = await listHistoryBatches(agent(fetchMock), 'd1', { episodeId: 'ep1', from: 10 })
  const [url] = fetchMock.mock.calls[0] as unknown as [string]
  expect(url).toContain('episodeId=ep1')
  expect(url).toContain('from=10')
  expect(batches[0]).toMatchObject({ id: 'batch_1', blockCount: 2 })
})

test('lists the durable change cards for one agent session', async () => {
  const fetchMock = mockFetch({ batches: [{ id: 'batch_1', blockCount: 2 }] })
  const batches = await listSessionHistoryBatches(agent(fetchMock), 'd1', 'session/1')
  const [url] = fetchMock.mock.calls[0] as unknown as [string]
  expect(url).toContain('/api/dramas/d1/history/sessions/session%2F1/batches')
  expect(batches[0]).toMatchObject({ id: 'batch_1', blockCount: 2 })
})

test('follows nextCursor so a paged batch list comes back merged', async () => {
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const page = String(input).includes('cursor=')
      ? { batches: [{ id: 'batch_2' }], nextCursor: null }
      : { batches: [{ id: 'batch_1' }], nextCursor: '1000:batch_1' }
    return new Response(JSON.stringify(page), { status: 200 })
  })
  const batches = await listHistoryBatches(agent(fetchMock), 'd1', { episodeId: 'ep1', from: 10 })

  expect(batches.map((batch) => batch.id)).toEqual(['batch_1', 'batch_2'])
  expect(fetchMock).toHaveBeenCalledTimes(2)
  const secondUrl = String((fetchMock.mock.calls[1] as unknown as [string])[0])
  // 游标与查询参数一起下发,第二页不能把 episodeId/from 丢掉。
  expect(secondUrl).toContain('cursor=1000%3Abatch_1')
  expect(secondUrl).toContain('episodeId=ep1')
  expect(secondUrl).toContain('from=10')
})

test('follows nextCursor so a paged event list comes back merged', async () => {
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const page = String(input).includes('cursor=')
      ? { events: [{ id: 'event_2' }], nextCursor: null }
      : { events: [{ id: 'event_1' }], nextCursor: '2000:batch_2' }
    return new Response(JSON.stringify(page), { status: 200 })
  })
  const events = await listHistoryEvents(agent(fetchMock), 'd1', { episodeId: 'ep1', from: 5 })

  expect(events.map((event) => event.id)).toEqual(['event_1', 'event_2'])
  expect(fetchMock).toHaveBeenCalledTimes(2)
  const secondUrl = String((fetchMock.mock.calls[1] as unknown as [string])[0])
  expect(secondUrl).toContain('cursor=2000%3Abatch_2')
  expect(secondUrl).toContain('from=5')
})

test('stops after the page cap and warns instead of throwing', async () => {
  // 永远带游标的服务端:客户端必须靠页数上限收尾,否则会无限翻页。
  const fetchMock = vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify({ batches: [{ id: 'batch_x' }], nextCursor: '1:batch_x' }), {
        status: 200,
      }),
  )
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const batches = await listHistoryBatches(agent(fetchMock), 'd1', { episodeId: 'ep1' })
    expect(fetchMock).toHaveBeenCalledTimes(25)
    expect(batches).toHaveLength(25)
    expect(warn).toHaveBeenCalledTimes(1)
  } finally {
    warn.mockRestore()
  }
})

test('surfaces the error envelope message', async () => {
  const fetchMock = mockFetch({ error: { code: 'INVALID_BODY', message: 'bad' } }, 400)
  await expect(listHistoryBatches(agent(fetchMock), 'd1', { episodeId: 'ep1' })).rejects.toThrow('bad')
})

test('a hung request rejects on the default timeout instead of hanging', async () => {
  vi.useFakeTimers()
  try {
    // 永不返回的请求:只有传进来的 signal 被 abort 才会结束。
    const fetchMock = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('request aborted')))
        }),
    )
    const pending = postHistoryBatches(agent(fetchMock), 'd1', [{ id: 'batch_1' } as never])
    // 立刻接住 rejection:超时没生效时这里是测试超时而不是 unhandled rejection。
    const rejection = expect(pending).rejects.toThrow('request aborted')
    await vi.advanceTimersByTimeAsync(5000)
    await rejection
  } finally {
    vi.useRealTimers()
  }
})
