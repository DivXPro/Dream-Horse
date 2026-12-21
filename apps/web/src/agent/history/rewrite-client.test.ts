import { afterEach, expect, test, vi } from 'vitest'
import type { AgentClientConfig } from '../api.js'
import { normalizeRewriteFragment, requestRewrite, spliceSelection } from './rewrite-client.js'
import type { RewriteRequest } from './rewrite-client.js'

const encoder = new TextEncoder()

/** Resolve the (stubbed) global fetch at call time, not at module load. */
const globalFetch: typeof fetch = (...args) => fetch(...args)

function streamResponse(chunks: string[], status = 200): Response {
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
        controller.close()
      },
    }),
    { status, headers: { 'content-type': 'text/plain; charset=utf-8' } },
  )
}

const request: RewriteRequest = {
  agent: { baseUrl: 'http://api.test', dramaId: 'd1', fetchFn: globalFetch } as AgentClientConfig,
  dramaId: 'd1',
  action: 'polish',
  instruction: '润色:提升表达',
  locale: 'zh-CN',
  selection: {
    text: '她推开窗。',
    blockType: 'action',
    prefix: '雨停了。',
    suffix: '她关上门。',
  },
  context: {
    episodeTitle: '暗河',
    sceneHeading: '内景. 旧货码头 - 夜',
    prevBlocks: ['雨水顺着铁皮屋顶滴落。'],
    nextBlocks: ['她关上门。'],
    characters: [{ name: '林萧', description: '沉默的钟表匠' }],
  },
}

async function collect(iterable: AsyncIterable<string>): Promise<string[]> {
  const collected: string[] = []
  for await (const chunk of iterable) collected.push(chunk)
  return collected
}

afterEach(() => {
  vi.unstubAllGlobals()
})

test('splices the rewritten fragment back into the block text', () => {
  expect(spliceSelection('她推开窗。风灌进来。', 5, 10, '冷风灌了进来。')).toBe(
    '她推开窗。冷风灌了进来。',
  )
})

test('splices at the block edges without touching the rest', () => {
  expect(spliceSelection('她推开窗。', 0, 1, '他')).toBe('他推开窗。')
  expect(spliceSelection('她推开窗。', 5, 5, '风灌进来。')).toBe('她推开窗。风灌进来。')
  expect(spliceSelection('她推开窗。', 0, 5, '')).toBe('')
})

test('drops surrounding context when the model echoes a block boundary', () => {
  expect(
    normalizeRewriteFragment('雨停了。她轻轻推开窗。她关上门。', {
      prefix: '雨停了。',
      suffix: '她关上门。',
    }),
  ).toBe('她轻轻推开窗。')
  expect(
    normalizeRewriteFragment('她轻轻推开窗。', {
      prefix: '雨停了。',
      suffix: '她关上门。',
    }),
  ).toBe('她轻轻推开窗。')
  expect(
    normalizeRewriteFragment('她轻轻推开窗。她关上门。', {
      prefix: '',
      suffix: '她关上门。',
    }),
  ).toBe('她轻轻推开窗。')
  expect(
    normalizeRewriteFragment('雨停了。她轻轻推开窗。', {
      prefix: '雨停了。',
      suffix: '',
    }),
  ).toBe('她轻轻推开窗。')
})

test('streams chunks from the rewrite endpoint', async () => {
  const chunks = ['她', '轻轻', '推开窗。']
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => streamResponse(chunks))
  vi.stubGlobal('fetch', fetchMock)

  const collected = await collect(
    requestRewrite({
      ...request,
      agent: { baseUrl: 'http://x', dramaId: 'd1', fetchFn: globalFetch } as never,
    }),
  )

  expect(collected.join('')).toBe('她轻轻推开窗。')
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(fetchMock.mock.calls[0]![0]).toBe('http://x/dramas/d1/script/rewrite')
})

test('posts the server rewrite contract verbatim', async () => {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => streamResponse(['改']))
  const controller = new AbortController()
  await collect(
    requestRewrite({
      ...request,
      agent: { baseUrl: 'http://api.test', dramaId: 'd1', fetchFn: fetchMock } as never,
      signal: controller.signal,
    }),
  )

  const [url, init] = fetchMock.mock.calls[0]!
  expect(url).toBe('http://api.test/dramas/d1/script/rewrite')
  expect(init.method).toBe('POST')
  expect(init.headers).toEqual({ 'content-type': 'application/json' })
  expect(init.signal).toBe(controller.signal)
  expect(JSON.parse(init.body as string)).toEqual({
    action: 'polish',
    instruction: '润色:提升表达',
    locale: 'zh-CN',
    selection: {
      text: '她推开窗。',
      blockType: 'action',
      prefix: '雨停了。',
      suffix: '她关上门。',
    },
    context: {
      episodeTitle: '暗河',
      sceneHeading: '内景. 旧货码头 - 夜',
      prevBlocks: ['雨水顺着铁皮屋顶滴落。'],
      nextBlocks: ['她关上门。'],
      characters: [{ name: '林萧', description: '沉默的钟表匠' }],
    },
  })
})

test('fails when the endpoint answers with an error status', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('no provider', { status: 400 })),
  )
  await expect(collect(requestRewrite(request))).rejects.toThrow('no provider')
})

test('fails when the body ends without a single chunk', async () => {
  // The server destroys the socket on a provider failure or a zero-delta
  // completion; a truncated stream is the client-side shape of that, and an
  // empty clean body must not be mistaken for a successful empty rewrite.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => streamResponse([])),
  )
  await expect(collect(requestRewrite(request))).rejects.toThrow(/without text/i)
})

test('propagates a transport failure', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Promise.reject(new TypeError('network error'))),
  )
  await expect(collect(requestRewrite(request))).rejects.toThrow('network error')
})

test('propagates a stream that breaks mid-way', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      let sent = false
      return new Response(
        new ReadableStream({
          pull(controller) {
            if (!sent) {
              sent = true
              controller.enqueue(encoder.encode('她'))
              return
            }
            controller.error(new TypeError('terminated'))
          },
        }),
        { status: 200 },
      )
    }),
  )
  await expect(collect(requestRewrite(request))).rejects.toThrow('terminated')
})
