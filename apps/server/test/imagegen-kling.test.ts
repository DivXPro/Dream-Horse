import { describe, expect, test } from 'vitest'
import { createKlingProvider } from '../src/imagegen/providers/kling.js'
import type { ImageGenRequest } from '../src/imagegen/types.js'

type Call = { url: string; init: RequestInit }

function fakeFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: Call[] = []
  const fetchFn = (async (url: unknown, init?: RequestInit) => {
    const u = String(url)
    calls.push({ url: u, init: init ?? {} })
    return handler(u, init ?? {})
  }) as unknown as typeof fetch
  return { fetchFn, calls }
}

const okJson = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

function baseRequest(overrides: Partial<ImageGenRequest> = {}): ImageGenRequest {
  return {
    prompt: '雨夜码头',
    mode: 'text_to_image',
    size: { width: 1920, height: 1080 },
    references: [],
    n: 1,
    options: {},
    ...overrides,
  }
}

describe('kling provider (百炼 async)', () => {
  test('submit posts async task and returns pending with task_id', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output: { task_id: 'task_abc' } }))
    const p = createKlingProvider({ apiKey: 'sk-x', fetchFn })
    const result = await p.generate(baseRequest())
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'task_abc' })
    expect(calls[0]!.url).toBe('https://dashscope.aliyuncs.com/api/v1/services/aigc/image-generation/generation')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['x-dashscope-async']).toBe('enable')
    expect(headers['authorization']).toBe('Bearer sk-x')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.model).toBe('kling/kling-v3-image-generation')
    expect(body.input.messages[0].content[0]).toEqual({ text: '雨夜码头' })
    expect(body.parameters).toMatchObject({ aspect_ratio: '16:9', resolution: '1k', n: 1, watermark: false })
  })

  test('i2i requires referenceUrls (clear error naming the env var)', async () => {
    const { fetchFn } = fakeFetch(() => okJson({}))
    const p = createKlingProvider({ apiKey: 'k', fetchFn })
    await expect(
      p.generate(baseRequest({ references: [{ mimeType: 'image/png', data: Buffer.from('r') }] })),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('IMAGE_GEN_PUBLIC_BASE_URL') })
  })

  test('reference urls travel in the content array', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output: { task_id: 't' } }))
    const p = createKlingProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        references: [{ mimeType: 'image/png', data: Buffer.from('r') }],
        referenceUrls: ['https://my.host/api/workspaces/w1/assets/asset_1'],
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.input.messages[0].content[1]).toEqual({ image: 'https://my.host/api/workspaces/w1/assets/asset_1' })
  })

  test('omni series option maps to result_type/series_amount', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output: { task_id: 't' } }))
    const p = createKlingProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ model: 'kling/kling-v3-omni-image-generation', options: { series: true }, n: 4 }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.parameters).toMatchObject({ result_type: 'series', series_amount: 4 })
  })

  test('checkTask polls status; PENDING stays pending', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output: { task_status: 'RUNNING' } }))
    const p = createKlingProvider({ apiKey: 'k', fetchFn })
    const result = await p.checkTask!('task_abc')
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'task_abc' })
    expect(calls[0]!.url).toBe('https://dashscope.aliyuncs.com/api/v1/tasks/task_abc')
  })

  test('checkTask downloads result urls immediately on SUCCEEDED', async () => {
    const img = Buffer.from([1, 2, 3])
    const { fetchFn } = fakeFetch((url) => {
      if (url.includes('/api/v1/tasks/')) {
        return okJson({
          output: {
            task_status: 'SUCCEEDED',
            choices: [{ message: { content: [{ type: 'image', image: 'https://results.example/a.png' }] } }],
          },
        })
      }
      return new Response(new Uint8Array(img), { status: 200, headers: { 'content-type': 'image/png' } })
    })
    const p = createKlingProvider({ apiKey: 'k', fetchFn })
    const result = await p.checkTask!('task_abc')
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') {
      expect(result.images[0]!.data).toEqual(img)
      expect(result.images[0]!.mimeType).toBe('image/png')
    }
  })

  test('checkTask throws PROVIDER_ERROR on FAILED', async () => {
    const { fetchFn } = fakeFetch(() =>
      okJson({ output: { task_status: 'FAILED' }, code: 'InvalidParameter', message: 'bad prompt' }),
    )
    const p = createKlingProvider({ apiKey: 'k', fetchFn })
    await expect(p.checkTask!('t')).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('bad prompt') })
  })
})
