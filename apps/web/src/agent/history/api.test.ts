import { expect, test, vi } from 'vitest'
import type { AgentClientConfig } from '../api.js'
import { listHistoryBatches, postHistoryBatches } from './api.js'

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
